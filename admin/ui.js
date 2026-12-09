/**
 * Utilidades de UI Comunes
 * Modals, Toasts, Loading, Confirmaciones
 */

// ========================================
// MODALS
// ========================================

const openModals = new Set();

export function openModal(modalId) {
  const modal = document.getElementById(modalId);
  const overlay = document.getElementById('modal-overlay');
  
  if (!modal) return;
  
  modal.classList.remove('hidden');
  overlay.classList.remove('hidden');
  openModals.add(modalId);
  
  // Focus first focusable element
  const focusable = modal.querySelector('button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
  if (focusable) focusable.focus();
  
  // Trap focus
  modal.addEventListener('keydown', trapFocus);
  
  // Close on Escape
  document.addEventListener('keydown', handleEscapeKey);
  
  // Close on overlay click
  overlay.onclick = () => closeModal(modalId);
  
  // Close buttons
  modal.querySelectorAll('.modal-close').forEach(btn => {
    btn.onclick = () => closeModal(modalId);
  });
}

export function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  const overlay = document.getElementById('modal-overlay');
  
  if (!modal) return;
  
  modal.classList.add('hidden');
  openModals.delete(modalId);
  
  if (openModals.size === 0) {
    overlay.classList.add('hidden');
    document.removeEventListener('keydown', handleEscapeKey);
  }
  
  modal.removeEventListener('keydown', trapFocus);
}

function handleEscapeKey(e) {
  if (e.key === 'Escape' && openModals.size > 0) {
    const lastModal = [...openModals].pop();
    closeModal(lastModal);
  }
}

function trapFocus(e) {
  if (e.key !== 'Tab') return;
  
  const modal = document.getElementById([...openModals].pop());
  if (!modal) return;
  
  const focusableElements = modal.querySelectorAll(
    'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  );
  
  const firstElement = focusableElements[0];
  const lastElement = focusableElements[focusableElements.length - 1];
  
  if (e.shiftKey && document.activeElement === firstElement) {
    e.preventDefault();
    lastElement.focus();
  } else if (!e.shiftKey && document.activeElement === lastElement) {
    e.preventDefault();
    firstElement.focus();
  }
}

// Cerrar modals al hacer click fuera
document.addEventListener('click', (e) => {
  if (e.target.id === 'modal-overlay') {
    [...openModals].forEach(closeModal);
  }
});

// ========================================
// CONFIRM MODAL
// ========================================

export function showConfirmModal(title, message, onConfirm, onCancel) {
  return new Promise((resolve) => {
    const modal = document.getElementById('confirm-modal');
    const titleEl = document.getElementById('confirm-title');
    const messageEl = document.getElementById('confirm-message');
    const okBtn = document.getElementById('confirm-ok');
    const cancelBtn = document.getElementById('confirm-cancel');

    titleEl.textContent = title;
    messageEl.textContent = message;

    const cleanup = () => {
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      closeModal('confirm-modal');
    };

    okBtn.onclick = () => {
      cleanup();
      onConfirm?.();
      resolve(true);
    };

    cancelBtn.onclick = () => {
      cleanup();
      onCancel?.();
      resolve(false);
    };

    openModal('confirm-modal');
  });
}

// ========================================
// TOASTS
// ========================================

export function showToast(message, type = 'info', duration = 4000) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  
  const icons = {
    success: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
    error: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
    warning: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    info: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>'
  };

  toast.innerHTML = `
    <div class="toast-icon">${icons[type] || icons.info}</div>
    <div class="toast-message">${escapeHtml(message)}</div>
    <button class="toast-close" aria-label="Cerrar">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <line x1="18" y1="6" x2="6" y2="18"/>
        <line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    </button>
  `;

  toast.querySelector('.toast-close').onclick = () => removeToast(toast);
  container.appendChild(toast);

  // Auto remove
  if (duration > 0) {
    setTimeout(() => removeToast(toast), duration);
  }
}

function removeToast(toast) {
  toast.style.animation = 'slideIn 0.3s ease reverse';
  setTimeout(() => toast.remove(), 300);
}

// Exponer globalmente para uso en otros módulos
window.showToast = showToast;

// ========================================
// LOADING OVERLAY
// ========================================

export function showLoading(text = 'Cargando...') {
  const overlay = document.getElementById('loading-overlay');
  const textEl = document.getElementById('loading-text');
  
  if (textEl) textEl.textContent = text;
  if (overlay) overlay.classList.remove('hidden');
}

export function hideLoading() {
  const overlay = document.getElementById('loading-overlay');
  if (overlay) overlay.classList.add('hidden');
}

// ========================================
// SIDEBAR TOGGLE
// ========================================

export function toggleSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  
  if (window.innerWidth <= 1024) {
    sidebar.classList.toggle('open');
    if (overlay) overlay.classList.toggle('visible');
  } else {
    sidebar.classList.toggle('collapsed');
  }
}

export function closeSidebar() {
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  
  sidebar.classList.remove('open');
  if (overlay) overlay.classList.remove('visible');
}

// ========================================
// USER MENU
// ========================================

export function toggleUserMenu() {
  const dropdown = document.getElementById('user-dropdown');
  const trigger = document.getElementById('btn-user-menu');
  
  dropdown.classList.toggle('hidden');
  trigger.setAttribute('aria-expanded', !dropdown.classList.contains('hidden'));
}

// Cerrar dropdown al hacer click fuera
document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('user-dropdown');
  const trigger = document.getElementById('btn-user-menu');
  
  if (dropdown && !dropdown.classList.contains('hidden')) {
    if (!dropdown.contains(e.target) && !trigger.contains(e.target)) {
      dropdown.classList.add('hidden');
      trigger.setAttribute('aria-expanded', 'false');
    }
  }
});

// ========================================
// UTILIDADES
// ========================================

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

export function formatBytes(bytes, decimals = 2) {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

export function formatRelativeTime(date) {
  const now = new Date();
  const diff = now - new Date(date);
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (days > 0) return `hace ${days} día${days > 1 ? 's' : ''}`;
  if (hours > 0) return `hace ${hours} hora${hours > 1 ? 's' : ''}`;
  if (minutes > 0) return `hace ${minutes} minuto${minutes > 1 ? 's' : ''}`;
  return 'hace un momento';
}

export function debounce(fn, delay) {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

export function throttle(fn, limit) {
  let inThrottle;
  return (...args) => {
    if (!inThrottle) {
      fn(...args);
      inThrottle = true;
      setTimeout(() => inThrottle = false, limit);
    }
  };
}

// ========================================
// ANIMACIONES CSS DINÁMICAS
// ========================================

// Inyectar keyframes para toast slideIn reverse
const style = document.createElement('style');
style.textContent = `
  @keyframes slideIn {
    from { opacity: 0; transform: translateX(100%); }
    to { opacity: 1; transform: translateX(0); }
  }
  
  .toast { animation: slideIn 0.3s ease; }
`;
document.head.appendChild(style);