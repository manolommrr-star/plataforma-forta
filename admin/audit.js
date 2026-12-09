/**
 * Visor de Auditoría
 * Muestra el historial de cambios en la base de datos
 */

import { getFirestore, fsHelpers } from './firebase-config.js';
import { canAudit, getCurrentUser } from './auth.js';
import { showToast, showLoading, hideLoading, openModal, closeModal } from './ui.js';

let auditQuery = null;
let auditLastDoc = null;
let auditFirstDoc = null;
let auditPageSize = 50;
let auditFilters = {
  collection: '',
  action: '',
  dateFrom: '',
  dateTo: ''
};

// Inicializar vista de auditoría
export function initAuditView() {
  setupAuditEventListeners();
  loadAuditCollections();
}

function setupAuditEventListeners() {
  document.getElementById('btn-apply-audit-filters').addEventListener('click', applyAuditFilters);
  document.getElementById('btn-audit-prev').addEventListener('click', goToAuditPrevPage);
  document.getElementById('btn-audit-next').addEventListener('click', goToAuditNextPage);
  document.getElementById('btn-export-audit').addEventListener('click', exportAuditCSV);
}

async function loadAuditCollections() {
  try {
    const select = document.getElementById('audit-collection-filter');
    select.innerHTML = '<option value="">Todas las colecciones</option>' +
      (window.ALLOWED_COLLECTIONS || []).map(c => `<option value="${c}">${c}</option>`).join('');
  } catch (error) {
    console.error('[Audit] Error cargando colecciones:', error);
  }
}

export async function showAuditView() {
  if (!canAudit()) {
    showToast('Sin permisos de auditoría', 'error');
    return;
  }

  document.getElementById('collection-view').classList.add('hidden');
  document.getElementById('editor-view').classList.add('hidden');
  document.getElementById('audit-view').classList.remove('hidden');

  // Reset filtros
  auditFilters = { collection: '', action: '', dateFrom: '', dateTo: '' };
  document.getElementById('audit-collection-filter').value = '';
  document.getElementById('audit-action-filter').value = '';
  document.getElementById('audit-date-from').value = '';
  document.getElementById('audit-date-to').value = '';

  auditLastDoc = null;
  auditFirstDoc = null;
  await loadAuditLogs();
}

async function loadAuditLogs(direction = 'next') {
  showLoading('Cargando auditoría...');

  try {
    const db = getFirestore();
    let q = firebase.collection(db, 'audit_logs');

    // Aplicar filtros
    if (auditFilters.collection) {
      q = firebase.query(q, firebase.where('collection', '==', auditFilters.collection));
    }
    if (auditFilters.action) {
      q = firebase.query(q, firebase.where('action', '==', auditFilters.action));
    }
    if (auditFilters.dateFrom) {
      const fromDate = new Date(auditFilters.dateFrom);
      fromDate.setHours(0, 0, 0, 0);
      q = firebase.query(q, firebase.where('timestamp', '>=', firebase.Timestamp.fromDate(fromDate)));
    }
    if (auditFilters.dateTo) {
      const toDate = new Date(auditFilters.dateTo);
      toDate.setHours(23, 59, 59, 999);
      q = firebase.query(q, firebase.where('timestamp', '<=', firebase.Timestamp.fromDate(toDate)));
    }

    // Orden por fecha descendente (más reciente primero)
    q = firebase.query(q, firebase.orderBy('timestamp', 'desc'));

    // Paginación
    if (direction === 'next' && auditLastDoc) {
      q = firebase.query(q, firebase.startAfter(auditLastDoc));
    } else if (direction === 'prev' && auditFirstDoc) {
      q = firebase.query(q, firebase.endBefore(auditFirstDoc));
      // Para paginación inversa, necesitamos orden ascendente temporalmente
      // Firestore no permite orden mixto en misma consulta con startAfter/endBefore
      // Solución: obtener más docs y revertir en cliente
      q = firebase.query(q, firebase.orderBy('timestamp', 'asc'));
    }

    q = firebase.query(q, firebase.limit(auditPageSize + 1));

    const snapshot = await firebase.getDocs(q);
    const docs = snapshot.docs.slice(0, auditPageSize);

    if (docs.length > 0) {
      auditFirstDoc = docs[0];
      auditLastDoc = docs[docs.length - 1];
    }

    const auditData = docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));

    // Si fue dirección prev, revertir orden
    if (direction === 'prev') {
      auditData.reverse();
    }

    renderAuditTable(auditData);
    updateAuditPagination(docs.length === auditPageSize + 1, direction === 'prev');
  } catch (error) {
    console.error('[Audit] Error cargando logs:', error);
    showToast('Error al cargar auditoría: ' + error.message, 'error');
    renderAuditEmptyState();
  } finally {
    hideLoading();
  }
}

