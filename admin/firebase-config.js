/**
 * Firebase Configuration
 * Configuración real de Firebase para Plataforma Forta
 */

window.firebaseConfig = {
  apiKey: "AIzaSyAIk9eiZ8iMHxtd834hI-xv_i2OjoWb2ts",
  authDomain: "plataforma-forta.firebaseapp.com",
  projectId: "plataforma-forta",
  storageBucket: "plataforma-forta.firebasestorage.app",
  messagingSenderId: "904780737662",
  appId: "1:904780737662:web:c788edb7639ae4cc52fc2f"
};

// Colecciones permitidas para administración (seguridad)
window.ALLOWED_COLLECTIONS = [
  'usuarios',
  'municipios_info',
  'municipios_votaciones',
  'municipios_contactos',
  'products',
  'orders',
  'categories',
  'settings',
  'notifications',
  'audit_logs'
];

// Configuración de la app
window.APP_CONFIG = {
  pageSize: 25,
  maxPageSize: 100,
  maxBulkEditDocs: 500,
  debounceMs: 300,
  toastDuration: 4000,
  // Campos de solo lectura del sistema
  systemFields: ['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'],
  // Roles y permisos
  roles: {
    admin: ['read', 'write', 'delete', 'approve', 'audit'],
    editor: ['read', 'write'],
    viewer: ['read'],
    auditor: ['read', 'audit']
  }
};

// Inicializar Firebase
let firebaseApp = null;
let db = null;
let auth = null;
let functions = null;

export function initFirebase() {
  if (firebaseApp) return { app: firebaseApp, db, auth, functions };

  try {
    firebaseApp = firebase.initializeApp(window.firebaseConfig);
    db = firebase.getFirestore(firebaseApp);
    auth = firebase.getAuth(firebaseApp);
    functions = firebase.getFunctions(firebaseApp);
    console.log('[Firebase] Inicializado correctamente');
    return { app: firebaseApp, db, auth, functions };
  } catch (error) {
    console.error('[Firebase] Error al inicializar:', error);
    throw error;
  }
}

export function getFirestore() {
  if (!db) initFirebase();
  return db;
}

export function getAuth() {
  if (!auth) initFirebase();
  return auth;
}

export function getFunctions() {
  if (!functions) initFirebase();
  return functions;
}

// Helpers para Firestore
export const fsHelpers = {
  // Convertir Timestamp a ISO string
  timestampToISO: (timestamp) => {
    if (!timestamp) return null;
    if (timestamp instanceof firebase.Timestamp) {
      return timestamp.toDate().toISOString();
    }
    if (timestamp instanceof Date) {
      return timestamp.toISOString();
    }
    return timestamp;
  },

  // Convertir ISO string a Timestamp
  isoToTimestamp: (isoString) => {
    if (!isoString) return null;
    return firebase.Timestamp.fromDate(new Date(isoString));
  },

  // Obtener valor anidado con dot notation
  getNestedValue: (obj, path) => {
    if (!obj || !path) return undefined;
    return path.split('.').reduce((current, key) => current?.[key], obj);
  },

  // Establecer valor anidado con dot notation
  setNestedValue: (obj, path, value) => {
    if (!obj || !path) return obj;
    const keys = path.split('.');
    const lastKey = keys.pop();
    const target = keys.reduce((current, key) => {
      if (!(key in current)) current[key] = {};
      return current[key];
    }, obj);
    target[lastKey] = value;
    return obj;
  },

  // Eliminar valor anidado
  deleteNestedValue: (obj, path) => {
    if (!obj || !path) return obj;
    const keys = path.split('.');
    const lastKey = keys.pop();
    const target = keys.reduce((current, key) => current?.[key], obj);
    if (target) delete target[lastKey];
    return obj;
  },

  // Clonar profundo
  deepClone: (obj) => JSON.parse(JSON.stringify(obj)),

  // Comparar valores
  valuesEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),

  // Generar ID de documento
  generateDocId: () => {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let id = '';
    for (let i = 0; i < 20; i++) {
      id += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return id;
  }
};

// Validar que una colección está permitida
export function isCollectionAllowed(collectionName) {
  return window.ALLOWED_COLLECTIONS.includes(collectionName);
}

// Obtener referencia a colección con validación
export function getValidatedCollection(collectionName) {
  if (!isCollectionAllowed(collectionName)) {
    throw new Error(`Colección no permitida: ${collectionName}`);
  }
  const db = getFirestore();
  return firebase.collection(db, collectionName);
}

// Obtener referencia a documento con validación
export function getValidatedDoc(collectionName, docId) {
  if (!isCollectionAllowed(collectionName)) {
    throw new Error(`Colección no permitida: ${collectionName}`);
  }
  const db = getFirestore();
  return firebase.doc(db, collectionName, docId);
}
