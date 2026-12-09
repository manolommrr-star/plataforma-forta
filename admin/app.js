// Configuración de desarrollo - cambiar a false para producción
const DEV_MODE = true;

// Mock user para desarrollo
const DEV_USER = {
  uid: 'dev-admin-001',
  email: 'admin@forta.local',
  displayName: 'Admin Dev'
};
const DEV_ROLE = 'admin';
const DEV_PERMISSIONS = ['read', 'write', 'delete', 'approve', 'audit'];

/**
 * Firebase Admin - Aplicación Principal
 * Inicialización y coordinación de módulos
 */

import { initFirebase } from './firebase-config.js';
import { initAuth, signInWithGoogle, signOut, onAuthChange, hasPermission, showToast, setDevPermissions } from './auth.js';
import { initCollectionsExplorer, selectCollection, loadDocuments, handleGlobalSearch, goBackToCollection, createNewDocument, applyFilters, clearFilters, setPageSize, toggleSelectAll } from './collections.js';
import { initAuditView, showAuditView } from './audit.js';
import { openFieldEditor, openBulkEditModal, handleBulkOperationChange, handleBulkNext, handleBulkBack, executeBulkEdit, saveFieldEdit } from './editor.js';
import { openModal, closeModal, toggleSidebar, closeSidebar, toggleUserMenu, showLoading, hideLoading } from './ui.js';
import { getSchema, getFieldMeta, isReadonlyField, isCriticalField, getFieldUIType, getFieldOptions, validateDocument, validateValue } from './schemas.js';

// Estado global de la app
window.currentCollection = null;
window.currentUser = null;
window.userRole = 'viewer';

// Inicialización principal
async function initApp() {
  console.log('[App] Iniciando Firebase Admin...');
  
  try {
    // 1. Inicializar Firebase
    await initFirebase();
    
    if (DEV_MODE) {
      // MODO DESARROLLO: Bypass auth, usuario admin mock
      console.log('[App] MODO DESARROLLO - Auth bypass activado');
      setupDevAuth();
    } else {
      // 2. Inicializar Auth (producción)
      await initAuth();
      
      // 3. Configurar listeners de auth
      onAuthChange((user, role, permissions) => {
        window.currentUser = user;
        window.userRole = role;
        updateUIPermissions(role, permissions);
      });
    }
    
    // 4. Inicializar explorador de colecciones
    await initCollectionsExplorer();
    
    // 5. Inicializar vista de auditoría
    initAuditView();
    
    // 6. Configurar event listeners globales
    setupGlobalEventListeners();
    
    // 7. Exponer funciones globales para uso en HTML
    exposeGlobalFunctions();
    
    console.log('[App] Inicialización completada');
  } catch (error) {
    console.error('[App] Error en inicialización:', error);
    showToast('Error al inicializar la aplicación: ' + error.message, 'error');
  }
}

function setupDevAuth() {
  // Configurar usuario mock
  window.currentUser = DEV_USER;
  window.userRole = DEV_ROLE;
  
  // Actualizar UI para usuario autenticado
  const authScreen = document.getElementById('auth-screen');
  const mainScreen = document.getElementById('main-screen');
  const userAvatar = document.getElementById('user-avatar');
  const userName = document.getElementById('user-name');
  const dropdownEmail = document.getElementById('dropdown-email');
  const dropdownRole = document.getElementById('dropdown-role');
  
  if (authScreen) authScreen.classList.add('hidden');
  if (mainScreen) mainScreen.classList.remove('hidden');
  
  if (userAvatar) userAvatar.textContent = DEV_USER.displayName.charAt(0).toUpperCase();
  if (userName) userName.textContent = DEV_USER.displayName;
  if (dropdownEmail) dropdownEmail.textContent = DEV_USER.email;
  if (dropdownRole) {
    dropdownRole.textContent = DEV_ROLE;
    dropdownRole.className = `badge badge-danger`;
  }
  
  // Permisos
  updateUIPermissions(DEV_ROLE, DEV_PERMISSIONS);
  setDevPermissions(DEV_ROLE, DEV_PERMISSIONS);
}

