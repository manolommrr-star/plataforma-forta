# Plan de implementación: importación masiva y segura desde Excel/CSV a Firestore

**Proyecto:** Plataforma Forta — `plataforma-forta`  
**Alcance:** CLI Node.js + importador web vanilla JS para `municipios_info`, `municipios_votaciones`, `municipios_contactos` y `usuarios`.  
**Restricciones:** sin frameworks, sin bundler, Firebase Client SDK v10 por CDN y Firebase Admin SDK en el proceso Node.

---

## 1. Decisiones de diseño

### 1.1 Reutilizar el esquema actual, pero extraer un núcleo puro

`admin/schemas.js` ya contiene `validateValue`, `validateObject`, `validateDocument` y `COLLECTION_SCHEMAS`. Es la fuente de verdad y no debe duplicarse.

Se propone extraer las funciones puras a `shared/import-core/` para que funcionen igual en navegador y Node:

- `schemas.js`: reexporta los esquemas y validadores actuales; no importa Firebase ni accede a `window`.
- `coerce.js`: convierte valores de Excel/CSV (`"123"`, `"Sí"`, serial de fecha) al tipo del esquema.
- `mapping.js`: aplica mapeo, valores por defecto, campos vacíos y exclusiones.
- `validate-row.js`: valida una fila completa y devuelve errores, advertencias y valores normalizados.
- `batch.js`: planifica lotes de máximo 500 operaciones; no escribe directamente.
- `audit-contract.js`: construye el registro `bulk_import` común.

`admin/schemas.js` seguirá siendo el punto de entrada del admin y reexportará estas funciones para no romper `app.js`, `editor.js` ni las referencias a `window.validateDocument`. El CLI importará exactamente los mismos módulos con rutas relativas y extensión `.js`.

> No se usará una segunda copia de esquemas en el CLI. Una diferencia entre ambos validadores se considera un defecto bloqueante.

### 1.2 Resolver documentos por `numero de municipio`, no por docId

Los datos actuales muestran que el ID físico no siempre es el número de municipio: los generadores indexan `municipios_info`, `municipios_votaciones` y `municipios_contactos` por nombre (`ACAJETE`, `XALAPA`, etc.). Por tanto:

1. Buscar por campo: `where('numero de municipio', '==', numeroNormalizado)` y `limit(2)`.
2. Si hay exactamente un resultado, actualizar ese documento conservando su docId.
3. Si hay más de uno, marcar error de clave duplicada y no escribir ninguno.
4. Si no existe:
   - En modo `upsert`, crear con un docId determinista derivado del nombre normalizado (`municipio` en mayúsculas, sin caracteres `/`), previa comprobación de colisión; si no hay nombre, usar `municipio_<numero>`.
   - En modo `insert`, crear con la misma regla.
   - En modo `update-only`, omitir la fila.
5. Nunca usar `set(..., { merge: true })` sobre un docId calculado sin verificar antes la búsqueda por clave: podría crear duplicados lógicos.

La primera fase incluye una tarea de reconciliación para inventariar duplicados e inconsistencias de IDs. Si se decide migrar todos los docIds al número de municipio, será una migración separada, con respaldo y fuera del importador.

### 1.3 Upsert por fusión, no reemplazo del documento

Salvo que el mapping indique lo contrario, una actualización solo escribe los campos presentes en el archivo. Esto evita borrar `votos_partidos`, `sindicos`, `regidores` u otros campos que no aparecen en una hoja.

- `mergeFields`: únicamente campos mapeados, presentes y permitidos.
- Campos vacíos: `ignore` (por defecto), `null` o `default`.
- `delete` no se ofrece en la primera versión.
- Los campos de sistema se excluyen del mapping y los administra la herramienta.
- En creación se añaden `createdAt` y `createdBy`; en ambos casos `updatedAt` y `updatedBy`.

### 1.4 Límites reales de Firestore y política de errores

