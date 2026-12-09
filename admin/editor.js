/**
 * Editor de Campos y Edición en Masa
 * Modal para editar campos individuales y bulk operations
 */

import { getFirestore, getValidatedDoc, fsHelpers } from './firebase-config.js';
import { canWrite, canDelete, getCurrentUser } from './auth.js';
import { showToast, showLoading, hideLoading, showConfirmModal, openModal, closeModal } from './ui.js';
import { validateValue, getSchema } from './schemas.js';

// Estado del editor de campo
let currentFieldEdit = {
  docId: null,
  fieldPath: null,
  originalValue: null,
  schema: null,
  meta: null
};

// Estado de edición en masa
let bulkEditState = {
  step: 1,
  operation: 'set',
  fieldPath: '',
  value: '',
  increment: 1,
  selectedDocIds: [],
  previewData: []
};

// ========================================
// EDITOR DE CAMPO INDIVIDUAL (MODAL)
// ========================================

export function openFieldEditor(docId, fieldPath, currentValue, collectionName) {
  const schema = getSchema(collectionName);
  if (!schema || schema.type !== 'object' || !schema.properties) {
    showToast('No hay esquema definido', 'error');
    return;
  }

  // Encontrar esquema del campo
  const parts = fieldPath.split('.');
  let current = schema.properties;
  let fieldSchema = null;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) return;
    fieldSchema = current[part];
    
    if (i < parts.length - 1) {
      if (fieldSchema.type === 'object' && fieldSchema.properties) {
        current = fieldSchema.properties;
      } else if (fieldSchema.type === 'array' && fieldSchema.items && fieldSchema.items.properties) {
        current = fieldSchema.items.properties;
      } else {
        return;
      }
    }
  }

  if (!fieldSchema) return;

  const meta = window.getFieldMeta?.(collectionName, fieldPath) || {};
  const isReadonly = fieldSchema.readonly === true || !canWrite(collectionName);

  currentFieldEdit = {
    docId,
    fieldPath,
    originalValue: currentValue,
    schema: fieldSchema,
    meta
  };

  // Renderizar modal
  renderFieldEditorModal(fieldPath, fieldSchema, currentValue, meta, isReadonly);
  openModal('field-editor-modal');
}