function setupGlobalEventListeners() {
  if (!DEV_MODE) {
    // Login (solo producción)
    document.getElementById('btn-signin').addEventListener('click', async () => {
      hideAuthError();
      await signInWithGoogle();
    });
  
    // Logout (producción)
    document.getElementById('btn-signout').addEventListener('click', signOut);
  } else {
    // Dev mode: logout solo recarga la página
    document.getElementById('btn-signout').addEventListener('click', () => {
      if (confirm('¿Recargar para reiniciar sesión de desarrollo?')) {
        window.location.reload();
      }
    });
    
    // Ocultar botón de login en dev mode
    const signinBtn = document.getElementById('btn-signin');
    if (signinBtn) signinBtn.style.display = 'none';
  }

  // Sidebar toggle
  document.getElementById('btn-menu-toggle').addEventListener('click', toggleSidebar);
  
  // User menu
  document.getElementById('btn-user-menu').addEventListener('click', toggleUserMenu);

  // Refresh
  document.getElementById('btn-refresh').addEventListener('click', () => {
    if (window.currentCollection) {
      loadDocuments(window.currentCollection);
    }
  });

  // Bulk edit
  document.getElementById('btn-bulk-edit').addEventListener('click', () => {
    const selectedIds = Array.from(document.querySelectorAll('.doc-checkbox:checked')).map(cb => cb.value);
    openBulkEditModal(selectedIds);
  });

  // Audit log
  document.getElementById('btn-audit-log').addEventListener('click', showAuditView);

  // Global search
  let searchDebounce = null;
  document.getElementById('global-search').addEventListener('input', (e) => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      handleGlobalSearch(e.target.value);
    }, 300);
  });

  // Bulk operation change
  document.querySelectorAll('input[name="bulk-operation"]').forEach(radio => {
    radio.addEventListener('change', () => {
      window.handleBulkOperationChange?.();
    });
  });

  // Bulk next/prev/back
  document.getElementById('bulk-next').addEventListener('click', () => window.handleBulkNext?.());
  document.getElementById('bulk-prev').addEventListener('click', () => window.handleBulkBack?.());
  document.getElementById('bulk-back').addEventListener('click', () => window.handleBulkBack?.());
  document.getElementById('bulk-execute').addEventListener('click', () => window.executeBulkEdit?.());

  // Field editor modal
  document.getElementById('field-editor-save').addEventListener('click', () => window.saveFieldEdit?.());
  document.getElementById('field-editor-cancel').addEventListener('click', () => closeModal('field-editor-modal'));

  // Confirm modal
  document.getElementById('confirm-cancel').addEventListener('click', () => closeModal('confirm-modal'));

  // Keyboard shortcuts
  document.addEventListener('keydown', handleKeyboardShortcuts);
}

function handleKeyboardShortcuts(e) {
  // Escape para cerrar modals
  if (e.key === 'Escape') {
    const modals = document.querySelectorAll('.modal:not(.hidden)');
    modals.forEach(modal => closeModal(modal.id));
    closeSidebar();
  }

  // Ctrl/Cmd + K para búsqueda global
  if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
    e.preventDefault();
    document.getElementById('global-search').focus();
  }

  // Ctrl/Cmd + S para guardar en editor
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    if (!document.getElementById('editor-view').classList.contains('hidden')) {
      e.preventDefault();
      document.getElementById('btn-save-document')?.click();
    }
  }
}

function exposeGlobalFunctions() {
  // Exponer para uso en HTML onclick y otros módulos
  window.selectCollection = selectCollection;
  window.loadDocuments = loadDocuments;
  window.goBackToCollection = goBackToCollection;
  window.createNewDocument = createNewDocument;
  window.openFieldEditor = openFieldEditor;
  window.openBulkEditModal = openBulkEditModal;
  window.applyFilters = applyFilters;
  window.clearFilters = clearFilters;
  window.setPageSize = setPageSize;
  window.toggleSelectAll = toggleSelectAll;
  window.showAuditView = showAuditView;
  window.handleBulkOperationChange = () => import('./editor.js').then(m => m.handleBulkOperationChange());
  window.handleBulkNext = () => import('./editor.js').then(m => m.handleBulkNext());
  window.handleBulkBack = () => import('./editor.js').then(m => m.handleBulkBack());
  window.executeBulkEdit = () => import('./editor.js').then(m => m.executeBulkEdit());
  window.saveFieldEdit = () => import('./editor.js').then(m => m.saveFieldEdit());
  window.openModal = openModal;
  window.closeModal = closeModal;
  window.showLoading = showLoading;
  window.hideLoading = hideLoading;
  window.showToast = showToast;
  window.toggleSidebar = toggleSidebar;
  window.toggleUserMenu = toggleUserMenu;
  
  // Schema functions
  window.getSchema = getSchema;
  window.getFieldMeta = getFieldMeta;
  window.isReadonlyField = isReadonlyField;
  window.isCriticalField = isCriticalField;
  window.getFieldUIType = getFieldUIType;
  window.getFieldOptions = getFieldOptions;
  window.validateDocument = validateDocument;
  window.validateValue = validateValue;
}

function updateUIPermissions(role, permissions) {
  // Actualizar visibilidad de elementos según permisos
  const canWrite = permissions.includes('write');
  const canDelete = permissions.includes('delete');
  const canApprove = permissions.includes('approve');
  const canAudit = permissions.includes('audit');

  // Botones de acción
  document.getElementById('btn-add-document').style.display = canWrite ? 'flex' : 'none';
  document.getElementById('btn-bulk-edit').style.display = canWrite ? 'flex' : 'none';
  document.getElementById('btn-audit-log').style.display = canAudit ? 'flex' : 'none';

  // Actualizar botones en tabla si existe
  document.querySelectorAll('.action-btn.edit').forEach(btn => {
    btn.disabled = !canWrite;
  });
  document.querySelectorAll('.action-btn.delete').forEach(btn => {
    btn.disabled = !canDelete;
  });

  // Actualizar badge de rol
  const dropdownRole = document.getElementById('dropdown-role');
  if (dropdownRole) {
    dropdownRole.textContent = role;
    dropdownRole.className = `badge badge-${getRoleBadgeClass(role)}`;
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

function hideAuthError() {
  const errorEl = document.getElementById('auth-error');
  if (errorEl) errorEl.classList.add('hidden');
}

// Iniciar cuando el DOM esté listo
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}

// Manejo de errores globales
window.addEventListener('unhandledrejection', (event) => {
  console.error('[App] Promise rechazada:', event.reason);
  showToast('Error inesperado: ' + event.reason?.message, 'error');
});

window.addEventListener('error', (event) => {
  console.error('[App] Error global:', event.error);
  // No mostrar toast para cada error JS, solo los importantes
});

console.log('[App] Módulo principal cargado');