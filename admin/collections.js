/**
 * Explorador de Colecciones y Listado de Documentos
 * Maneja la navegación, paginación y selección de documentos
 */

import { getFirestore, getValidatedCollection, getValidatedDoc, fsHelpers, isCollectionAllowed } from './firebase-config.js';
import { canRead, canWrite, canDelete, getCurrentUser } from './auth.js';
import { showToast, showLoading, hideLoading, showConfirmModal } from './ui.js';

let currentCollection = null;
let currentCollectionData = [];
let currentQuery = null;
let lastDoc = null;
let firstDoc = null;
let pageSize = 25;
let selectedDocIds = new Set();
let fieldFilter = '';
let valueFilter = '';
let sortField = 'createdAt';
let sortDirection = 'desc';
let unsubscribeSnapshot = null;

// Inicializar explorador de colecciones
export async function initCollectionsExplorer() {
  await renderCollectionsTree();
  setupEventListeners();
  loadPageSizePreference();
}

async function renderCollectionsTree() {
  const container = document.getElementById('collections-tree');
  const allowedCollections = window.ALLOWED_COLLECTIONS || [];
  
  container.innerHTML = allowedCollections.map(collectionName => {
    const isActive = collectionName === currentCollection;
    return `
      <div class="collection-item ${isActive ? 'active' : ''}" 
           data-collection="${collectionName}"
           title="${collectionName}">
        <span class="collection-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
          </svg>
        </span>
        <span class="collection-name">${collectionName}</span>
        <span class="collection-count" id="count-${collectionName}">—</span>
      </div>
    `;
  }).join('');

  // Cargar conteos en background
  loadCollectionCounts();

  // Event listeners para items
  container.querySelectorAll('.collection-item').forEach(item => {
    item.addEventListener('click', () => {
      const collectionName = item.dataset.collection;
      selectCollection(collectionName);
    });
  });
}

async function loadCollectionCounts() {
  console.log('[Collections] loadCollectionCounts started');
  const db = getFirestore();
  
  for (const collectionName of window.ALLOWED_COLLECTIONS) {
    try {
      const countQuery = firebase.query(firebase.collection(db, collectionName));
      const snapshot = await firebase.getDocs(countQuery);
      console.log('[Collections] Count for', collectionName, ':', snapshot.size);
      const countEl = document.getElementById(`count-${collectionName}`);
      if (countEl) {
        countEl.textContent = snapshot.size;
      }
    } catch (error) {
      console.warn(`[Collections] Error contando ${collectionName}:`, error);
      const countEl = document.getElementById(`count-${collectionName}`);
      if (countEl) countEl.textContent = '?';
    }
  }
  console.log('[Collections] loadCollectionCounts completed');
}

export function selectCollection(collectionName) {
  console.log('[Collections] selectCollection called:', collectionName);
  
  if (!isCollectionAllowed(collectionName)) {
    showToast('Colección no permitida', 'error');
    return;
  }

  if (!canRead(collectionName)) {
    showToast('Sin permisos para leer esta colección', 'error');
    return;
  }

  currentCollection = collectionName;
  selectedDocIds.clear();
  fieldFilter = '';
  valueFilter = '';
  lastDoc = null;
  firstDoc = null;

  // Actualizar UI
  document.querySelectorAll('.collection-item').forEach(item => {
    item.classList.toggle('active', item.dataset.collection === collectionName);
  });

  // Actualizar breadcrumb
  updateBreadcrumb(collectionName);

  // Habilitar botones
  document.getElementById('btn-add-document').disabled = !canWrite(collectionName);
  document.getElementById('btn-bulk-edit').disabled = !canWrite(collectionName);

  // Cargar filtros de campos
  loadFieldFilters(collectionName);

  // Cargar primera página
  loadDocuments(collectionName);
}

function updateBreadcrumb(collectionName) {
  const breadcrumb = document.getElementById('breadcrumb');
  breadcrumb.innerHTML = `
    <span>Colecciones</span>
    <svg class="separator" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="9 18 15 12 9 6"/>
    </svg>
    <span class="current">${collectionName}</span>
  `;
}

function loadFieldFilters(collectionName) {
  const schema = window.getSchema(collectionName);
  const select = document.getElementById('field-filter');
  
  if (!schema || schema.type !== 'object' || !schema.properties) {
    select.innerHTML = '<option value="">Todos los campos</option>';
    return;
  }

  const fields = Object.keys(schema.properties).filter(key => {
    const prop = schema.properties[key];
    return prop.type !== 'object' && prop.type !== 'array';
  });

  select.innerHTML = '<option value="">Todos los campos</option>' +
    fields.map(field => `<option value="${field}">${field}</option>`).join('');
}

export async function loadDocuments(collectionName, direction = 'next') {
  console.log('[Collections] loadDocuments called:', { collectionName, direction, pageSize, lastDoc: !!lastDoc, firstDoc: !!firstDoc });
  
  if (!currentQuery) {
    currentQuery = buildQuery(collectionName);
    console.log('[Collections] Built new query for:', collectionName);
  }

  showLoading('Cargando documentos...');

  try {
    let query = currentQuery;

    if (direction === 'next' && lastDoc) {
      query = firebase.query(query, firebase.startAfter(lastDoc));
      console.log('[Collections] Using startAfter for next page');
    } else if (direction === 'prev' && firstDoc) {
      query = firebase.query(query, firebase.endBefore(firstDoc));
      query = firebase.query(query, firebase.orderBy(sortField, sortDirection === 'asc' ? 'desc' : 'asc'));
      console.log('[Collections] Using endBefore for prev page');
    }

    query = firebase.query(query, firebase.limit(pageSize + 1));

    const snapshot = await firebase.getDocs(query);
    console.log('[Collections] Snapshot received:', { 
      size: snapshot.size, 
      empty: snapshot.empty,
      docsCount: snapshot.docs.length,
      collectionName 
    });
    
    const docs = snapshot.docs.slice(0, pageSize);
    console.log('[Collections] Docs to render:', docs.length);

    if (docs.length > 0) {
      firstDoc = docs[0];
      lastDoc = docs[docs.length - 1];
      console.log('[Collections] First/Last doc:', { first: firstDoc.id, last: lastDoc.id });
    }

    currentCollectionData = docs.map(doc => ({
      id: doc.id,
      ...doc.data()
    }));
    console.log('[Collections] currentCollectionData:', currentCollectionData.length, 'items');

    renderDocumentsTable();
    updatePagination(docs.length === pageSize + 1, direction === 'prev');
    
    updateCollectionCount(collectionName, snapshot.size);
  } catch (error) {
    console.error('[Collections] Error cargando documentos:', error);
    showToast('Error al cargar documentos: ' + error.message, 'error');
    renderEmptyState();
  } finally {
    hideLoading();
  }
}