function applyAuditFilters() {
  auditFilters = {
    collection: document.getElementById('audit-collection-filter').value,
    action: document.getElementById('audit-action-filter').value,
    dateFrom: document.getElementById('audit-date-from').value,
    dateTo: document.getElementById('audit-date-to').value
  };

  auditLastDoc = null;
  auditFirstDoc = null;
  loadAuditLogs();
}

function renderAuditTable(auditData) {
  const tbody = document.getElementById('audit-tbody');
  const emptyState = document.getElementById('audit-empty-state');
  const tableContainer = document.querySelector('#audit-view .table-container');
  const pagination = document.getElementById('audit-pagination');

  if (!auditData.length) {
    tbody.innerHTML = '';
    tableContainer.style.display = 'none';
    pagination.classList.add('hidden');
    if (emptyState) emptyState.classList.remove('hidden');
    return;
  }

  if (emptyState) emptyState.classList.add('hidden');
  tableContainer.style.display = 'block';

  tbody.innerHTML = auditData.map(log => {
    const timestamp = log.timestamp;
    const dateStr = timestamp ? formatAuditTimestamp(timestamp) : '—';
    
    return `
      <tr>
        <td>${dateStr}</td>
        <td>
          <div style="display: flex; align-items: center; gap: 8px;">
            <div class="user-avatar" style="width: 24px; height: 24px; font-size: 11px;">${log.userEmail?.charAt(0).toUpperCase() || '?'}</div>
            <div>
              <div style="font-weight: 500; font-size: 13px;">${escapeHtml(log.userEmail || log.userId || '—')}</div>
              <div style="font-size: 11px; color: var(--text-muted);">${escapeHtml(log.userRole || '—')}</div>
            </div>
          </div>
        </td>
        <td>
          <span class="action-cell action-${log.action}">${formatAction(log.action)}</span>
        </td>
        <td><code style="font-size: 12px;">${escapeHtml(log.collection || '—')}</code></td>
        <td><code class="doc-id">${escapeHtml(log.documentId || '—')}</code></td>
        <td><code style="font-size: 12px;">${escapeHtml(log.fieldPath || '—')}</code></td>
        <td><span class="audit-value ${log.previousValue === null || log.previousValue === undefined ? 'null' : ''}">${formatAuditValue(log.previousValue)}</span></td>
        <td><span class="audit-value ${log.newValue === null || log.newValue === undefined ? 'null' : (log.action === 'delete' ? 'deleted' : 'added')}">${formatAuditValue(log.newValue)}</span></td>
      </tr>
    `;
  }).join('');
}

function formatAuditTimestamp(timestamp) {
  if (!timestamp) return '—';
  let date;
  if (timestamp instanceof Date) date = timestamp;
  else if (timestamp && typeof timestamp.toDate === 'function') date = timestamp.toDate();
  else if (typeof timestamp === 'string' || typeof timestamp === 'number') date = new Date(timestamp);
  else return '—';
  
  if (isNaN(date.getTime())) return '—';
  return date.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function formatAction(action) {
  const labels = {
    create: 'Crear',
    update: 'Actualizar',
    delete: 'Eliminar',
    bulk_update: 'Edición en masa'
  };
  return labels[action] || action;
}

function formatAuditValue(value) {
  if (value === null || value === undefined) return '(null)';
  if (value === firebase.deleteField?.()) return '<span class="text-danger">(campo eliminado)</span>';
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === 'object') return '{...}';
  const str = String(value);
  return str.length > 100 ? str.substring(0, 97) + '...' : escapeHtml(str);
}