- Máximo **500 escrituras por batch**; se usará un valor operativo de 450 para dejar margen a auditoría.
- Un batch es atómico, pero una importación de varios batches **no es una transacción global**.
- Validación completa antes de la primera escritura. Si hay errores de esquema, la ejecución se detiene sin escribir.
- Errores de escritura: se detiene la importación por defecto. `--continue-on-error` permite continuar y deja registro por fila.
- No se promete rollback automático ante cualquier fallo. El rollback se implementa como operación compensatoria basada en snapshots, con precondiciones.

---

## 2. Arquitectura y flujo

```text
                         ┌──────────────────────────────┐
                         │  shared/import-core (puro)   │
                         │ schemas / coerce / mapping   │
                         │ validate-row / batch / audit │
                         └──────────────┬───────────────┘
                                        │
                 ┌──────────────────────┴──────────────────────┐
                 │                                             │
        ┌────────▼─────────┐                          ┌────────▼─────────┐
        │ CLI Node.js      │                          │ Admin UI         │
        │ import-municipios│                          │ importer.js      │
        │                  │                          │                  │
        │ xlsx/papaparse   │                          │ SheetJS/PapaParse│
        │ args + env       │                          │ drag&drop/modal  │
        │ Admin SDK        │                          │ Client SDK/Auth  │
        └────────┬─────────┘                          └────────┬─────────┘
                 │                                             │
                 │  snapshot previo + plan de escrituras       │
                 │  batch <= 500 + audit_logs                  │
                 └──────────────────────┬──────────────────────┘
                                        ▼
                              Firestore `plataforma-forta`
                                        │
                                        ▼
                         snapshot local / colección de respaldo
                                        │
                                        ▼
                              rollback compensatorio por batchId
```

### Flujo común de una importación

1. Autenticar y autorizar (`admin`/`editor` con permiso de escritura; el CLI usa service account).
2. Leer archivo y seleccionar hoja/delimitador.
3. Detectar cabeceras y construir mapping.
4. Convertir cada fila a tipos del esquema.
5. Validar clave, requeridos, tipos, longitudes, patrones, rangos y campos readonly.
6. Resolver duplicados de clave dentro del archivo y contra Firestore.
7. Resolver docIds existentes por consulta de clave.
8. Generar vista previa/diff y resumen (`created`, `updated`, `unchanged`, `errors`, `warnings`).
9. Si es dry-run, exportar el plan y terminar sin escribir.
10. Guardar snapshot previo de cada documento afectado y un manifiesto de operaciones.
11. Ejecutar batches, actualizando progreso después de cada commit.
12. Escribir `audit_logs` con `action: "bulk_import"` y el mismo `batchId`.
13. Mostrar resumen y ofrecer descarga de errores y rollback cuando sea seguro.

### Contrato de mapping JSON

El CLI acepta JSON; YAML queda fuera del MVP para no añadir otro parser. Si se necesita YAML, se convierte previamente a JSON.

```json
{
  "collection": "municipios_info",
  "keyField": "numero de municipio",
  "mode": "upsert",
  "emptyValues": "ignore",
  "columns": {
    "No. Municipio": { "field": "numero de municipio", "type": "number" },
    "Municipio": { "field": "municipio", "type": "string", "trim": true },
    "Entidad": { "field": "estado", "type": "string", "trim": true },
    "Población": { "field": "poblacion", "type": "number" },
    "Fecha de corte": { "field": "fechaCorte", "type": "date", "format": "DD/MM/YYYY" }
  },
  "defaults": {
    "estado": "Veracruz"
  },
  "ignoreColumns": ["Observaciones internas"]
}
```

Reglas del contrato:

- Los nombres de columna se comparan tras `trim`, colapsar espacios y normalizar Unicode; se conserva el nombre original para mostrar.
- No se permite mapear dos columnas al mismo campo salvo que una regla explícita de precedencia lo indique.
- No se permiten campos `readonly`, `id`, `createdAt`, `updatedAt`, `createdBy` ni `updatedBy`.
- La clave debe estar mapeada, ser entera entre 1 y 2500 y no repetirse en el archivo.
- Un campo desconocido se rechaza cuando el esquema tiene `additionalProperties: false`; en las colecciones municipales actuales, que permiten propiedades adicionales, se muestra como advertencia y requiere confirmación para evitar errores tipográficos.