// Campo de ordenamiento por colección (fallback si createdAt no existe)
const SORT_FIELDS = {
  usuarios: 'usuario',
  municipios_info: 'numero de municipio',
  municipios_votaciones: 'numero de municipio',
  municipios_contactos: 'numero de municipio',
  products: 'createdAt',
  orders: 'createdAt',
  categories: 'createdAt',
  settings: 'key',
  notifications: 'createdAt',
  audit_logs: 'timestamp'
};

function getSortField(collectionName) {
  return SORT_FIELDS[collectionName] || '__name__';
}

function buildQuery(collectionName) {
  console.log('[Collections] buildQuery:', { collectionName, fieldFilter, valueFilter, sortField, sortDirection });
  const db = getFirestore();
  let q = firebase.collection(db, collectionName);

  // Aplicar filtros
  if (fieldFilter && valueFilter) {
    const filterValue = parseFilterValue(valueFilter);
    console.log('[Collections] Applying filter:', { fieldFilter, value: filterValue });
    q = firebase.query(q, firebase.where(fieldFilter, '==', filterValue));
  }

  // Ordenamiento - usar campo específico de la colección
  const effectiveSortField = sortField === 'createdAt' ? getSortField(collectionName) : sortField;
  console.log('[Collections] Applying orderBy:', { sortField: effectiveSortField, sortDirection });
  q = firebase.query(q, firebase.orderBy(effectiveSortField, sortDirection));

  return q;
}

function parseFilterValue(value) {
  // Intentar parsear como número
  if (!isNaN(value) && value !== '') return Number(value);
  // Boolean
  if (value === 'true') return true;
  if (value === 'false') return false;
  // Null
  if (value === 'null') return null;
  return value;
}