function renderFieldEditorModal(fieldPath, fieldSchema, currentValue, meta, isReadonly) {
  const titleEl = document.getElementById('field-editor-title');
  const bodyEl = document.getElementById('field-editor-body');
  const saveBtn = document.getElementById('field-editor-save');

  titleEl.textContent = meta.label || fieldPath;
  saveBtn.disabled = isReadonly;

  const uiType = window.getFieldUIType?.(currentFieldEdit.docId ? 'unknown' : '', fieldPath) || getUITypeFromSchema(fieldSchema);
  const options = window.getFieldOptions?.(currentFieldEdit.docId ? 'unknown' : '', fieldPath);

  let inputHtml = '';
  const fieldId = 'modal-field-input';

  switch (fieldSchema.type) {
    case 'string':
      if (options && options.length > 0) {
        inputHtml = `
          <select id="${fieldId}" class="form-select" ${isReadonly ? 'disabled' : ''}>
            <option value="">Seleccionar...</option>
            ${options.map(opt => `<option value="${opt}" ${currentValue === opt ? 'selected' : ''}>${opt}</option>`).join('')}
          </select>
        `;
      } else if (meta.type === 'textarea' || fieldSchema.maxLength > 200) {
        inputHtml = `<textarea id="${fieldId}" class="form-textarea" ${isReadonly ? 'readonly' : ''} rows="6">${escapeHtml(currentValue || '')}</textarea>`;
      } else if (meta.type === 'email') {
        inputHtml = `<input type="email" id="${fieldId}" class="form-input" value="${escapeHtml(currentValue || '')}" ${isReadonly ? 'readonly' : ''} placeholder="email@ejemplo.com">`;
      } else if (meta.type === 'url') {
        inputHtml = `<input type="url" id="${fieldId}" class="form-input" value="${escapeHtml(currentValue || '')}" ${isReadonly ? 'readonly' : ''} placeholder="https://ejemplo.com">`;
      } else {
        inputHtml = `<input type="text" id="${fieldId}" class="form-input" value="${escapeHtml(currentValue || '')}" ${isReadonly ? 'readonly' : ''} ${fieldSchema.maxLength ? `maxlength="${fieldSchema.maxLength}"` : ''}>`;
      }
      break;

    case 'number':
      inputHtml = `<input type="number" id="${fieldId}" class="form-input" value="${currentValue !== undefined && currentValue !== null ? currentValue : ''}" ${isReadonly ? 'readonly' : ''} ${fieldSchema.integer ? 'step="1"' : 'step="any"'} ${fieldSchema.min !== undefined ? `min="${fieldSchema.min}"` : ''} ${fieldSchema.max !== undefined ? `max="${fieldSchema.max}"` : ''}>`;
      break;

    case 'boolean':
      inputHtml = `
        <div class="radio-group" style="margin-top: 12px;">
          <label class="radio-label">
            <input type="radio" name="modal-bool" value="true" ${currentValue === true ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}>
            <span class="radio-custom"></span>
            <strong>Verdadero</strong>
          </label>
          <label class="radio-label">
            <input type="radio" name="modal-bool" value="false" ${currentValue === false ? 'checked' : ''} ${isReadonly ? 'disabled' : ''}>
            <span class="radio-custom"></span>
            <strong>Falso</strong>
          </label>
        </div>
      `;
      break;

    case 'timestamp':
      const dateValue = currentValue ? formatForDateTimeLocal(currentValue) : '';
      inputHtml = `<input type="datetime-local" id="${fieldId}" class="form-input" value="${dateValue}" ${isReadonly ? 'readonly' : ''}>`;
      break;

    case 'array':
      inputHtml = renderArrayEditorModal(fieldPath, fieldSchema, currentValue || [], isReadonly);
      break;

    case 'object':
      inputHtml = renderObjectEditorModal(fieldPath, fieldSchema, currentValue || {}, isReadonly);
      break;

    default:
      inputHtml = `<input type="text" id="${fieldId}" class="form-input" value="${escapeHtml(String(currentValue || ''))}" ${isReadonly ? 'readonly' : ''}>`;
  }

  bodyEl.innerHTML = `
    <div class="form-group">
      <label>${meta.label || fieldPath} ${fieldSchema.required ? '<span class="required">*</span>' : ''} ${fieldSchema.readonly ? '<span class="readonly-badge">Solo lectura</span>' : ''}</label>
      ${inputHtml}
      ${meta.help ? `<p class="form-hint">${meta.help}</p>` : ''}
      <div class="form-error hidden" id="modal-field-error"></div>
    </div>
    ${fieldSchema.type === 'boolean' ? '' : `<div class="form-group"><label>Valor actual</label><pre class="form-input" style="background: var(--bg-tertiary); max-height: 150px; overflow: auto;">${escapeHtml(JSON.stringify(currentValue, null, 2))}</pre></div>`}
  `;

  // Validación en tiempo real
  const input = bodyEl.querySelector('#modal-field-input');
  if (input) {
    input.addEventListener('input', debounce(() => validateModalField(input, fieldSchema), 300));
    input.addEventListener('change', () => validateModalField(input, fieldSchema));
  }

  // Radio buttons para boolean
  bodyEl.querySelectorAll('input[name="modal-bool"]').forEach(radio => {
    radio.addEventListener('change', () => {
      document.getElementById('modal-field-error').classList.add('hidden');
    });
  });

  // Guardar handler
  saveBtn.onclick = () => saveFieldEdit();
}

function getUITypeFromSchema(fieldSchema) {
  if (fieldSchema.type === 'string') {
    if (fieldSchema.enum) return 'select';
    if (fieldSchema.email) return 'email';
    if (fieldSchema.url) return 'url';
    return 'text';
  }
  return fieldSchema.type;
}

function formatForDateTimeLocal(value) {
  if (!value) return '';
  let date;
  if (value instanceof Date) date = value;
  else if (value && typeof value.toDate === 'function') date = value.toDate();
  else if (typeof value === 'string' || typeof value === 'number') date = new Date(value);
  else return '';
  
  if (isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 16);
}

