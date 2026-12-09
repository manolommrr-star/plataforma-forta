# Firebase Admin Tool - MVP

Herramienta de administración de datos para Firebase con validación de esquemas, RBAC y auditoría.

## Estructura del Proyecto

```
admin/
├── index.html          # Página principal
├── styles.css          # Estilos CSS
├── app.js              # Aplicación principal (entry point)
├── firebase-config.js  # Configuración Firebase + helpers
├── schemas.js          # Esquemas de validación (Zod-like vanilla)
├── auth.js             # Autenticación Google + RBAC
├── collections.js      # Explorador colecciones + editor documentos
├── editor.js           # Editor campo individual + bulk edit
├── audit.js            # Visor de auditoría
└── ui.js               # Utilidades UI (modals, toasts, loading)
```

## Configuración Inicial

### 1. Configurar Firebase

Edita `firebase-config.js` con tus credenciales:

```javascript
window.firebaseConfig = {
  apiKey: "TU_API_KEY",
  authDomain: "TU_PROJECT_ID.firebaseapp.com",
  projectId: "TU_PROJECT_ID",
  storageBucket: "TU_PROJECT_ID.appspot.com",
  messagingSenderId: "TU_SENDER_ID",
  appId: "TU_APP_ID"
};
```

### 2. Configurar Colecciones Permitidas

En `firebase-config.js`:

```javascript
window.ALLOWED_COLLECTIONS = [
  'users',
  'products',
  'orders',
  'categories',
  'settings',
  'notifications',
  'audit_logs'
];
```

### 3. Configurar Reglas de Firestore

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    // Colecciones administradas
    match /users/{docId} {
      allow read: if request.auth != null && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role in ['admin', 'editor', 'viewer', 'auditor'];
      allow write: if request.auth != null && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role in ['admin', 'editor'];
      allow delete: if request.auth != null && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'admin';
    }
    
    match /products/{docId} { ... }
    match /orders/{docId} { ... }
    match /categories/{docId} { ... }
    match /settings/{docId} { ... }
    match /notifications/{docId} { ... }
    
    // Auditoría - solo lectura para auditores/admins, escritura solo via Cloud Functions
    match /audit_logs/{docId} {
      allow read: if request.auth != null && get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role in ['admin', 'auditor'];
      allow write: if false; // Solo Cloud Functions
    }
  }
}
```

### 4. Configurar Custom Claims (Cloud Function)

```javascript
// functions/index.js
const functions = require('firebase-functions');
const admin = require('firebase-admin');

exports.setAdminRole = functions.https.onCall(async (data, context) => {
  if (!context.auth) throw new functions.https.HttpsError('unauthenticated', 'No autenticado');
  
  // Verificar que el solicitante es admin
  const caller = await admin.auth().getUser(context.auth.uid);
  const callerClaims = (await admin.auth().getUser(caller.uid)).customClaims || {};
  if (callerClaims.role !== 'admin') {
    throw new functions.https.HttpsError('permission-denied', 'Solo admins pueden asignar roles');
  }
  
  const { uid, role } = data;
  const validRoles = ['admin', 'editor', 'viewer', 'auditor'];
  if (!validRoles.includes(role)) {
    throw new functions.https.HttpsError('invalid-argument', 'Rol inválido');
  }
  
  await admin.auth().setCustomUserClaims(uid, { 
    role,
    permissions: getPermissionsForRole(role)
  });
  
  return { success: true };
});

function getPermissionsForRole(role) {
  const roles = {
    admin: ['read', 'write', 'delete', 'approve', 'audit'],
    editor: ['read', 'write'],
    viewer: ['read'],
    auditor: ['read', 'audit']
  };
  return roles[role] || ['read'];
}
```

## Despliegue

### Opción 1: Firebase Hosting (Recomendado)

```bash
# Instalar Firebase CLI
npm install -g firebase-tools

# Login
firebase login

# Inicializar en la carpeta admin
cd admin
firebase init hosting

# Configurar:
# - Public directory: .
# - Single-page app: Yes
# - Overwrite index.html: No

# Desplegar
firebase deploy --only hosting
```

### Opción 2: Servidor Estático Local (Desarrollo)

```bash
# Python 3
cd admin
python -m http.server 8080

# Node.js (serve)
npx serve .

# PHP
php -S localhost:8080
```

## Uso

1. Abre la URL desplegada
2. Click en "Iniciar sesión con Google"
3. Debes tener un usuario en la colección `users` con rol `admin`, `editor`, `viewer` o `auditor`
4. Navega por las colecciones en el sidebar izquierdo

## Funcionalidades MVP

### Explorador de Colecciones
- Lista paginada de documentos
- Filtros por campo y valor
- Búsqueda global por ID
- Selección múltiple para bulk edit

### Editor de Documentos
- Formulario dinámico basado en esquemas
- Validación en tiempo real (cliente + servidor)
- Campos: string, number, boolean, array, object, timestamp, reference
- Soporte para objetos anidados y arrays de objetos
- Campos de solo lectura (createdAt, updatedAt, etc.)

### Edición en Masa (Bulk Edit)
- Operaciones: set, increment, delete, arrayUnion, arrayRemove
- Vista previa de cambios antes de ejecutar
- Límite configurable (default 500 docs)

### Auditoría
- Registro inmutable de todos los cambios
- Filtros por colección, acción, fecha
- Exportación a CSV
- Paginación

### Seguridad
- Autenticación Google OAuth
- RBAC basado en custom claims (admin/editor/viewer/auditor)
- Validación de esquemas en 3 capas (cliente, API, Firestore rules)
- Campos críticos requieren aprobación (configurable)

## Extender Esquemas

Edita `schemas.js` para agregar/modificar colecciones:

```javascript
export const COLLECTION_SCHEMAS = {
  // ... existentes
  
  miColeccion: {
    type: 'object',
    properties: {
      nombre: { type: 'string', minLength: 1, maxLength: 100, required: true },
      activo: { type: 'boolean', default: true },
      // ...
    }
  }
};

// Metadatos UI
export const FIELD_UI_META = {
  miColeccion: {
    nombre: { label: 'Nombre', type: 'text', help: 'Nombre completo', critical: false },
    activo: { label: 'Activo', type: 'boolean', help: 'Estado del registro', critical: false }
  }
};
```

Luego agrega la colección a `ALLOWED_COLLECTIONS` en `firebase-config.js`.

## Estructura de Datos de Auditoría

Los logs se guardan automáticamente en `audit_logs`:

```javascript
{
  timestamp: Timestamp,
  userId: "uid",
  userEmail: "user@domain.com",
  userRole: "editor",
  action: "create" | "update" | "delete" | "bulk_update",
  collection: "products",
  documentId: "doc123",
  fieldPath: "price", // null si es documento completo
  previousValue: 29.99,
  newValue: 34.99,
  metadata: {
    ip: "192.168.1.1",
    userAgent: "Mozilla/...",
    sessionId: "abc123",
    batchId: "bulk_456" // solo para bulk_update
  },
  integrityHash: "sha256..."
}
```

## Próximos Pasos (Roadmap)

- [ ] Cloud Functions para auditoría automática
- [ ] Point-in-time recovery UI
- [ ] Import/Export CSV/JSON
- [ ] Webhooks para cambios externos
- [ ] SSO (SAML/OIDC)
- [ ] Multi-proyecto / multi-entorno
- [ ] Tests E2E (Playwright/Cypress)

## Licencia

MIT - Para uso interno de Plataforma Forta