function renderDocumentsTable() {
  const tbody = document.getElementById('documents-tbody');
  const emptyState = document.getElementById('empty-state');
  const tableContainer = document.getElementById('documents-table-container');
  const pagination = document.getElementById('pagination');

  if (!currentCollectionData.length) {
    tbody.innerHTML = '';
    tableContainer.style.display = 'none';
    pagination.classList.add('hidden');
    emptyState.classList.remove('hidden');
    updateSelectAllCheckbox();
    return;
  }

  emptyState.classList.add('hidden');
  tableContainer.style.display = 'block';

  const schema = window.getSchema(currentCollection);
  const displayFields = getDisplayFields(schema);

  // Headers dinámicos
  const headersContainer = document.getElementById('dynamic-headers');
  headersContainer.innerHTML = displayFields.map(field => 
    `<th>${getFieldLabel(currentCollection, field)}</th>`
  ).join('');

  // Filas
  tbody.innerHTML = currentCollectionData.map(doc => {
    const isSelected = selectedDocIds.has(doc.id);
    return `
      <tr data-doc-id="${doc.id}" class="${isSelected ? 'selected' : ''}">
        <td><input type="checkbox" class="checkbox doc-checkbox" value="${doc.id}" ${isSelected ? 'checked' : ''}></td>
        <td><code class="doc-id">${doc.id}</code></td>
        ${displayFields.map(field => renderFieldValue(doc, field)).join('')}
        <td>
          <div class="actions-cell">
            <button class="action-btn edit" data-action="edit" data-doc-id="${doc.id}" title="Editar" ${!canWrite(currentCollection) ? 'disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
                <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
              </svg>
            </button>
            <button class="action-btn view" data-action="view" data-doc-id="${doc.id}" title="Ver detalles">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                <circle cx="12" cy="12" r="3"/>
              </svg>
            </button>
            <button class="action-btn delete" data-action="delete" data-doc-id="${doc.id}" title="Eliminar" ${!canDelete(currentCollection) ? 'disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <polyline points="3 6 5 6 21 6"/>
                <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
              </svg>
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Event listeners para checkboxes y botones
  setupDocumentRowListeners();
  updateSelectAllCheckbox();
}

function getDisplayFields(schema) {
  if (!schema || schema.type !== 'object' || !schema.properties) return [];
  
  // Mostrar primeros 4 campos no-sistema que no sean object/array
  const systemFields = ['createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'id'];
  return Object.keys(schema.properties)
    .filter(key => !systemFields.includes(key))
    .filter(key => {
      const prop = schema.properties[key];
      return prop.type !== 'object' && prop.type !== 'array';
    })
    .slice(0, 4);
}

function getFieldLabel(collectionName, fieldPath) {
  const meta = window.getFieldMeta?.(collectionName, fieldPath);
  return meta?.label || fieldPath;
}

function renderFieldValue(doc, fieldPath) {
  const value = fsHelpers.getNestedValue(doc, fieldPath);
  const type = getValueType(value);
  const displayValue = formatValueForDisplay(value, type);
  const cssClass = type || 'text';

  return `<td><span class="field-value ${cssClass}" title="${escapeHtml(String(displayValue))}">${escapeHtml(String(displayValue))}</span></td>`;
}

function getValueType(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'timestamp';
  if (value && typeof value.toDate === 'function') return 'timestamp'; // Firestore Timestamp
  if (typeof value === 'object') return 'object';
  return typeof value;
}

function formatValueForDisplay(value, type) {
  if (value === null) return '(null)';
  if (value === undefined) return '(undefined)';
  
  switch (type) {
    case 'timestamp':
      if (value instanceof Date) return value.toLocaleString('es-MX');
      if (value && typeof value.toDate === 'function') return value.toDate().toLocaleString('es-MX');
      if (typeof value === 'string' || typeof value === 'number') {
        return new Date(value).toLocaleString('es-MX');
      }
      return String(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      return value.toLocaleString('es-MX');
    case 'array':
      return `[${value.length} items]`;
    case 'object':
      return '{...}';
    default:
      const str = String(value);
      return str.length > 50 ? str.substring(0, 47) + '...' : str;
  }
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function setupDocumentRowListeners() {
  const tbody = document.getElementById('documents-tbody');

  // Checkboxes individuales
  tbody.querySelectorAll('.doc-checkbox').forEach(checkbox => {
    checkbox.addEventListener('change', (e) => {
      const docId = e.target.value;
      const row = e.target.closest('tr');
      
      if (e.target.checked) {
        selectedDocIds.add(docId);
        row.classList.add('selected');
      } else {
        selectedDocIds.delete(docId);
        row.classList.remove('selected');
      }
      updateSelectAllCheckbox();
      updateBulkEditButton();
    });
  });

  // Botones de acción
  tbody.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const action = btn.dataset.action;
      const docId = btn.dataset.docId;
      
      switch (action) {
        case 'edit':
          openDocumentEditor(docId);
          break;
        case 'view':
          openDocumentViewer(docId);
          break;
        case 'delete':
          confirmDeleteDocument(docId);
          break;
      }
    });
  });

  // Click en fila para seleccionar (excepto en botones)
  tbody.querySelectorAll('tr').forEach(row => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('button') || e.target.type === 'checkbox') return;
      
      const checkbox = row.querySelector('.doc-checkbox');
      if (checkbox) {
        checkbox.checked = !checkbox.checked;
        checkbox.dispatchEvent(new Event('change'));
      }
    });
  });
}

function updateSelectAllCheckbox() {
  const selectAll = document.getElementById('select-all-docs');
  const checkboxes = document.querySelectorAll('.doc-checkbox');
  
  if (checkboxes.length === 0) {
    selectAll.checked = false;
    selectAll.indeterminate = false;
    return;
  }

  const checkedCount = Array.from(checkboxes).filter(cb => cb.checked).length;
  selectAll.checked = checkedCount === checkboxes.length;
  selectAll.indeterminate = checkedCount > 0 && checkedCount < checkboxes.length;
}

function updateBulkEditButton() {
  const btn = document.getElementById('btn-bulk-edit');
  btn.disabled = selectedDocIds.size === 0 || !canWrite(currentCollection);
}

export function toggleSelectAll() {
  const selectAll = document.getElementById('select-all-docs');
  const checkboxes = document.querySelectorAll('.doc-checkbox');
  
  checkboxes.forEach(cb => {
    cb.checked = selectAll.checked;
    const docId = cb.value;
    if (selectAll.checked) {
      selectedDocIds.add(docId);
      cb.closest('tr').classList.add('selected');
    } else {
      selectedDocIds.delete(docId);
      cb.closest('tr').classList.remove('selected');
    }
  });
  updateBulkEditButton();
}

function updatePagination(hasMore, isPrev) {
  const pagination = document.getElementById('pagination');
  const pageInfo = document.getElementById('page-info');
  const btnPrev = document.getElementById('btn-prev-page');
  const btnNext = document.getElementById('btn-next-page');

  if (currentCollectionData.length === 0) {
    pagination.classList.add('hidden');
    return;
  }

  pagination.classList.remove('hidden');
  
  const start = isPrev ? '?' : ((lastDoc ? '...' : '1') + ' - ' + currentCollectionData.length);
  pageInfo.textContent = `Mostrando ${currentCollectionData.length} documentos`;
  
  btnPrev.disabled = !firstDoc || isPrev;
  btnNext.disabled = !hasMore;
}

export function goToPrevPage() {
  loadDocuments(currentCollection, 'prev');
}

export function goToNextPage() {
  loadDocuments(currentCollection, 'next');
}

function updateCollectionCount(collectionName, count) {
  const countEl = document.getElementById(`count-${collectionName}`);
  if (countEl) countEl.textContent = count;
}

function renderEmptyState() {
  const tbody = document.getElementById('documents-tbody');
  const emptyState = document.getElementById('empty-state');
  const tableContainer = document.getElementById('documents-table-container');
  const pagination = document.getElementById('pagination');
  
  tbody.innerHTML = '';
  tableContainer.style.display = 'none';
  pagination.classList.add('hidden');
  emptyState.classList.remove('hidden');
}

// ========================================
// EDITOR DE DOCUMENTOS
// ========================================

export async function openDocumentEditor(docId) {
  if (!canWrite(currentCollection)) {
    showToast('Sin permisos de escritura', 'error');
    return;
  }

  showLoading('Cargando documento...');

  try {
    const docRef = getValidatedDoc(currentCollection, docId);
    const docSnap = await firebase.getDoc(docRef);

    if (!docSnap.exists()) {
      showToast('Documento no encontrado', 'error');
      return;
    }

    const docData = { id: docSnap.id, ...docSnap.data() };
    showDocumentEditor(docData);
  } catch (error) {
    console.error('[Collections] Error abriendo editor:', error);
    showToast('Error al cargar documento: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

export async function openDocumentViewer(docId) {
  showLoading('Cargando documento...');

  try {
    const docRef = getValidatedDoc(currentCollection, docId);
    const docSnap = await firebase.getDoc(docRef);

    if (!docSnap.exists()) {
      showToast('Documento no encontrado', 'error');
      return;
    }

    const docData = { id: docSnap.id, ...docSnap.data() };
    showDocumentViewer(docData);
  } catch (error) {
    console.error('[Collections] Error abriendo viewer:', error);
    showToast('Error al cargar documento: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

function showDocumentEditor(docData) {
  // Ocultar vista de colección, mostrar editor
  document.getElementById('collection-view').classList.add('hidden');
  document.getElementById('editor-view').classList.remove('hidden');
  document.getElementById('audit-view').classList.add('hidden');

  // Actualizar breadcrumb del editor
  const breadcrumb = document.getElementById('editor-breadcrumb');
  breadcrumb.innerHTML = `
    <a href="#" data-action="back-collection">Colecciones</a>
    <svg class="separator" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="9 18 15 12 9 6"/>
    </svg>
    <a href="#" data-action="back-collection">${currentCollection}</a>
    <svg class="separator" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
      <polyline points="9 18 15 12 9 6"/>
    </svg>
    <span class="current">Editar: ${docData.id}</span>
  `;

  // Renderizar formulario
  renderEditorForm(docData);

  // Habilitar botón guardar
  document.getElementById('btn-save-document').disabled = false;
  document.getElementById('btn-save-document').onclick = () => saveDocument(docData.id);
}

function showDocumentViewer(docData) {
  // Similar al editor pero solo lectura
  showDocumentEditor(docData);
  
  // Deshabilitar inputs
  const form = document.getElementById('editor-form');
  form.querySelectorAll('input, select, textarea').forEach(el => {
    el.disabled = true;
  });
  document.getElementById('btn-save-document').classList.add('hidden');
}

function renderEditorForm(docData) {
  const schema = window.getSchema(currentCollection);
  const container = document.getElementById('editor-form');
  
  if (!schema || schema.type !== 'object' || !schema.properties) {
    container.innerHTML = '<p class="empty-state">No hay esquema definido para esta colección</p>';
    return;
  }

  let html = '';
  
  // Agrupar campos: principales primero, sistema al final
  const systemFields = ['createdAt', 'updatedAt', 'createdBy', 'updatedBy', 'id'];
  const mainFields = Object.keys(schema.properties).filter(key => !systemFields.includes(key));
  const sysFields = Object.keys(schema.properties).filter(key => systemFields.includes(key));

  // Campos principales
  if (mainFields.length > 0) {
    html += '<div class="form-section"><h4 class="form-section-title">Datos principales</h4>';
    mainFields.forEach(fieldName => {
      const propSchema = schema.properties[fieldName];
      const value = docData[fieldName];
      const isReadonly = window.isReadonlyField?.(currentCollection, fieldName) || false;
      const canEdit = canEditField(currentCollection, fieldName) && !isReadonly;
      
      html += renderFieldEditor(fieldName, propSchema, value, isReadonly || !canEdit, 0);
    });
    html += '</div>';
  }

  // Campos de sistema
  if (sysFields.length > 0) {
    html += '<div class="form-section"><h4 class="form-section-title">Información del sistema (solo lectura)</h4>';
    sysFields.forEach(fieldName => {
      const propSchema = schema.properties[fieldName];
      const value = docData[fieldName];
      html += renderFieldEditor(fieldName, propSchema, value, true, 0);
    });
    html += '</div>';
  }

  container.innerHTML = html;
  
  // Setup event listeners para campos dinámicos (arrays, objetos)
  setupEditorFieldListeners(docData);
}

function renderFieldEditor(fieldName, propSchema, value, readonly, depth) {
  const meta = window.getFieldMeta?.(currentCollection, fieldName) || {};
  const label = meta.label || fieldName;
  const help = meta.help || '';
  const isRequired = propSchema.required === true;
  const isReadonly = propSchema.readonly === true || readonly;
  const uiType = window.getFieldUIType?.(currentCollection, fieldName) || 'text';
  const options = window.getFieldOptions?.(currentCollection, fieldName);

  const indent = depth > 0 ? 'style="margin-left: 20px;"' : '';
  const readonlyBadge = isReadonly ? '<span class="readonly-badge">Solo lectura</span>' : '';
  const requiredMark = isRequired && !isReadonly ? '<span class="required">*</span>' : '';

  let inputHtml = '';
  const fieldId = `field-${fieldName.replace(/\./g, '-')}`;
  const disabledAttr = isReadonly ? 'disabled' : '';
  const readonlyAttr = isReadonly ? 'readonly' : '';

  switch (propSchema.type) {
    case 'string':
      if (uiType === 'textarea' || propSchema.maxLength > 200) {
        inputHtml = `<textarea id="${fieldId}" class="form-textarea" data-field="${fieldName}" ${disabledAttr} ${readonlyAttr} rows="4">${escapeHtml(value || '')}</textarea>`;
      } else if (options && options.length > 0) {
        inputHtml = `
          <select id="${fieldId}" class="form-select" data-field="${fieldName}" ${disabledAttr}>
            <option value="">Seleccionar...</option>
            ${options.map(opt => `<option value="${opt}" ${value === opt ? 'selected' : ''}>${opt}</option>`).join('')}
          </select>
        `;
      } else if (uiType === 'email') {
        inputHtml = `<input type="email" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${escapeHtml(value || '')}" ${disabledAttr} ${readonlyAttr} placeholder="email@ejemplo.com">`;
      } else if (uiType === 'url') {
        inputHtml = `<input type="url" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${escapeHtml(value || '')}" ${disabledAttr} ${readonlyAttr} placeholder="https://ejemplo.com">`;
      } else {
        inputHtml = `<input type="text" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${escapeHtml(value || '')}" ${disabledAttr} ${readonlyAttr} ${propSchema.maxLength ? `maxlength="${propSchema.maxLength}"` : ''}>`;
      }
      break;

    case 'number':
      inputHtml = `<input type="number" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${value !== undefined && value !== null ? value : ''}" ${disabledAttr} ${readonlyAttr} ${propSchema.integer ? 'step="1"' : 'step="any"'} ${propSchema.min !== undefined ? `min="${propSchema.min}"` : ''} ${propSchema.max !== undefined ? `max="${propSchema.max}"` : ''}>`;
      break;

    case 'boolean':
      inputHtml = `
        <div class="checkbox-wrapper">
          <input type="checkbox" id="${fieldId}" class="checkbox" data-field="${fieldName}" ${value ? 'checked' : ''} ${disabledAttr}>
          <label for="${fieldId}" style="cursor: pointer; font-weight: normal; margin: 0;">${isReadonly ? '' : 'Sí / No'}</label>
        </div>
      `;
      break;

    case 'timestamp':
      const dateValue = value ? formatForDateTimeLocal(value) : '';
      inputHtml = `<input type="datetime-local" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${dateValue}" ${disabledAttr} ${readonlyAttr}>`;
      break;

    case 'array':
      if (propSchema.items && propSchema.items.type === 'object') {
        inputHtml = renderArrayEditor(fieldName, propSchema, value || [], isReadonly, depth);
      } else {
        inputHtml = renderSimpleArrayEditor(fieldName, propSchema, value || [], isReadonly);
      }
      break;

    case 'object':
      inputHtml = renderObjectEditor(fieldName, propSchema, value || {}, isReadonly, depth);
      break;

    case 'reference':
      inputHtml = `<input type="text" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${escapeHtml(value || '')}" ${disabledAttr} ${readonlyAttr} placeholder="collection/documentId">`;
      break;

    default:
      inputHtml = `<input type="text" id="${fieldId}" class="form-input" data-field="${fieldName}" value="${escapeHtml(String(value || ''))}" ${disabledAttr} ${readonlyAttr}>`;
  }

  return `
    <div class="form-group" ${indent}>
      <label>${label} ${requiredMark} ${readonlyBadge}</label>
      ${inputHtml}
      ${help ? `<p class="form-hint">${help}</p>` : ''}
      <div class="form-error hidden" id="error-${fieldId}"></div>
    </div>
  `;
}