function renderArrayEditorModal(fieldPath, fieldSchema, value, readonly) {
  if (fieldSchema.items?.type === 'object' && fieldSchema.items.properties) {
    // Array de objetos - mostrar JSON editable
    return `
      <div class="form-group">
        <label>Array de objetos (JSON)</label>
        <textarea id="modal-field-input" class="form-textarea" ${readonly ? 'readonly' : ''} rows="10" style="font-family: 'JetBrains Mono', monospace; font-size: 12px;">${escapeHtml(JSON.stringify(value, null, 2))}</textarea>
        <p class="form-hint">Edite el JSON directamente. Debe ser un array válido.</p>
      </div>
    `;
  } else {
    // Array simple
    const itemType = fieldSchema.items?.type || 'string';
    return `
      <div class="form-group">
        <label>Array de ${itemType} (uno por línea)</label>
        <textarea id="modal-field-input" class="form-textarea" ${readonly ? 'readonly' : ''} rows="6">${escapeHtml(Array.isArray(value) ? value.join('\n') : '')}</textarea>
        <p class="form-hint">Un valor por línea. Se parseará como ${itemType}.</p>
      </div>
    `;
  }
}

function renderObjectEditorModal(fieldPath, fieldSchema, value, readonly) {
  return `
    <div class="form-group">
      <label>Objeto (JSON)</label>
      <textarea id="modal-field-input" class="form-textarea" ${readonly ? 'readonly' : ''} rows="10" style="font-family: 'JetBrains Mono', monospace; font-size: 12px;">${escapeHtml(JSON.stringify(value, null, 2))}</textarea>
      <p class="form-hint">Edite el JSON directamente. Debe ser un objeto válido.</p>
    </div>
  `;
}

function validateModalField(input, fieldSchema) {
  const value = getModalInputValue(input, fieldSchema);
  const result = validateValue(value, fieldSchema);
  const errorEl = document.getElementById('modal-field-error');
  const saveBtn = document.getElementById('field-editor-save');

  if (result && !result.valid) {
    input.classList.add('error');
    errorEl.textContent = result.error;
    errorEl.classList.remove('hidden');
    saveBtn.disabled = true;
    return false;
  } else {
    input.classList.remove('error');
    errorEl.classList.add('hidden');
    saveBtn.disabled = false;
    return true;
  }
}

function getModalInputValue(input, fieldSchema) {
  if (!input) return undefined;
  
  if (input.type === 'checkbox') return input.checked;
  
  if (input.tagName === 'SELECT') {
    const val = input.value;
    return val === '' ? undefined : val;
  }
  
  if (input.type === 'number') {
    const val = input.value;
    return val === '' ? undefined : Number(val);
  }
  
  if (input.type === 'datetime-local') {
    const val = input.value;
    return val ? new Date(val).toISOString() : undefined;
  }
  
  if (input.tagName === 'TEXTAREA') {
    const val = input.value.trim();
    if (val === '') return undefined;
    
    // Intentar parsear JSON para arrays/objetos
    if (fieldSchema.type === 'array' || fieldSchema.type === 'object') {
      try {
        return JSON.parse(val);
      } catch (e) {
        // Si falla, para arrays simples dividir por líneas
        if (fieldSchema.type === 'array') {
          return val.split('\n').map(line => line.trim()).filter(Boolean);
        }
        return val;
      }
    }
    
    return val;
  }
  
  const val = input.value;
  return val === '' ? undefined : val;
}