---

## 3. Estructura de archivos propuesta

```text
plataforma-forta-main/
├── admin/
│   ├── index.html                  # botón + CDN SheetJS/PapaParse + modal
│   ├── app.js                      # inicializa importador y permisos
│   ├── collections.js              # abre el modal sobre la colección activa
│   ├── importer.js                 # UI: dropzone, mapping, preview, progreso
│   ├── importer-worker.js          # opcional fase 2: parseo fuera del hilo UI
│   ├── import-ui.css               # estilos del importador
│   ├── schemas.js                  # fachada compatible; reexporta shared
│   ├── audit.js                    # muestra bulk_import y rollback disponible
│   └── firebase-config.js          # helpers existentes
├── shared/
│   └── import-core/
│       ├── index.js
│       ├── schemas.js              # esquemas puros compartidos
│       ├── coerce.js
│       ├── mapping.js
│       ├── validate-row.js
│       ├── batch.js
│       ├── audit-contract.js
│       └── constants.js
├── tools/
│   └── import/
│       ├── import-municipios.js    # CLI y parsing de argumentos
│       ├── config.js               # env, proyecto, credenciales
│       ├── readers.js              # XLSX/XLS/CSV
│       ├── firestore-admin.js      # consultas, snapshots y batches
│       ├── rollback.js             # CLI de reversa por batchId
│       ├── mappings/
│       │   ├── mapping-info.json
│       │   ├── mapping-votaciones.json
│       │   └── mapping-contactos.json
│       └── README.md
├── tests/
│   └── import/
│       ├── fixtures/
│       ├── coerce.test.js
│       ├── mapping.test.js
│       ├── validate-row.test.js
│       ├── batch.test.js
│       └── cli.integration.test.js
├── package.json                    # type=module y scripts de test/import
├── .env.example                    # solo nombres de variables
└── docs/
    └── PLAN_IMPORTACION_MASIVA_FIRESTORE.md
```

**Nota de repositorio:** `.gitignore` actual ignora `scripts/`, `data/`, `src/` y `package*.json`. Si se adopta `tools/`, no hay conflicto; aun así, para versionar `package.json` hay que retirar esa exclusión. Los mappings y fixtures no deben contener datos personales reales.

---

## 4. Fases, entregables y estimación

Estimación para una persona con conocimiento del proyecto, en días hábiles. Incluye pruebas de la fase, no una migración masiva de datos.

| Fase | Trabajo | Entregable verificable | Estimación |
|---|---|---|---:|
| 0. Descubrimiento y respaldo | Inventariar colecciones, docIds, claves duplicadas, reglas e índices; exportar respaldo | Reporte de calidad + backup restaurable | 1–2 días |
| 1. Núcleo compartido | Extraer validadores sin regresiones, coerción, mapping, contrato de auditoría | Tests unitarios del núcleo en Node y navegador | 2–3 días |
| 2. CLI MVP | Args, XLSX/XLS/CSV, dry-run, upsert, logs, env, batches | `import-municipios.js` contra emulador/staging | 3–4 días |
| 3. Rollback y multi-colección | Snapshots, manifiesto, `rollback.js`, ejecución por lista de jobs | Reversa probada en staging | 2–3 días |
| 4. UI integrada | Botón, modal, dropzone, mapping visual, preview 10 filas, validación | Importación guiada desde el admin | 4–5 días |
| 5. Progreso, auditoría y errores | Progreso por batch, resumen, CSV de errores, audit log | Flujo completo con reanudación de vista | 2 días |
| 6. Rollback UI y endurecimiento | Botón deshacer, permisos, reglas, límites, accesibilidad, E2E | Release candidate | 2–3 días |
| 7. Piloto y despliegue | Dry-run con archivo real, revisión de diff, capacitación, despliegue | Acta de aceptación y procedimiento operativo | 1–2 días |