function formatForDateTimeLocal(value) {
  if (!value) return '';
  let date;
  if (value instanceof Date) date = value;
  else if (value && typeof value.toDate === 'function') date = value.toDate();
  else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
  else return '';
  
  if (isNaN(date.getTime())) return '';
  // Formato YYYY-MM-DDTHH:mm
  return date.toISOString().slice(0, 16);
}

function renderArrayEditor(fieldName, propSchema, value, readonly, depth) {
  const itemsSchema = propSchema.items;
  const itemFields = itemsSchema.properties ? Object.keys(itemsSchema.properties) : [];
  const fieldId = `array-${fieldName.replace(/\./g, '-')}`;

  if (!value.length) {
    return `
      <div class="array-editor" id="${fieldId}" data-field="${fieldName}">
        <div class="array-editor-header">
          <span>${fieldName} (0 items)</span>
          ${!readonly ? `<button type="button" class="btn btn-sm btn-secondary add-array-item" data-field="${fieldName}">+ Añadir</button>` : ''}
        </div>
        <div class="array-items"></div>
      </div>
    `;
  }

  const itemsHtml = value.map((item, index) => `
    <div class="array-item" data-index="${index}">
      <span class="array-item-drag">⋮⋮</span>
      ${itemFields.map(itemField => {
        const itemProp = itemsSchema.properties[itemField];
        const itemValue = item[itemField];
        const itemFieldId = `${fieldName}.${index}.${itemField}`;
        const itemMeta = window.getFieldMeta?.(currentCollection, itemFieldId) || {};
        const itemLabel = itemMeta.label || itemField;
        const itemReadonly = readonly || (itemProp?.readonly === true);
        const itemUiType = window.getFieldUIType?.(currentCollection, itemFieldId) || 'text';
        
        let itemInput = '';
        if (itemProp.type === 'string') {
          itemInput = `<input type="text" class="form-input form-input-sm array-item-input" data-field="${itemFieldId}" value="${escapeHtml(itemValue || '')}" ${itemReadonly ? 'readonly' : ''}>`;
        } else if (itemProp.type === 'number') {
          itemInput = `<input type="number" class="form-input form-input-sm array-item-input" data-field="${itemFieldId}" value="${itemValue !== undefined ? itemValue : ''}" ${itemReadonly ? 'readonly' : ''}>`;
        } else if (itemProp.type === 'boolean') {
          itemInput = `<input type="checkbox" class="checkbox" data-field="${itemFieldId}" ${itemValue ? 'checked' : ''} ${itemReadonly ? 'disabled' : ''}>`;
        }
        
        return `
          <div class="form-group" style="flex: 1; margin: 0;">
            <label style="font-size: 11px;">${itemLabel}</label>
            ${itemInput}
          </div>
        `;
      }).join('')}
      ${!readonly ? `<button type="button" class="array-item-delete" data-field="${fieldName}" data-index="${index}" title="Eliminar">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <line x1="18" y1="6" x2="6" y2="18"/>
          <line x1="6" y1="6" x2="18" y2="18"/>
        </svg>
      </button>` : ''}
    </div>
  `).join('');

  return `
    <div class="array-editor" id="${fieldId}" data-field="${fieldName}">
      <div class="array-editor-header">
        <span>${fieldName} (${value.length} items)</span>
        ${!readonly ? `<button type="button" class="btn btn-sm btn-secondary add-array-item" data-field="${fieldName}">+ Añadir</button>` : ''}
      </div>
      <div class="array-items">${itemsHtml}</div>
    </div>
  `;
}