export async function saveFieldEdit() {
  const input = document.getElementById('modal-field-input');
  const isBoolean = currentFieldEdit.schema.type === 'boolean';
  
  let newValue;
  if (isBoolean) {
    const radio = document.querySelector('input[name="modal-bool"]:checked');
    newValue = radio ? radio.value === 'true' : false;
  } else {
    newValue = getModalInputValue(input, currentFieldEdit.schema);
  }

  // Validar
  const result = validateValue(newValue, currentFieldEdit.schema);
  if (result && !result.valid) {
    if (input) input.classList.add('error');
    document.getElementById('modal-field-error').textContent = result.error;
    document.getElementById('modal-field-error').classList.remove('hidden');
    return;
  }

  // Verificar si el valor cambió
  if (fsHelpers.valuesEqual(newValue, currentFieldEdit.originalValue)) {
    closeModal('field-editor-modal');
    return;
  }

  showLoading('Guardando campo...');

  try {
    const db = getFirestore();
    const docRef = getValidatedDoc(window.currentCollection, currentFieldEdit.docId);
    
    const updateData = {
      updatedAt: firebase.Timestamp.now(),
      updatedBy: getCurrentUser()?.uid || 'unknown'
    };
    
    fsHelpers.setNestedValue(updateData, currentFieldEdit.fieldPath, newValue);
    
    await firebase.updateDoc(docRef, updateData);
    
    showToast(`Campo "${currentFieldEdit.fieldPath}" actualizado`, 'success');
    closeModal('field-editor-modal');
    
    // Recargar documento en editor si está abierto
    if (document.getElementById('editor-view').classList.contains('hidden') === false) {
      window.loadDocuments(window.currentCollection);
    }
  } catch (error) {
    console.error('[Editor] Error guardando campo:', error);
    showToast('Error al guardar: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

// ========================================
// EDICIÓN EN MASA (BULK EDIT)
// ========================================

export function openBulkEditModal(selectedDocIds) {
  if (!selectedDocIds.length) {
    showToast('No hay documentos seleccionados', 'warning');
    return;
  }

  if (!canWrite(window.currentCollection)) {
    showToast('Sin permisos de escritura', 'error');
    return;
  }

  if (selectedDocIds.length > window.APP_CONFIG?.maxBulkEditDocs || 500) {
    showToast(`Máximo ${window.APP_CONFIG?.maxBulkEditDocs || 500} documentos por operación`, 'error');
    return;
  }

  bulkEditState = {
    step: 1,
    operation: 'set',
    fieldPath: '',
    value: '',
    increment: 1,
    selectedDocIds: [...selectedDocIds],
    previewData: []
  };

  resetBulkEditModal();
  openModal('bulk-edit-modal');
}

function resetBulkEditModal() {
  // Reset step 1
  document.querySelectorAll('input[name="bulk-operation"]').forEach(radio => {
    radio.checked = radio.value === 'set';
  });
  bulkEditState.operation = 'set';
  
  // Reset step 2
  document.getElementById('bulk-field-path').value = '';
  document.getElementById('bulk-value').value = '';
  document.getElementById('bulk-increment').value = '1';
  document.getElementById('bulk-value-group').classList.remove('hidden');
  document.getElementById('bulk-increment-group').classList.add('hidden');
  
  // Show step 1
  showBulkStep(1);
}

function showBulkStep(step) {
  bulkEditState.step = step;
  document.querySelectorAll('.bulk-edit-step').forEach(el => el.classList.add('hidden'));
  document.getElementById(`bulk-step-${step}`).classList.remove('hidden');
  
  // Update buttons
  document.getElementById('bulk-next').classList.toggle('hidden', step !== 1);
  document.getElementById('bulk-prev').classList.toggle('hidden', step !== 2 && step !== 3);
  document.getElementById('bulk-preview').classList.toggle('hidden', step !== 2);
  document.getElementById('bulk-back').classList.toggle('hidden', step !== 3);
  document.getElementById('bulk-execute').classList.toggle('hidden', step !== 3);
}

export function handleBulkOperationChange() {
  const radio = document.querySelector('input[name="bulk-operation"]:checked');
  if (radio) {
    bulkEditState.operation = radio.value;
    
    // Show/hide increment field
    const isIncrement = radio.value === 'increment';
    document.getElementById('bulk-value-group').classList.toggle('hidden', isIncrement);
    document.getElementById('bulk-increment-group').classList.toggle('hidden', !isIncrement);
  }
}

export async function handleBulkNext() {
  const fieldPath = document.getElementById('bulk-field-path').value.trim();
  if (!fieldPath) {
    showToast('Ingrese la ruta del campo', 'error');
    return;
  }

  // Validar que el campo existe en el esquema
  const schema = getSchema(window.currentCollection);
  if (!schema || !fieldExistsInSchema(schema, fieldPath)) {
    showToast('El campo no existe en el esquema de la colección', 'error');
    return;
  }

  if (bulkEditState.operation !== 'increment' && bulkEditState.operation !== 'delete') {
    const value = document.getElementById('bulk-value').value;
    if (value === '' && bulkEditState.operation !== 'delete') {
      showToast('Ingrese un valor', 'error');
      return;
    }
    bulkEditState.value = value;
  } else if (bulkEditState.operation === 'increment') {
    bulkEditState.increment = parseInt(document.getElementById('bulk-increment').value) || 1;
  }

  bulkEditState.fieldPath = fieldPath;
  
  // Generar vista previa
  await generateBulkPreview();
  showBulkStep(3);
}

function fieldExistsInSchema(schema, fieldPath) {
  const parts = fieldPath.split('.');
  let current = schema.properties;
  
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) return false;
    
    if (i < parts.length - 1) {
      if (current[part].type === 'object' && current[part].properties) {
        current = current[part].properties;
      } else if (current[part].type === 'array' && current[part].items && current[part].items.properties) {
        current = current[part].items.properties;
      } else {
        return false;
      }
    }
  }
  return true;
}

async function generateBulkPreview() {
  const container = document.getElementById('bulk-preview-container');
  container.innerHTML = '<div class="loading-spinner" style="margin: 20px auto;"></div>';

  try {
    const db = getFirestore();
    const previewData = [];

    // Cargar documentos seleccionados (máximo 50 para preview)
    const docsToPreview = bulkEditState.selectedDocIds.slice(0, 50);
    
    for (const docId of docsToPreview) {
      const docRef = getValidatedDoc(window.currentCollection, docId);
      const docSnap = await firebase.getDoc(docRef);
      
      if (docSnap.exists()) {
        const docData = docSnap.data();
        const currentValue = fsHelpers.getNestedValue(docData, bulkEditState.fieldPath);
        const newValue = computeNewValue(currentValue, bulkEditState);
        const changed = !fsHelpers.valuesEqual(currentValue, newValue);
        
        previewData.push({
          docId,
          currentValue,
          newValue,
          changed
        });
      }
    }

    bulkEditState.previewData = previewData;
    renderBulkPreview(previewData);
    
    // Actualizar resumen
    const changedCount = previewData.filter(d => d.changed).length;
    document.getElementById('bulk-affected-count').textContent = 
      `${changedCount} de ${previewData.length} documentos se modificarán`;
    
    if (bulkEditState.selectedDocIds.length > 50) {
      document.getElementById('bulk-warning').textContent = 
        `Mostrando vista previa de 50 documentos. Se aplicará a ${bulkEditState.selectedDocIds.length} total.`;
      document.getElementById('bulk-warning').classList.remove('hidden');
    }
  } catch (error) {
    console.error('[BulkEdit] Error generando preview:', error);
    container.innerHTML = `<div class="text-warning">Error generando vista previa: ${error.message}</div>`;
  }
}

function computeNewValue(currentValue, state) {
  switch (state.operation) {
    case 'set':
      return parseBulkValue(state.value, state.fieldPath);
    case 'increment':
      if (typeof currentValue === 'number') return currentValue + state.increment;
      return state.increment;
    case 'delete':
      return firebase.deleteField();
    case 'arrayUnion':
      const unionVal = parseBulkValue(state.value, state.fieldPath);
      if (Array.isArray(currentValue)) {
        return [...new Set([...currentValue, unionVal])];
      }
      return [unionVal];
    case 'arrayRemove':
      const removeVal = parseBulkValue(state.value, state.fieldPath);
      if (Array.isArray(currentValue)) {
        return currentValue.filter(v => !fsHelpers.valuesEqual(v, removeVal));
      }
      return [];
    default:
      return currentValue;
  }
}

function parseBulkValue(value, fieldPath) {
  // Intentar parsear como JSON primero
  try {
    return JSON.parse(value);
  } catch (e) {
    // Si falla, inferir tipo del esquema
    const schema = getSchema(window.currentCollection);
    const parts = fieldPath.split('.');
    let current = schema?.properties;
    
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (!current[part]) break;
      
      if (i === parts.length - 1) {
        const prop = current[part];
        switch (prop.type) {
          case 'number': return Number(value);
          case 'boolean': return value === 'true';
          case 'array': return value.split(',').map(v => v.trim());
          default: return value;
        }
      }
      
      if (current[part].type === 'object' && current[part].properties) {
        current = current[part].properties;
      } else if (current[part].type === 'array' && current[part].items && current[part].items.properties) {
        current = current[part].items.properties;
      }
    }
    return value;
  }
}

