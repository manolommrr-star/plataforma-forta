/**
 * Autenticación y Autorización
 * Maneja login con Google, roles y permisos
 */

import { getAuth, getFirestore } from './firebase-config.js';

let currentUser = null;
let userRole = 'viewer';
let userPermissions = [];
let authListeners = [];

// Mapeo de roles a permisos
const ROLE_PERMISSIONS = {
  admin: ['read', 'write', 'delete', 'approve', 'audit'],
  editor: ['read', 'write'],
  viewer: ['read'],
  auditor: ['read', 'audit']
};

// Custom claims esperados en el token
const CUSTOM_CLAIMS = {
  role: 'role',
  permissions: 'permissions'
};

export async function initAuth() {
  const auth = getAuth();
  
  return new Promise((resolve) => {
    firebase.onAuthStateChanged(auth, async (user) => {
      if (user) {
        await loadUserData(user);
      } else {
        currentUser = null;
        userRole = 'viewer';
        userPermissions = [];
        updateUIForAuthState(false);
      }
      notifyAuthListeners();
      resolve();
    });
  });
}

async function loadUserData(user) {
  currentUser = user;
  
  try {
    // Obtener custom claims del token ID
    const idTokenResult = await user.getIdTokenResult();
    const claims = idTokenResult.claims;
    
    userRole = claims[CUSTOM_CLAIMS.role] || 'viewer';
    userPermissions = claims[CUSTOM_CLAIMS.permissions] || ROLE_PERMISSIONS[userRole] || ['read'];
    
    // Verificar en Firestore si existe documento de usuario con rol
    const db = getFirestore();
    const userDoc = await firebase.getDoc(firebase.doc(db, 'users', user.uid));
    
    if (userDoc.exists()) {
      const userData = userDoc.data();
      if (userData.role && userData.role !== userRole) {
        userRole = userData.role;
        userPermissions = ROLE_PERMISSIONS[userRole] || ['read'];
      }
    }
    
    updateUIForAuthState(true);
  } catch (error) {
    console.error('[Auth] Error cargando datos de usuario:', error);
    userRole = 'viewer';
    userPermissions = ['read'];
    updateUIForAuthState(true);
  }
}

function updateUIForAuthState(isSignedIn) {
  const authScreen = document.getElementById('auth-screen');
  const mainScreen = document.getElementById('main-screen');
  const userAvatar = document.getElementById('user-avatar');
  const userName = document.getElementById('user-name');
  const dropdownEmail = document.getElementById('dropdown-email');
  const dropdownRole = document.getElementById('dropdown-role');

  if (isSignedIn && currentUser) {
    authScreen.classList.add('hidden');
    mainScreen.classList.remove('hidden');
    
    // Avatar con iniciales
    const name = currentUser.displayName || currentUser.email.split('@')[0];
    userAvatar.textContent = name.charAt(0).toUpperCase();
    userName.textContent = name;
    
    dropdownEmail.textContent = currentUser.email;
    dropdownRole.textContent = userRole;
    dropdownRole.className = `badge badge-${getRoleBadgeClass(userRole)}`;
  } else {
    authScreen.classList.remove('hidden');
    mainScreen.classList.add('hidden');
  }
}

function getRoleBadgeClass(role) {
  switch (role) {
    case 'admin': return 'danger';
    case 'editor': return 'warning';
    case 'auditor': return 'info';
    default: return 'neutral';
  }
}

export function signInWithGoogle() {
  const auth = getAuth();
  const provider = new firebase.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  
  return firebase.signInWithPopup(auth, provider)
    .then((result) => {
      showToast('Bienvenido, ' + (result.user.displayName || 'usuario'), 'success');
      return result.user;
    })
    .catch((error) => {
      console.error('[Auth] Error en login:', error);
      const errorMsg = getAuthErrorMessage(error.code);
      showAuthError(errorMsg);
      throw error;
    });
}

export function signOut() {
  const auth = getAuth();
  return firebase.signOut(auth)
    .then(() => {
      showToast('Sesión cerrada', 'info');
    })
    .catch((error) => {
      console.error('[Auth] Error al cerrar sesión:', error);
      showToast('Error al cerrar sesión', 'error');
    });
}

function getAuthErrorMessage(code) {
  const messages = {
    'auth/popup-closed-by-user': 'Ventana de login cerrada',
    'auth/cancelled-popup-request': 'Login cancelado',
    'auth/network-request-failed': 'Error de conexión',
    'auth/unauthorized-domain': 'Dominio no autorizado',
    'auth/operation-not-allowed': 'Proveedor no habilitado'
  };
  return messages[code] || 'Error de autenticación';
}

function showAuthError(message) {
  const errorEl = document.getElementById('auth-error');
  errorEl.textContent = message;
  errorEl.classList.remove('hidden');
}

export function hideAuthError() {
  const errorEl = document.getElementById('auth-error');
  errorEl.classList.add('hidden');
}

// Verificaciones de permisos
export function hasPermission(permission) {
  return userPermissions.includes(permission);
}

export function canRead(collection) {
  return hasPermission('read');
}

export function canWrite(collection) {
  return hasPermission('write');
}

export function canDelete(collection) {
  return hasPermission('delete');
}

export function canApprove(collection) {
  return hasPermission('approve');
}

export function canAudit() {
  return hasPermission('audit');
}

export function getCurrentUser() {
  return currentUser;
}

export function getUserRole() {
  return userRole;
}

export function getUserPermissions() {
  return [...userPermissions];
}

// Dev mode: setear permisos manualmente
export function setDevPermissions(role, permissions) {
  userRole = role;
  userPermissions = [...permissions];
  console.log('[Auth] Dev permissions set:', { role, permissions });
}

// Event listeners para cambios de auth
export function onAuthChange(callback) {
  authListeners.push(callback);
  // Ejecutar inmediatamente si ya hay usuario
  if (currentUser) {
    callback(currentUser, userRole, userPermissions);
  }
  return () => {
    const index = authListeners.indexOf(callback);
    if (index > -1) authListeners.splice(index, 1);
  };
}

function notifyAuthListeners() {
  authListeners.forEach(cb => {
    try {
      cb(currentUser, userRole, userPermissions);
    } catch (e) {
      console.error('[Auth] Error en listener:', e);
    }
  });
}

// Verificar si el usuario actual puede editar un campo específico
export function canEditField(collectionName, fieldPath) {
  if (!canWrite(collectionName)) return false;
  
  // Campos de sistema siempre solo lectura para no-admins
  const systemFields = ['id', 'createdAt', 'updatedAt', 'createdBy', 'updatedBy'];
  if (systemFields.includes(fieldPath)) return userRole === 'admin';
  
  // Campos críticos requieren rol admin o approver
  if (window.isCriticalField && window.isCriticalField(collectionName, fieldPath)) {
    return userRole === 'admin' || userRole === 'approver' || hasPermission('approve');
  }
  
  return true;
}

// Toast helper (se define en ui.js pero la exponemos aquí)
export function showToast(message, type = 'info') {
  if (window.showToast) {
    window.showToast(message, type);
  }
}