function renderSimpleArrayEditor(fieldName, propSchema, value, readonly) {
  const fieldId = `array-${fieldName.replace(/\./g, '-')}`;
  const itemType = propSchema.items?.type || 'string';

  return `
    <div class="array-editor" id="${fieldId}" data-field="${fieldName}">
      <div class="array-editor-header">
        <span>${fieldName} (${value.length} items)</span>
        ${!readonly ? `<button type="button" class="btn btn-sm btn-secondary add-array-item" data-field="${fieldName}">+ Añadir</button>` : ''}
      </div>
      <div class="array-items">
        ${value.map((item, index) => `
          <div class="array-item" data-index="${index}">
            <input type="${itemType === 'number' ? 'number' : 'text'}" 
                   class="form-input array-item-input" 
                   data-field="${fieldName}.${index}" 
                   value="${escapeHtml(String(item))}" 
                   ${readonly ? 'readonly' : ''}>
            ${!readonly ? `<button type="button" class="array-item-delete" data-field="${fieldName}" data-index="${index}" title="Eliminar">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <line x1="18" y1="6" x2="6" y2="18"/>
                <line x1="6" y1="6" x2="18" y2="18"/>
              </svg>
            </button>` : ''}
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function renderObjectEditor(fieldName, propSchema, value, readonly, depth) {
  const nestedFields = propSchema.properties ? Object.keys(propSchema.properties) : [];
  const fieldId = `object-${fieldName.replace(/\./g, '-')}`;

  if (!nestedFields.length) {
    return `<div class="form-group"><label>${fieldName}</label><pre class="form-input" style="background: var(--bg-tertiary);">${escapeHtml(JSON.stringify(value, null, 2))}</pre></div>`;
  }

  const fieldsHtml = nestedFields.map(nestedField => {
    const nestedProp = propSchema.properties[nestedField];
    const nestedValue = value[nestedField];
    const nestedPath = fieldName ? `${fieldName}.${nestedField}` : nestedField;
    const isNestedReadonly = readonly || (nestedProp.readonly === true);
    
    return renderFieldEditor(nestedPath, nestedProp, nestedValue, isNestedReadonly, depth + 1);
  }).join('');

  return `
    <div class="nested-object" id="${fieldId}" data-field="${fieldName}">
      <div class="nested-object-header">
        <span class="nested-object-title">${fieldName}</span>
      </div>
      ${fieldsHtml}
    </div>
  `;
}

function setupEditorFieldListeners(docData) {
  const form = document.getElementById('editor-form');
  
  // Inputs normales
  form.querySelectorAll('input[data-field], select[data-field], textarea[data-field]').forEach(input => {
    input.addEventListener('input', debounce(() => validateField(input), 300));
    input.addEventListener('change', () => validateField(input));
  });

  // Checkboxes booleanos
  form.querySelectorAll('input[type="checkbox"][data-field]').forEach(checkbox => {
    checkbox.addEventListener('change', () => validateField(checkbox));
  });

  // Botones de array
  form.querySelectorAll('.add-array-item').forEach(btn => {
    btn.addEventListener('click', () => addArrayItem(btn.dataset.field));
  });

  form.querySelectorAll('.array-item-delete').forEach(btn => {
    btn.addEventListener('click', () => removeArrayItem(btn.dataset.field, parseInt(btn.dataset.index)));
  });
}

function validateField(input) {
  const fieldPath = input.dataset.field;
  const value = getInputValue(input);
  const schema = window.getSchema(currentCollection);
  
  if (!schema || schema.type !== 'object' || !schema.properties) return true;

  // Encontrar esquema del campo (soporta nested paths)
  const parts = fieldPath.split('.');
  let current = schema.properties;
  let propSchema = null;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) return true;
    propSchema = current[part];
    
    if (i < parts.length - 1) {
      if (propSchema.type === 'object' && propSchema.properties) {
        current = propSchema.properties;
      } else if (propSchema.type === 'array' && propSchema.items && propSchema.items.properties) {
        current = propSchema.items.properties;
      } else {
        return true;
      }
    }
  }

  if (!propSchema) return true;

  const result = window.validateValue?.(value, propSchema);
  const errorEl = document.getElementById(`error-field-${fieldPath.replace(/\./g, '-')}`);
  
  if (result && !result.valid) {
    input.classList.add('error');
    if (errorEl) {
      errorEl.textContent = result.error;
      errorEl.classList.remove('hidden');
    }
    return false;
  } else {
    input.classList.remove('error');
    if (errorEl) {
      errorEl.classList.add('hidden');
    }
    return true;
  }
}