function updateAuditPagination(hasMore, isPrev) {
  const pagination = document.getElementById('audit-pagination');
  const pageInfo = document.getElementById('audit-page-info');
  const btnPrev = document.getElementById('btn-audit-prev');
  const btnNext = document.getElementById('btn-audit-next');

  if (!document.getElementById('audit-tbody').children.length) {
    pagination.classList.add('hidden');
    return;
  }

  pagination.classList.remove('hidden');
  pageInfo.textContent = `Mostrando ${document.getElementById('audit-tbody').children.length} registros`;
  btnPrev.disabled = !auditFirstDoc || isPrev;
  btnNext.disabled = !hasMore;
}

function goToAuditPrevPage() {
  loadAuditLogs('prev');
}

function goToAuditNextPage() {
  loadAuditLogs('next');
}

function renderAuditEmptyState() {
  const tbody = document.getElementById('audit-tbody');
  const emptyState = document.getElementById('audit-empty-state');
  const tableContainer = document.querySelector('#audit-view .table-container');
  const pagination = document.getElementById('audit-pagination');
  
  tbody.innerHTML = '';
  tableContainer.style.display = 'none';
  pagination.classList.add('hidden');
  if (emptyState) emptyState.classList.remove('hidden');
}

// ========================================
// EXPORTAR CSV
// ========================================

async function exportAuditCSV() {
  if (!canAudit()) {
    showToast('Sin permisos de auditoría', 'error');
    return;
  }

  showLoading('Generando CSV...');

  try {
    const db = getFirestore();
    let q = firebase.collection(db, 'audit_logs');

    // Aplicar mismos filtros
    if (auditFilters.collection) {
      q = firebase.query(q, firebase.where('collection', '==', auditFilters.collection));
    }
    if (auditFilters.action) {
      q = firebase.query(q, firebase.where('action', '==', auditFilters.action));
    }
    if (auditFilters.dateFrom) {
      const fromDate = new Date(auditFilters.dateFrom);
      fromDate.setHours(0, 0, 0, 0);
      q = firebase.query(q, firebase.where('timestamp', '>=', firebase.Timestamp.fromDate(fromDate)));
    }
    if (auditFilters.dateTo) {
      const toDate = new Date(auditFilters.dateTo);
      toDate.setHours(23, 59, 59, 999);
      q = firebase.query(q, firebase.where('timestamp', '<=', firebase.Timestamp.fromDate(toDate)));
    }

    q = firebase.query(q, firebase.orderBy('timestamp', 'desc'), firebase.limit(10000));

    const snapshot = await firebase.getDocs(q);
    const logs = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));

    // Generar CSV
    const headers = ['ID', 'Fecha', 'Usuario', 'Email', 'Rol', 'Acción', 'Colección', 'Documento', 'Campo', 'Valor Anterior', 'Valor Nuevo', 'IP', 'User Agent', 'Batch ID'];
    
    const rows = logs.map(log => [
      log.id,
      formatAuditTimestamp(log.timestamp),
      log.userId || '',
      log.userEmail || '',
      log.userRole || '',
      formatAction(log.action),
      log.collection || '',
      log.documentId || '',
      log.fieldPath || '',
      escapeCsv(JSON.stringify(log.previousValue)),
      escapeCsv(JSON.stringify(log.newValue)),
      log.metadata?.ip || '',
      log.metadata?.userAgent || '',
      log.metadata?.batchId || ''
    ]);

    const csvContent = [headers, ...rows]
      .map(row => row.map(cell => `"${cell}"`).join(','))
      .join('\n');

    // Descargar
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `audit_logs_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    showToast(`CSV exportado: ${logs.length} registros`, 'success');
  } catch (error) {
    console.error('[Audit] Error exportando CSV:', error);
    showToast('Error al exportar: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

function escapeCsv(text) {
  return String(text).replace(/"/g, '""');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}