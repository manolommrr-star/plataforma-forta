# Resumen de cambios: Importación desde Excel a Firestore

## Objetivo
Crear una herramienta que permita usar el archivo Excel (`src/Panel FORTA 2 *.xlsx`) como fuente única de verdad para actualizar periódicamente las colecciones de Firestore.

## Cambios realizados

### 1. Nueva estructura de colecciones

| Colección | Contenido | Origen en Excel |
|-----------|-----------|-----------------|
| **municipios_info** | TODOS los datos del municipio EXCEPTO contactos de síndicos/regidores | Hoja "Panel" (columnas A-AS) |
| **municipios_votaciones** | Solo `votos_partidos` (estructura para gráficas) | Hoja "Panel" (columnas O-R, T) |
| **municipios_contactos** | SOLO `sindicos[]` y `regidores[]` (arrays con nombre, teléfono, email) | Hoja "Panel" (columnas W-Z) |

### 2. Archivos creados/modificados

#### Scripts nuevos en `scripts/`
| Script | Propósito | Comando |
|--------|-----------|---------|
| `import-from-excel.js` | Lee Excel y actualiza las 3 colecciones en Firestore | `npm run import:excel` |
| `backup-municipios-votaciones.js` | Backup de municipios_votaciones antes de limpiar | `npm run backup:votaciones` |
| `clean-municipios-votaciones.js` | Limpia municipios_votaciones dejando solo votos_partidos | `npm run clean:votaciones` |

#### Archivos actualizados
| Archivo | Cambios |
|---------|---------|
| `public/dashboard.js` | Carga SOLO desde Firestore (sin fallback JSON), usa `.select()` no soportado → quitado, carga municipios_info + municipios_votaciones + municipios_contactos + usuarios |
| `admin/schemas.js` | Esquemas actualizados para coincidir con estructura del Excel |
| `package.json` | Agregados scripts y dependencia `glob` |

### 3. Mapeo Excel → Firestore (Hoja "Panel")

| Columna Excel | Campo Firestore | Colección |
|---------------|-----------------|-----------|
| COORDINADOR DE ZONA | coordinador_zona | municipios_info |
| **PRIORIDAD | prioridad | municipios_info |
| **DELEGADO | delegado | municipios_info |
| NÚMERO DE MUNICIPIO | numero de municipio | todas (clave) |
| MUNICIPIO | municipio | municipios_info |
| LOCALIDADES | secciones_detalle | municipios_info |
| DISTRITO LOCAL | distrito_local | municipios_info |
| DISTRITO FEDERAL | distrito_federal | municipios_info |
| LISTADO NOMINAL | listado_nominal | municipios_info |
| SECCIONES | secciones | municipios_info |
| RUTAS | rutas | municipios_info |
| CASILLAS | casillas | municipios_info |
| TOTAL DE EDILES | total_ediles | municipios_info |
| VOTOS 2024 LOCALES | votos_partidos['2024 locales'].total | municipios_votaciones |
| % 2024 (locales) | (se calcula en gráfica) | - |
| VOTOS 2024 FEDERALES | votos_partidos['2024 federales'].total | municipios_votaciones |
| % 2024 (federales) | (se calcula en gráfica) | - |
| VOTOS 2025 (Alcaldes) | votos_partidos['2025 alcaldes'].total | municipios_votaciones |
| % 2025 | (se calcula en gráfica) | - |
| (PP) DIPUTADO FEDERAL | pp_diputado_federal | municipios_info |
| (PP) DIPUTADO LOCAL | pp_diputado_local | municipios_info |
| (PP) PRESIDENTE MUNICIPAL | pp_presidente_municipal | municipios_info |
| SINDICOS | sindicos[].nombre | municipios_contactos |
| TELÉFONO SINDICOS | sindicos[].telefono | municipios_contactos |
| REGIDORES | regidores[].nombre | municipios_contactos |
| TELÉFONO REGIDORES | regidores[].telefono | municipios_contactos |
| MILITANTES | militantes | municipios_info |
| CONSEJERO ESTATAL | consejero_estatal | municipios_info |
| CONSEJERO NACIONAL | consejero_nacional | municipios_info |
| ESTATUS DE ESTRUCTURA | estatus_estructura | municipios_info |
| SOLDADOS | soldados | municipios_info |
| META AFILIADOS | meta_afiliados | municipios_info |
| VIGENCIA | vigencia | municipios_info |
| FINANCIA- MIENTO | financiamiento | municipios_info |
| EJERCICIO | ejercicio | municipios_info |
| PRESIDENTE DE ESTRUCTURA | presidente_estructura | municipios_info |
| GENERO (1ra) | presidente_genero | municipios_info |
| TELÉFONO (1ra) | presidente_telefono | municipios_info |
| FECHA NACIMIENTO (1ra) | presidente_fecha_nacimiento | municipios_info |
| SECRETARIO GENERAL | secretario_general | municipios_info |
| GENERO (2da) | secretario_genero | municipios_info |
| TELEFONO (2da) | secretario_telefono | municipios_info |
| FECHA NACIMIENTO (2da) | secretario_fecha_nacimiento | municipios_info |
| CANDIDATOS PAN 2025 | regidores_pan | municipios_info |

### 4. Flujo de trabajo para actualizaciones periódicas

```bash
# 1. Colocar nuevo Excel en src/ (ej: "Panel FORTA 2 15-12-2026.xlsx")
# El script detecta automáticamente el más reciente por fecha de modificación

# 2. Ejecutar importación
npm run import:excel

# El script:
# - Lee el Excel más reciente en src/
# - Busca documentos existentes por 'numero de municipio' (upsert)
# - Actualiza municipios_info, municipios_votaciones, municipios_contactos
# - Preserva createdAt/createdBy, actualiza updatedAt/updatedBy
# - Procesa en batches de 400 (límite Firestore 500)
```

### 5. Requisitos previos

1. **Service Account Key** de Firebase Admin con permisos de Firestore:
   ```bash
   # Opción A: Variable de entorno
   export GOOGLE_APPLICATION_CREDENTIALS="/ruta/a/service-account-key.json"
   
   # Opción B: Archivo en raíz del proyecto
   # service-account-key.json
   ```

2. **Proyecto Firebase**: `plataforma-forta`

### 6. Verificación post-importación

1. Recargar dashboard → debe mostrar "Firestore" en badge de origen
2. Verificar en Firebase Console:
   - `municipios_info`: 215 documentos con todos los campos
   - `municipios_votaciones`: 215 documentos con solo `votos_partidos`
   - `municipios_contactos`: 215 documentos con `sindicos[]` y `regidores[]`

### 7. Notas importantes

- **Dashboard.js**: Ya no tiene fallback a JSON locales. Si Firestore falla, muestra error.
- **votos_partidos.barras**: Se crea vacío `[]`. Se debe poblar manualmente o vía otra importación si se tienen datos de partidos.
- **Hoja1 y Hoja 1-1**: No se usan actualmente. La hoja "Panel" tiene toda la info necesaria.
- **Nombres de archivo**: El script usa glob `Panel FORTA 2 *.xlsx` y toma el más reciente por mtime.

### 8. Próximos pasos sugeridos

1. Ejecutar `npm run backup:votaciones` antes de la primera importación
2. Ejecutar `npm run import:excel` 
3. Verificar en dashboard y Firebase Console
4. Si se necesitan datos de partidos en gráficas, crear importación separada para `votos_partidos.barras`