function getInputValue(input) {
  const fieldPath = input.dataset.field;
  
  if (input.type === 'checkbox') {
    return input.checked;
  }
  
  if (input.type === 'number') {
    const val = input.value;
    return val === '' ? undefined : Number(val);
  }
  
  if (input.type === 'datetime-local') {
    const val = input.value;
    return val ? new Date(val).toISOString() : undefined;
  }
  
  const val = input.value;
  return val === '' ? undefined : val;
}

function addArrayItem(fieldPath) {
  const schema = window.getSchema(currentCollection);
  if (!schema) return;

  // Encontrar el esquema del array
  const parts = fieldPath.split('.');
  let current = schema.properties;
  let arraySchema = null;

  for (const part of parts) {
    if (!current[part]) return;
    arraySchema = current[part];
    if (arraySchema.type === 'object' && arraySchema.properties) {
      current = arraySchema.properties;
    } else if (arraySchema.type === 'array' && arraySchema.items && arraySchema.items.properties) {
      current = arraySchema.items.properties;
    }
  }

  if (!arraySchema || arraySchema.type !== 'array') return;

  // Crear item vacío basado en el esquema
  const newItem = {};
  if (arraySchema.items && arraySchema.items.type === 'object' && arraySchema.items.properties) {
    for (const [key, prop] of Object.entries(arraySchema.items.properties)) {
      if (prop.default !== undefined) newItem[key] = prop.default;
      else if (prop.type === 'string') newItem[key] = '';
      else if (prop.type === 'number') newItem[key] = 0;
      else if (prop.type === 'boolean') newItem[key] = false;
    }
  } else {
    // Array simple
    const itemType = arraySchema.items?.type || 'string';
    if (itemType === 'number') newItem = 0;
    else if (itemType === 'boolean') newItem = false;
    else newItem = '';
  }

  // Actualizar el formulario
  const container = document.querySelector(`.array-editor[data-field="${fieldPath}"] .array-items`);
  if (!container) return;

  const index = container.children.length;
  const itemHtml = createArrayItemHtml(fieldPath, index, newItem, arraySchema);
  container.insertAdjacentHTML('beforeend', itemHtml);

  // Actualizar contador
  updateArrayCount(fieldPath);

  // Re-bind listeners
  setupEditorFieldListeners({});
}