**Total:** 17–24 días hábiles para el alcance completo; **MVP CLI utilizable:** fases 0–2, 6–9 días hábiles.  
La fase 3 puede solaparse parcialmente con la 4 solo si dos personas trabajan en el proyecto.

### Orden de despliegue recomendado

1. Núcleo + CLI en dry-run.
2. CLI real sobre staging con una colección pequeña.
3. UI sin rollback, solo para administradores.
4. Habilitar editores después de validar permisos y reglas.
5. Activar rollback UI tras comprobar snapshots y auditoría.
---

## 5. Ejemplos de componentes críticos

Los ejemplos son contratos de implementación, no sustitutos de los módulos existentes. Se deben integrar con `getFirestore()`, `canWrite()`, `showToast()`, `openModal()` y el resto de helpers del admin.

### 5.1 Parser de Excel/CSV en navegador

Cargar las librerías en `index.html`, no dentro de cada módulo:

```html
<script src="https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/papaparse@5.4.1/papaparse.min.js"></script>
```

El parser no infiere tipos: devuelve valores crudos para que `import-core/coerce.js` aplique las mismas reglas en CLI y UI.

```js
// admin/file-parser.js
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set(['xlsx', 'xls', 'csv']);

export async function parseImportFile(file, { sheetName, maxRows = 500 } = {}) {
  const extension = file.name.split('.').pop()?.toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error('Formato no permitido. Use .xlsx, .xls o .csv');
  }
  if (file.size > MAX_FILE_BYTES) {
    throw new Error('El archivo supera el tamaño máximo de 10 MB');
  }

  const parsed = extension === 'csv'
    ? await parseCsv(file)
    : await parseWorkbook(file, sheetName);

  if (!parsed.columns.length) throw new Error('No se detectaron encabezados');
  if (parsed.rows.length > maxRows) {
    throw new Error(`El archivo tiene ${parsed.rows.length} filas; el máximo es ${maxRows}`);
  }
  return parsed;
}

function parseCsv(file) {
  return new Promise((resolve, reject) => {
    Papa.parse(file, {
      header: true,
      skipEmptyLines: 'greedy',
      dynamicTyping: false,
      encoding: 'UTF-8',
      complete: ({ data, meta, errors }) => {
        const fatal = errors.filter(e => e.code !== 'TooFewFields' && e.code !== 'TooManyFields');
        if (fatal.length) return reject(new Error(fatal[0].message));
        resolve({
          columns: meta.fields ?? [],
          rows: data,
          warnings: errors.map(e => `Fila ${e.row + 2}: ${e.message}`)
        });
      },
      error: reject
    });
  });
}

async function parseWorkbook(file, sheetName) {
  const workbook = XLSX.read(await file.arrayBuffer(), {
    type: 'array',
    cellDates: true
  });
  const selected = sheetName ?? workbook.SheetNames[0];
  if (!workbook.SheetNames.includes(selected)) {
    throw new Error(`La hoja "${selected}" no existe`);
  }
  const sheet = workbook.Sheets[selected];
  const rows = XLSX.utils.sheet_to_json(sheet, {
    defval: null,
    raw: true,
    blankrows: false
  });
  return {
    columns: rows.length ? Object.keys(rows[0]) : [],
    rows,
    sheetNames: workbook.SheetNames,
    selectedSheet: selected,
    warnings: []
  };
}
```

Para archivos grandes se puede mover `parseWorkbook`/`parseCsv` a `importer-worker.js`; el contrato de entrada/salida no cambia. El preview solo renderiza las primeras 10 filas, aunque el archivo completo se valide antes de importar.

### 5.2 Mapeo de columnas con UI

La UI ofrece por cada columna: **Ignorar**, campos del esquema y, si se permite, “Crear campo adicional”. Los campos readonly no aparecen.