function renderBulkPreview(previewData) {
  const container = document.getElementById('bulk-preview-container');
  
  const headers = ['', 'Documento ID', 'Valor actual', 'Nuevo valor'];
  const rows = previewData.map(item => `
    <div class="bulk-preview-row ${item.changed ? 'changed' : ''}">
      <input type="checkbox" class="checkbox" ${item.changed ? 'checked' : ''} disabled>
      <span class="bulk-preview-doc-id">${item.docId}</span>
      <span class="bulk-preview-old ${item.currentValue === null || item.currentValue === undefined ? 'null' : ''}">${formatPreviewValue(item.currentValue)}</span>
      <span class="bulk-preview-new ${item.newValue === null || item.newValue === undefined ? 'null' : ''}">${formatPreviewValue(item.newValue)}</span>
    </div>
  `).join('');

  container.innerHTML = `
    <div class="bulk-preview-row header">
      <span></span>
      <span>${headers[1]}</span>
      <span>${headers[2]}</span>
      <span>${headers[3]}</span>
    </div>
    ${rows}
  `;
}

function formatPreviewValue(value) {
  if (value === firebase.deleteField()) return '<span class="text-danger">(eliminar campo)</span>';
  if (value === null) return '<span class="null">(null)</span>';
  if (value === undefined) return '<span class="null">(undefined)</span>';
  if (Array.isArray(value)) return `[${value.length} items]`;
  if (typeof value === 'object') return '{...}';
  const str = String(value);
  return str.length > 80 ? str.substring(0, 77) + '...' : escapeHtml(str);
}