function createArrayItemHtml(fieldPath, index, item, arraySchema) {
  if (arraySchema.items?.type === 'object' && arraySchema.items.properties) {
    const itemFields = Object.keys(arraySchema.items.properties);
    return `
      <div class="array-item" data-index="${index}">
        <span class="array-item-drag">⋮⋮</span>
        ${itemFields.map(itemField => {
          const itemProp = arraySchema.items.properties[itemField];
          const itemValue = item[itemField];
          const itemFieldId = `${fieldPath}.${index}.${itemField}`;
          const itemMeta = window.getFieldMeta?.(currentCollection, itemFieldId) || {};
          const itemLabel = itemMeta.label || itemField;
          
          let itemInput = '';
          if (itemProp.type === 'string') {
            itemInput = `<input type="text" class="form-input form-input-sm array-item-input" data-field="${itemFieldId}" value="${escapeHtml(itemValue || '')}">`;
          } else if (itemProp.type === 'number') {
            itemInput = `<input type="number" class="form-input form-input-sm array-item-input" data-field="${itemFieldId}" value="${itemValue !== undefined ? itemValue : ''}">`;
          } else if (itemProp.type === 'boolean') {
            itemInput = `<input type="checkbox" class="checkbox" data-field="${itemFieldId}" ${itemValue ? 'checked' : ''}>`;
          }
          
          return `
            <div class="form-group" style="flex: 1; margin: 0;">
              <label style="font-size: 11px;">${itemLabel}</label>
              ${itemInput}
            </div>
          `;
        }).join('')}
        <button type="button" class="array-item-delete" data-field="${fieldPath}" data-index="${index}" title="Eliminar">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    `;
  } else {
    // Array simple
    const itemType = arraySchema.items?.type || 'string';
    return `
      <div class="array-item" data-index="${index}">
        <input type="${itemType === 'number' ? 'number' : 'text'}" 
               class="form-input array-item-input" 
               data-field="${fieldPath}.${index}" 
               value="${escapeHtml(String(item))}">
        <button type="button" class="array-item-delete" data-field="${fieldPath}" data-index="${index}" title="Eliminar">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"/>
            <line x1="6" y1="6" x2="18" y2="18"/>
          </svg>
        </button>
      </div>
    `;
  }
}

function removeArrayItem(fieldPath, index) {
  const container = document.querySelector(`.array-editor[data-field="${fieldPath}"] .array-items`);
  if (!container) return;
  
  const item = container.querySelector(`.array-item[data-index="${index}"]`);
  if (item) item.remove();
  
  // Re-indexar items restantes
  container.querySelectorAll('.array-item').forEach((item, newIndex) => {
    item.dataset.index = newIndex;
    item.querySelectorAll('[data-field]').forEach(input => {
      const oldField = input.dataset.field;
      const parts = oldField.split('.');
      parts[parts.length - 2] = newIndex;
      input.dataset.field = parts.join('.');
    });
    const deleteBtn = item.querySelector('.array-item-delete');
    if (deleteBtn) deleteBtn.dataset.index = newIndex;
  });
  
  updateArrayCount(fieldPath);
}

function updateArrayCount(fieldPath) {
  const container = document.querySelector(`.array-editor[data-field="${fieldPath}"]`);
  if (!container) return;
  
  const count = container.querySelectorAll('.array-item').length;
  const header = container.querySelector('.array-editor-header span');
  if (header) {
    const baseName = fieldPath.split('.').pop();
    header.textContent = `${baseName} (${count} items)`;
  }
}