```js
// admin/importer.js (fragmento)
export function renderColumnMapping({ columns, schema, container, onChange }) {
  const targets = Object.entries(schema.properties)
    .filter(([, rules]) => rules.readonly !== true)
    .map(([name, rules]) => ({ name, rules }));

  const state = Object.fromEntries(columns.map(column => [column, '']));
  container.replaceChildren();

  for (const column of columns) {
    const row = document.createElement('div');
    row.className = 'import-mapping-row';

    const label = document.createElement('label');
    label.textContent = column;

    const select = document.createElement('select');
    select.className = 'form-select';
    select.append(new Option('— Ignorar —', ''));

    for (const { name, rules } of targets) {
      const suffix = rules.required ? ' *' : '';
      select.append(new Option(`${name}${suffix}`, name));
    }

    const suggested = suggestField(column, targets);
    if (suggested) select.value = suggested;
    state[column] = select.value;

    select.addEventListener('change', () => {
      state[column] = select.value;
      onChange(buildMapping(state));
    });

    row.append(label, select);
    container.append(row);
  }

  onChange(buildMapping(state));
}

function buildMapping(state) {
  const used = new Map();
  for (const [column, field] of Object.entries(state)) {
    if (!field) continue;
    if (used.has(field)) {
      throw new Error(`El campo "${field}" está asignado a "${used.get(field)}" y "${column}"`);
    }
    used.set(field, column);
  }
  return {
    columns: Object.fromEntries(
      Object.entries(state).filter(([, field]) => field).map(([column, field]) => [column, { field }])
    )
  };
}

function suggestField(column, targets) {
  const normalize = value => value
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
  const wanted = normalize(column);
  return targets.find(({ name }) => normalize(name) === wanted)?.name ?? '';
}
```

Los nombres de columnas y los valores del preview se insertan con `textContent`, nunca con `innerHTML`. Al cambiar el mapping se recalculan validación y preview; si hay errores, se deshabilita “Importar”.

### 5.3 Coerción y validación de una fila

`validateImportPayload` debe ser una variante contextual de `validateObject`, no una copia:

- En `create`, exige los campos de negocio requeridos.
- En `update`, valida solo los campos incluidos, más la clave.
- Siempre omite `readonly` y campos de sistema al exigir requeridos.
- Después agrega `updatedAt/updatedBy` y, solo al crear, `createdAt/createdBy`.

```js
// shared/import-core/validate-row.js
import { validateValue } from './schemas.js';

const SYSTEM_FIELDS = new Set(['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy']);

export function coerceValue(rawValue, rules, fieldName) {
  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return { present: false, value: undefined };
  }

  if (rules.type === 'number') {
    const normalized = typeof rawValue === 'string'
      ? rawValue.trim().replace(/,/g, '')
      : rawValue;
    const value = typeof normalized === 'number' ? normalized : Number(normalized);
    if (normalized === '' || !Number.isFinite(value)) {
      return { present: true, error: `${fieldName}: no es un número válido` };
    }
    return { present: true, value };
  }

  if (rules.type === 'boolean' && typeof rawValue !== 'boolean') {
    const normalized = String(rawValue).trim().toLowerCase();
    const values = {
      si: true, sí: true, true: true, '1': true, verdadero: true,
      no: false, false: false, '0': false, falso: false
    };
    if (!(normalized in values)) {
      return { present: true, error: `${fieldName}: booleano no reconocido` };
    }
    return { present: true, value: values[normalized] };
  }

  if (rules.type === 'timestamp') {
    const value = normalizeDate(rawValue);
    if (!value) return { present: true, error: `${fieldName}: fecha inválida` };
    return { present: true, value };
  }

  if (rules.type === 'string') {
    return { present: true, value: String(rawValue).trim() };
  }

  return { present: true, value: rawValue };
}

export function validateImportPayload(schema, payload, { mode, keyField }) {
  const errors = {};
  const warnings = {};

  if (mode === 'create' || keyField in payload) {
    const keyRules = schema.properties[keyField];
    const keyResult = validateValue(payload[keyField], keyRules);
    if (!keyResult.valid) errors[keyField] = keyResult.error;
  }

  for (const [field, value] of Object.entries(payload)) {
    if (SYSTEM_FIELDS.has(field)) {
      errors[field] = 'Campo de sistema no importable';
      continue;
    }
    const rules = schema.properties[field];
    if (!rules) {
      if (schema.additionalProperties === false) errors[field] = 'Campo no permitido';
      else warnings[field] = 'Campo no definido en el esquema';
      continue;
    }
    if (value === undefined) continue;
    const result = validateValue(value, rules);
    if (!result.valid) errors[field] = result.error;
  }

  if (mode === 'create') {
    for (const [field, rules] of Object.entries(schema.properties)) {
      if (rules.required && !rules.readonly && !(field in payload)) {
        errors[field] = `Campo requerido: ${field}`;
      }
    }
  }

  return { valid: Object.keys(errors).length === 0, errors, warnings };
}

function normalizeDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number') {
    const parsed = XLSXDateCodeToDate(value);
    return parsed ? parsed.toISOString().slice(0, 10) : null;
  }
  const text = String(value).trim();
  const dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function XLSXDateCodeToDate(serial) {
  if (!Number.isFinite(serial) || serial < 1 || serial > 100000) return null;
  return new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
}
```