export async function executeBulkEdit() {
  if (bulkEditState.selectedDocIds.length === 0) return;

  const confirmed = await showConfirmModal(
    'Confirmar edición en masa',
    `Se modificarán ${bulkEditState.selectedDocIds.length} documentos. ¿Continuar?`,
    async () => {
      await performBulkEdit();
    }
  );
}

async function performBulkEdit() {
  showLoading(`Aplicando cambios a ${bulkEditState.selectedDocIds.length} documentos...`);

  try {
    const db = getFirestore();
    const batch = firebase.writeBatch(db);
    let successCount = 0;
    let errorCount = 0;

    for (const docId of bulkEditState.selectedDocIds) {
      try {
        const docRef = getValidatedDoc(window.currentCollection, docId);
        const docSnap = await firebase.getDoc(docRef);
        
        if (!docSnap.exists()) {
          errorCount++;
          continue;
        }

        const docData = docSnap.data();
        const currentValue = fsHelpers.getNestedValue(docData, bulkEditState.fieldPath);
        const newValue = computeNewValue(currentValue, bulkEditState);

        if (fsHelpers.valuesEqual(currentValue, newValue)) {
          continue; // Sin cambios
        }

        const updateData = {
          updatedAt: firebase.Timestamp.now(),
          updatedBy: getCurrentUser()?.uid || 'unknown'
        };

        if (newValue === firebase.deleteField()) {
          fsHelpers.deleteNestedValue(updateData, bulkEditState.fieldPath);
          // Para deleteField, necesitamos usar el FieldValue especial
          const fieldPathObj = new firebase.FieldPath(...bulkEditState.fieldPath.split('.'));
          updateData[fieldPathObj] = firebase.deleteField();
        } else {
          fsHelpers.setNestedValue(updateData, bulkEditState.fieldPath, newValue);
        }

        batch.update(docRef, updateData);
        successCount++;
      } catch (error) {
        console.error(`[BulkEdit] Error en doc ${docId}:`, error);
        errorCount++;
      }
    }

    if (successCount > 0) {
      await batch.commit();
    }

    showToast(`Completado: ${successCount} actualizados, ${errorCount} errores`, errorCount > 0 ? 'warning' : 'success');
    closeModal('bulk-edit-modal');
    loadDocuments(window.currentCollection);
  } catch (error) {
    console.error('[BulkEdit] Error ejecutando:', error);
    showToast('Error en edición en masa: ' + error.message, 'error');
  } finally {
    hideLoading();
  }
}

export function handleBulkBack() {
  showBulkStep(bulkEditState.step - 1);
}

// Utility
function debounce(fn, delay) {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => fn(...args), delay);
  };
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}