async function saveDocument(docId) {
  const form = document.getElementById('editor-form');
  const docData = collectFormData(form);
  
  // Validar todo el documento
  const validation = window.validateDocument?.(currentCollection, docData);
  if (validation && !validation.valid) {
    showToast('Hay errores de validación', 'error');
    // Marcar campos con errores
    Object.keys(validation.errors).forEach(fieldPath => {
      const input = form.querySelector(`[data-field="${fieldPath}"]`);
      if (input) {
        input.classList.add('error');
        const errorEl = document.getElementById(`error-field-${fieldPath.replace(/\./g, '-')}`);
        if (errorEl) {
          errorEl.textContent = validation.errors[fieldPath];
          errorEl.classList.remove('hidden');
        }
      }
    });
    return;
  }

  // Verificar campos críticos que requieren aprobación
  const criticalFields = findCriticalFieldChanges(docId, docData);
  if (criticalFields.length > 0 && !canApprove(currentCollection)) {
    showConfirmModal(
      'Campos críticos modificados',
      `Los siguientes campos requieren aprobación: ${criticalFields.join(', ')}. ¿Desea enviar para revisión?`,
      () => submitForApproval(docId, docData, criticalFields),
      () => {}
    );
    return;
  }

  showLoading('Guardando documento...');

  try {
    const db = getFirestore();
    const docRef = getValidatedDoc(currentCollection, docId);
    
    const updateData = {
      ...docData,
      updatedAt: firebase.Timestamp.now(),
      updatedBy: getCurrentUser()?.uid || 'unknown'
    };
    delete updateData.id;

    await firebase.updateDoc(docRef, updateData);
    
    showToast('Documento guardado correctamente', 'success');
    goBackToCollection();
  } catch (error) {
    console.error('[Collections] Error guardando:', error);
    showToast('Error al guardar: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

function collectFormData(form) {
  const data = {};
  
  form.querySelectorAll('[data-field]').forEach(input => {
    const fieldPath = input.dataset.field;
    const value = getInputValue(input);
    
    if (value !== undefined) {
      fsHelpers.setNestedValue(data, fieldPath, value);
    }
  });

  return data;
}

function findCriticalFieldChanges(docId, newData) {
  // En una implementación real, comparar con datos originales
  // Por ahora retornamos array vacío
  return [];
}

async function submitForApproval(docId, docData, criticalFields) {
  showToast('Solicitud de aprobación enviada', 'info');
  // TODO: Implementar flujo de aprobación
}

export function goBackToCollection() {
  document.getElementById('collection-view').classList.remove('hidden');
  document.getElementById('editor-view').classList.add('hidden');
  document.getElementById('audit-view').classList.add('hidden');
  
  // Recargar documentos para ver cambios
  loadDocuments(currentCollection);
}

async function confirmDeleteDocument(docId) {
  const confirmed = await showConfirmModal(
    'Eliminar documento',
    `¿Está seguro de eliminar el documento "${docId}"? Esta acción no se puede deshacer.`,
    async () => {
      await deleteDocument(docId);
    }
  );
}

async function deleteDocument(docId) {
  showLoading('Eliminando documento...');

  try {
    const docRef = getValidatedDoc(currentCollection, docId);
    await firebase.deleteDoc(docRef);
    
    showToast('Documento eliminado', 'success');
    loadDocuments(currentCollection);
  } catch (error) {
    console.error('[Collections] Error eliminando:', error);
    showToast('Error al eliminar: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

// ========================================
// NUEVO DOCUMENTO
// ========================================

export async function createNewDocument() {
  if (!canWrite(currentCollection)) {
    showToast('Sin permisos de escritura', 'error');
    return;
  }

  const schema = window.getSchema(currentCollection);
  if (!schema) {
    showToast('No hay esquema definido', 'error');
    return;
  }

  // Crear documento con valores por defecto
  const newDoc = createDefaultDocument(schema);
  const docId = fsHelpers.generateDocId();
  
  // Mostrar editor para nuevo documento
  showDocumentEditor({ id: docId, ...newDoc });
  
  // Cambiar comportamiento del botón guardar
  document.getElementById('btn-save-document').onclick = () => saveNewDocument(docId);
  document.getElementById('btn-save-document').disabled = false;
}

function createDefaultDocument(schema) {
  const doc = {};
  
  if (schema.type === 'object' && schema.properties) {
    for (const [key, prop] of Object.entries(schema.properties)) {
      if (prop.default !== undefined) {
        doc[key] = prop.default;
      } else if (prop.type === 'object' && prop.properties) {
        doc[key] = createDefaultDocument(prop);
      } else if (prop.type === 'array') {
        doc[key] = [];
      }
    }
  }
  
  // Campos de sistema
  const now = firebase.Timestamp.now();
  const user = getCurrentUser();
  doc.createdAt = now;
  doc.updatedAt = now;
  doc.createdBy = user?.uid || 'unknown';
  doc.updatedBy = user?.uid || 'unknown';
  
  return doc;
}

async function saveNewDocument(docId) {
  const form = document.getElementById('editor-form');
  const docData = collectFormData(form);
  
  const validation = window.validateDocument?.(currentCollection, docData);
  if (validation && !validation.valid) {
    showToast('Hay errores de validación', 'error');
    Object.keys(validation.errors).forEach(fieldPath => {
      const input = form.querySelector(`[data-field="${fieldPath}"]`);
      if (input) {
        input.classList.add('error');
        const errorEl = document.getElementById(`error-field-${fieldPath.replace(/\./g, '-')}`);
        if (errorEl) {
          errorEl.textContent = validation.errors[fieldPath];
          errorEl.classList.remove('hidden');
        }
      }
    });
    return;
  }

  showLoading('Creando documento...');

  try {
    const db = getFirestore();
    const docRef = getValidatedDoc(currentCollection, docId);
    
    const createData = {
      ...docData,
      id: docId,
      createdAt: firebase.Timestamp.now(),
      updatedAt: firebase.Timestamp.now(),
      createdBy: getCurrentUser()?.uid || 'unknown',
      updatedBy: getCurrentUser()?.uid || 'unknown'
    };

    await firebase.setDoc(docRef, createData);
    
    showToast('Documento creado correctamente', 'success');
    goBackToCollection();
  } catch (error) {
    console.error('[Collections] Error creando:', error);
    showToast('Error al crear: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

// ========================================
// FILTROS Y BÚSQUEDA
// ========================================

export function applyFilters() {
  fieldFilter = document.getElementById('field-filter').value;
  valueFilter = document.getElementById('value-filter').value;
  lastDoc = null;
  firstDoc = null;
  loadDocuments(currentCollection);
}

export function clearFilters() {
  document.getElementById('field-filter').value = '';
  document.getElementById('value-filter').value = '';
  fieldFilter = '';
  valueFilter = '';
  lastDoc = null;
  firstDoc = null;
  loadDocuments(currentCollection);
}

export function setPageSize(size) {
  pageSize = parseInt(size) || 25;
  localStorage.setItem('admin_pageSize', pageSize);
  lastDoc = null;
  firstDoc = null;
  loadDocuments(currentCollection);
}

function loadPageSizePreference() {
  const saved = localStorage.getItem('admin_pageSize');
  if (saved) {
    pageSize = parseInt(saved);
    document.getElementById('page-size').value = pageSize;
  }
}

function setupEventListeners() {
  // Paginación
  document.getElementById('btn-prev-page').addEventListener('click', goToPrevPage);
  document.getElementById('btn-next-page').addEventListener('click', goToNextPage);
  
  // Filtros
  document.getElementById('btn-apply-filters').addEventListener('click', applyFilters);
  document.getElementById('btn-clear-filters').addEventListener('click', clearFilters);
  
  // Page size
  document.getElementById('page-size').addEventListener('change', (e) => setPageSize(e.target.value));
  
  // Nuevo documento
  document.getElementById('btn-add-document').addEventListener('click', createNewDocument);
  
  // Select all
  document.getElementById('select-all-docs').addEventListener('change', toggleSelectAll);
  
  // Volver al listado
  document.getElementById('btn-back-collection').addEventListener('click', goBackToCollection);
  
  // Enter en filtros
  document.getElementById('value-filter').addEventListener('keypress', (e) => {
    if (e.key === 'Enter') applyFilters();
  });
}

// ========================================
// BÚSQUEDA GLOBAL
// ========================================

let searchDebounceTimer = null;

export function handleGlobalSearch(query) {
  clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    if (query.trim() && currentCollection) {
      // Buscar en campo ID por ahora
      valueFilter = query.trim();
      fieldFilter = 'id';
      document.getElementById('field-filter').value = 'id';
      document.getElementById('value-filter').value = query.trim();
      lastDoc = null;
      firstDoc = null;
      loadDocuments(currentCollection);
    }
  }, 300);
}

// Utility
function debounce(fn, delay) {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}