En producción, la conversión de seriales debe usar `XLSX.SSF.parse_date_code` para respetar el sistema de fechas del workbook; el ejemplo deja explícito ese punto de integración. Las fechas de negocio se guardan como `YYYY-MM-DD`; los timestamps de auditoría usan `serverTimestamp()`.

### 5.4 Resolución de clave y batch write con validación

El planificador recibe los documentos existentes ya consultados y produce operaciones puras. La ejecución en navegador se muestra con el SDK modular v10.

```js
// admin/import-runner.js (fragmento)
import {
  getFirestore, collection, query, where, limit, getDocs,
  doc, writeBatch, serverTimestamp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { chunkOperations } from '../shared/import-core/batch.js';

export async function resolveExistingByKeys(collectionName, keyField, keys) {
  const db = getFirestore();
  const found = new Map();

  // Firestore no ofrece IN ilimitado: consultas por bloques de 30.
  for (const keyBlock of chunkOperations([...keys], 30)) {
    const q = query(
      collection(db, collectionName),
      where(keyField, 'in', keyBlock)
    );
    const snapshot = await getDocs(q);
    for (const docSnap of snapshot.docs) {
      const key = docSnap.data()[keyField];
      const list = found.get(key) ?? [];
      list.push({ id: docSnap.id, data: docSnap.data(), updateTime: docSnap.updateTime });
      found.set(key, list);
    }
  }
  return found;
}

export async function executeImportPlan({ plan, collectionName, userId, onProgress }) {
  if (plan.errors.length) throw new Error('El plan contiene errores; no se escribirá');
  const db = getFirestore();
  let processed = 0;

  for (const operationBlock of chunkOperations(plan.operations, 450)) {
    const batch = writeBatch(db);

    for (const operation of operationBlock) {
      const ref = doc(db, collectionName, operation.docId);
      const system = {
        updatedAt: serverTimestamp(),
        updatedBy: userId
      };

      if (operation.type === 'create') {
        batch.set(ref, {
          ...operation.data,
          ...system,
          createdAt: serverTimestamp(),
          createdBy: userId
        });
      } else {
        // update parcial: no reemplaza campos ausentes del Excel.
        batch.update(ref, { ...operation.data, ...system });
      }
    }

    await batch.commit();
    processed += operationBlock.length;
    onProgress?.({ processed, total: plan.operations.length });
  }
}
```

Antes del commit se vuelve a comprobar `updateTime` o el hash de los documentos que cambiaron entre el preview y la ejecución. Si cambió, la fila pasa a conflicto y no se sobrescribe. Para `insert only`, una clave existente es error/omisión configurable; para `update only`, una clave inexistente se omite.

`chunkOperations` nunca devuelve lotes mayores al límite y no genera lotes vacíos:

```js
// shared/import-core/batch.js
export function chunkOperations(operations, size = 450) {
  if (!Number.isInteger(size) || size < 1 || size > 500) {
    throw new RangeError('El tamaño de batch debe estar entre 1 y 500');
  }
  const chunks = [];
  for (let index = 0; index < operations.length; index += size) {
    chunks.push(operations.slice(index, index + size));
  }
  return chunks;
}
```

### 5.5 CLI con parsing de argumentos

Ejemplo compatible con Node 20:

```js
#!/usr/bin/env node
// tools/import/import-municipios.js
import { parseArgs } from 'node:util';
import { readFile } from 'node:fs/promises';
import { initializeApp, cert, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const { values } = parseArgs({
  options: {
    file: { type: 'string' },
    sheet: { type: 'string' },
    collection: { type: 'string' },
    key: { type: 'string', default: 'numero de municipio' },
    mapping: { type: 'string' },
    job: { type: 'string' },
    mode: { type: 'string', default: 'upsert' },
    'empty-values': { type: 'string', default: 'ignore' },
    'batch-size': { type: 'string', default: '450' },
    'dry-run': { type: 'boolean', default: false },
    'continue-on-error': { type: 'boolean', default: false },
    help: { type: 'boolean', default: false }
  },
  strict: true
});

if (values.help) {
  console.log(usage());
  process.exit(0);
}

const jobs = values.job
  ? JSON.parse(await readFile(values.job, 'utf8')).jobs
  : [{
      file: values.file,
      sheet: values.sheet,
      collection: values.collection,
      key: values.key,
      mapping: values.mapping
    }];

if (!jobs?.length || jobs.some(job => !job.file || !job.collection || !job.mapping)) {
  console.error('Faltan argumentos. Use --help para ver ejemplos.');
  process.exit(2);
}
if (!['upsert', 'insert', 'update-only'].includes(values.mode)) {
  console.error('Modo inválido');
  process.exit(2);
}

const credential = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  ? cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON))
  : applicationDefault();

initializeApp({
  credential,
  projectId: process.env.FIREBASE_PROJECT_ID ?? 'plataforma-forta'
});

const db = getFirestore();
const batchSize = Number(values['batch-size']);
if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500) {
  console.error('--batch-size debe ser un entero entre 1 y 500');
  process.exit(2);
}

try {
  // 1) Leer y validar TODOS los jobs antes de escribir cualquiera.
  // 2) Resolver claves y docIds.
  // 3) Guardar manifiesto y snapshots.
  // 4) Si dry-run, imprimir plan y salir con 0.
  // 5) Ejecutar batches y auditoría.
  // 6) Escribir log JSONL/CSV y resumen.
  const summary = await runImportJobs({
    db,
    jobs,
    key: values.key,
    mode: values.mode,
    emptyValues: values['empty-values'],
    batchSize,
    dryRun: values['dry-run'],
    continueOnError: values['continue-on-error']
  });
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.errors > 0 ? 3 : 0);
} catch (error) {
  console.error(`[import] ${error.message}`);
  process.exit(4);
}

function usage() {
  return `Uso:
  node import-municipios.js --file municipios.xlsx --sheet Info \\
    --collection municipios_info --key "numero de municipio" \\
    --mapping mapping-info.json --dry-run

  node import-municipios.js --job jobs/panel.json --dry-run

Variables:
  GOOGLE_APPLICATION_CREDENTIALS=/ruta/service-account.json
  FIREBASE_PROJECT_ID=plataforma-forta
  FIREBASE_SERVICE_ACCOUNT_JSON='{"project_id":...}'  # alternativa`;
}

// Implementadas en firestore-admin.js/readers.js; se declaran aquí para
// dejar explícito el contrato del CLI.
async function runImportJobs() {
  throw new Error('Conectar con readers.js, import-core y firestore-admin.js');
}
```

`runImportJobs` se implementa en la fase 2; el ejemplo fija argumentos, códigos de salida, credenciales y orden de preflight. Para varias colecciones se recomienda `--job` con un arreglo de trabajos, de modo que se validen todos antes de escribir el primero.
