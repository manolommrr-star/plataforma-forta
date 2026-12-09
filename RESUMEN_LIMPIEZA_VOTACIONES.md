# Resumen de cambios para limpiar municipios_votaciones

## Cambios realizados

### 1. Scripts creados en `scripts/`
- **`backup-municipios-votaciones.js`** - Hace backup completo de la colección a `data/backups/` y `data/backup_municipios_votaciones.json`
- **`clean-municipios-votaciones.js`** - Limpia la colección dejando SOLO el campo `votos_partidos` (necesario para gráficas)

### 2. `public/dashboard.js` actualizado
- Línea 153: Query de Firestore ahora usa `.select('votos_partidos')` para cargar solo ese campo
- Comentarios de cabecera actualizados para reflejar la nueva estrategia de carga
- Log message actualizado

### 3. `package.json` actualizado
- Agregada dependencia `firebase-admin`
- Agregados scripts npm:
  - `npm run backup:votaciones` - Ejecuta backup
  - `npm run clean:votaciones` - Ejecuta limpieza

## Próximos pasos para el usuario

### 1. Configurar credenciales de Firebase Admin
Necesitas una **service account key** con permisos de Firestore:

```bash
# Opción A: Variable de entorno (recomendado)
export GOOGLE_APPLICATION_CREDENTIALS="/ruta/a/service-account-key.json"

# Opción B: Colocar archivo en raíz del proyecto
# service-account-key.json
```

La service account debe tener rol **Cloud Datastore Owner** o **Firebase Admin** en el proyecto `plataforma-forta`.

### 2. Ejecutar backup (¡PRIMERO!)
```bash
npm run backup:votaciones
```
Esto crea:
- `data/backups/municipios_votaciones_backup_YYYY-MM-DDTHH-MM-SS.json` (con timestamp)
- `data/backup_municipios_votaciones.json` (backup estándar sobrescrito)

### 3. Ejecutar limpieza
```bash
npm run clean:votaciones
```
Esto:
- Mantiene solo `votos_partidos` en cada documento
- Si no existe `votos_partidos`, crea estructura vacía para las 3 elecciones:
  - `2025 alcaldes`
  - `2024 locales`
  - `2024 federales`
- Actualiza `updatedAt` y `updatedBy`

## Estructura esperada de `votos_partidos` en Firestore

```javascript
votos_partidos: {
  "2025 alcaldes": { 
    total: 123, 
    barras: [
      { partido: "MORENA", votos: 50, pct: 40.7 },
      { partido: "PAN", votos: 40, pct: 32.5 },
      ...
    ]
  },
  "2024 locales": { total: 456, barras: [...] },
  "2024 federales": { total: 789, barras: [...] }
}
```

## Notas importantes

1. **Datos de respaldo en JSON**: El fallback a `data/municipios_votaciones.json` sigue teniendo todos los campos originales (`votos_2024_locales`, `pp_diputado_federal`, etc.). El dashboard los usará si Firestore falla.

2. **Campos que ya NO vienen de Firestore** (solo de JSON fallback):
   - `votos_2024_locales`, `pct_2024_locales`
   - `votos_2024_federales`, `pct_2024_federales`
   - `votos_2025_alcaldes`, `pct_2025`
   - `pp_diputado_federal`, `pp_diputado_local`, `pp_presidente_municipal`
   - `metricas`, `metadata`

3. **Exportación**: El código de exportación (líneas 1600-1602) usa `votos_partidos` como fuente principal con fallback a los campos antiguos.

4. **Para poblar `votos_partidos` real**: Necesitas datos a nivel de partido por municipio. Si no los tienes, las gráficas mostrarán "Sin datos" hasta que se importe esa información.