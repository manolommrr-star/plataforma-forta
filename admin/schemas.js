/**
 * Esquemas de Validación (Zod-like vanilla JS)
 * Define la estructura de datos para cada colección
 */

// Tipos de campo soportados
const FieldTypes = {
  STRING: 'string',
  NUMBER: 'number',
  BOOLEAN: 'boolean',
  ARRAY: 'array',
  OBJECT: 'object',
  TIMESTAMP: 'timestamp',
  REFERENCE: 'reference',
  GEOPOINT: 'geopoint',
  BYTES: 'bytes'
};

// Validadores base
const validators = {
  string: (value, rules = {}) => {
    if (value === null || value === undefined) return { valid: true };
    if (typeof value !== 'string') return { valid: false, error: 'Debe ser una cadena de texto' };
    if (rules.minLength && value.length < rules.minLength) return { valid: false, error: `Mínimo ${rules.minLength} caracteres` };
    if (rules.maxLength && value.length > rules.maxLength) return { valid: false, error: `Máximo ${rules.maxLength} caracteres` };
    if (rules.pattern && !new RegExp(rules.pattern).test(value)) return { valid: false, error: rules.patternMessage || 'Formato inválido' };
    if (rules.enum && !rules.enum.includes(value)) return { valid: false, error: `Valor debe ser uno de: ${rules.enum.join(', ')}` };
    if (rules.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return { valid: false, error: 'Email inválido' };
    if (rules.url && !/^https?:\/\/.+/.test(value)) return { valid: false, error: 'URL inválida' };
    return { valid: true };
  },

  number: (value, rules = {}) => {
    if (value === null || value === undefined) return { valid: true };
    if (typeof value !== 'number' || isNaN(value)) return { valid: false, error: 'Debe ser un número' };
    if (rules.integer && !Number.isInteger(value)) return { valid: false, error: 'Debe ser un número entero' };
    if (rules.min !== undefined && value < rules.min) return { valid: false, error: `Mínimo ${rules.min}` };
    if (rules.max !== undefined && value > rules.max) return { valid: false, error: `Máximo ${rules.max}` };
    if (rules.positive && value <= 0) return { valid: false, error: 'Debe ser positivo' };
    return { valid: true };
  },

  boolean: (value) => {
    if (value === null || value === undefined) return { valid: true };
    if (typeof value !== 'boolean') return { valid: false, error: 'Debe ser verdadero o falso' };
    return { valid: true };
  },

  array: (value, rules = {}) => {
    if (value === null || value === undefined) return { valid: true };
    if (!Array.isArray(value)) return { valid: false, error: 'Debe ser un array' };
    if (rules.minItems && value.length < rules.minItems) return { valid: false, error: `Mínimo ${rules.minItems} elementos` };
    if (rules.maxItems && value.length > rules.maxItems) return { valid: false, error: `Máximo ${rules.maxItems} elementos` };
    if (rules.uniqueItems) {
      const unique = new Set(value.map(JSON.stringify));
      if (unique.size !== value.length) return { valid: false, error: 'Los elementos deben ser únicos' };
    }
    if (rules.items && rules.items.type) {
      for (let i = 0; i < value.length; i++) {
        const itemResult = validateValue(value[i], rules.items);
        if (!itemResult.valid) return { valid: false, error: `Elemento ${i}: ${itemResult.error}` };
      }
    }
    return { valid: true };
  },

  object: (value, rules = {}) => {
    if (value === null || value === undefined) return { valid: true };
    if (typeof value !== 'object' || Array.isArray(value)) return { valid: false, error: 'Debe ser un objeto' };
    if (rules.properties) {
      for (const [key, propRules] of Object.entries(rules.properties)) {
        if (propRules.required && !(key in value)) {
          return { valid: false, error: `Campo requerido: ${key}` };
        }
        if (key in value) {
          const propResult = validateValue(value[key], propRules);
          if (!propResult.valid) return { valid: false, error: `${key}: ${propResult.error}` };
        }
      }
    }
    if (rules.additionalProperties === false && rules.properties) {
      const allowedKeys = Object.keys(rules.properties);
      for (const key of Object.keys(value)) {
        if (!allowedKeys.includes(key)) {
          return { valid: false, error: `Campo no permitido: ${key}` };
        }
      }
    }
    return { valid: true };
  },

  timestamp: (value) => {
    if (value === null || value === undefined) return { valid: true };
    if (value instanceof Date) return { valid: true };
    if (typeof value === 'string' || typeof value === 'number') {
      const date = new Date(value);
      if (isNaN(date.getTime())) return { valid: false, error: 'Fecha inválida' };
      return { valid: true };
    }
    if (value && typeof value.toDate === 'function') return { valid: true }; // Firestore Timestamp
    return { valid: false, error: 'Debe ser una fecha válida' };
  },

  reference: (value, rules = {}) => {
    if (value === null || value === undefined) return { valid: true };
    if (typeof value === 'string') return { valid: true }; // Path string
    if (value && typeof value.id === 'string' && typeof value.path === 'string') return { valid: true }; // DocumentReference-like
    return { valid: false, error: 'Referencia de documento inválida' };
  },

  geopoint: (value) => {
    if (value === null || value === undefined) return { valid: true };
    if (value && typeof value.latitude === 'number' && typeof value.longitude === 'number') return { valid: true };
    return { valid: false, error: 'Geopoint inválido (requiere latitude y longitude)' };
  },

  bytes: (value) => {
    if (value === null || value === undefined) return { valid: true };
    if (value instanceof Uint8Array || value instanceof ArrayBuffer) return { valid: true };
    if (typeof value === 'string') return { valid: true }; // base64
    return { valid: false, error: 'Debe ser bytes (Uint8Array, ArrayBuffer o base64)' };
  }
};

// Función principal de validación
export function validateValue(value, schema) {
  if (!schema || !schema.type) return { valid: true };
  const validator = validators[schema.type];
  if (!validator) return { valid: true };
  return validator(value, schema);
}

// Validar objeto completo contra esquema
export function validateObject(obj, schema) {
  const errors = {};
  let isValid = true;

  if (schema.type === 'object' && schema.properties) {
    // Campos requeridos
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      if (propSchema.required && !(key in obj)) {
        errors[key] = `Campo requerido: ${key}`;
        isValid = false;
      }
    }

    // Validar cada campo presente
    for (const [key, value] of Object.entries(obj)) {
      const propSchema = schema.properties[key];
      if (propSchema) {
        const result = validateValue(value, propSchema);
        if (!result.valid) {
          errors[key] = result.error;
          isValid = false;
        }
      } else if (schema.additionalProperties === false) {
        errors[key] = `Campo no permitido: ${key}`;
        isValid = false;
      }
    }
  }

  return { valid: isValid, errors };
}

// ========================================
// ESQUEMAS POR COLECCIÓN
// ========================================

export const COLLECTION_SCHEMAS = {
  users: {
    type: 'object',
    properties: {
      displayName: { type: 'string', minLength: 1, maxLength: 50, pattern: '^[a-zA-Z0-9_\\s-]+$', required: true },
      email: { type: 'string', email: true, required: true },
      phone: { type: 'string', pattern: '^[+]?[0-9\\s-]{10,}$', required: false },
      age: { type: 'number', integer: true, min: 0, max: 150, required: false },
      isActive: { type: 'boolean', required: false, default: true },
      role: { type: 'string', enum: ['admin', 'editor', 'viewer', 'user'], required: false, default: 'user' },
      preferences: {
        type: 'object',
        required: false,
        properties: {
          theme: { type: 'string', enum: ['light', 'dark', 'system'], default: 'system' },
          notifications: { type: 'boolean', default: true },
          language: { type: 'string', pattern: '^[a-z]{2}$', default: 'es' },
          timezone: { type: 'string', default: 'America/Mexico_City' }
        }
      },
      addresses: {
        type: 'array',
        required: false,
        items: {
          type: 'object',
          properties: {
            label: { type: 'string', required: true },
            street: { type: 'string', required: true },
            city: { type: 'string', required: true },
            state: { type: 'string', required: true },
            postalCode: { type: 'string', required: true },
            country: { type: 'string', pattern: '^[A-Z]{2}$', default: 'MX' },
            isDefault: { type: 'boolean', default: false }
          }
        }
      },
      tags: { type: 'array', items: { type: 'string' }, required: false },
      metadata: {
        type: 'object',
        required: false,
        properties: {
          source: { type: 'string', enum: ['web', 'mobile', 'import', 'admin'] },
          referralCode: { type: 'string' },
          lastLoginAt: { type: 'timestamp' },
          loginCount: { type: 'number', integer: true, min: 0 }
        }
      },
      // Campos de sistema (solo lectura)
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  products: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 100, required: true },
      slug: { type: 'string', pattern: '^[a-z0-9-]+$', maxLength: 120, required: true },
      description: { type: 'string', maxLength: 5000, required: false },
      shortDescription: { type: 'string', maxLength: 300, required: false },
      price: { type: 'number', min: 0, required: true },
      compareAtPrice: { type: 'number', min: 0, required: false },
      cost: { type: 'number', min: 0, required: false },
      currency: { type: 'string', pattern: '^[A-Z]{3}$', default: 'MXN' },
      sku: { type: 'string', maxLength: 50, required: false },
      barcode: { type: 'string', maxLength: 50, required: false },
      trackInventory: { type: 'boolean', default: true },
      inventoryQuantity: { type: 'number', integer: true, min: 0, default: 0 },
      lowStockThreshold: { type: 'number', integer: true, min: 0, default: 5 },
      allowBackorder: { type: 'boolean', default: false },
      weight: { type: 'number', min: 0, required: false },
      dimensions: {
        type: 'object',
        required: false,
        properties: {
          length: { type: 'number', min: 0 },
          width: { type: 'number', min: 0 },
          height: { type: 'number', min: 0 },
          unit: { type: 'string', enum: ['cm', 'in'], default: 'cm' }
        }
      },
      images: {
        type: 'array',
        required: false,
        items: {
          type: 'object',
          properties: {
            url: { type: 'string', url: true, required: true },
            alt: { type: 'string', maxLength: 200 },
            position: { type: 'number', integer: true, min: 0, default: 0 }
          }
        }
      },
      categories: { type: 'array', items: { type: 'string' }, required: false },
      tags: { type: 'array', items: { type: 'string' }, required: false },
      status: { type: 'string', enum: ['draft', 'active', 'archived'], default: 'draft', required: true },
      featured: { type: 'boolean', default: false },
      seo: {
        type: 'object',
        required: false,
        properties: {
          title: { type: 'string', maxLength: 60 },
          description: { type: 'string', maxLength: 160 },
          keywords: { type: 'array', items: { type: 'string' } }
        }
      },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  orders: {
    type: 'object',
    properties: {
      orderNumber: { type: 'string', required: true, readonly: true },
      userId: { type: 'reference', required: true },
      userEmail: { type: 'string', email: true, required: true },
      status: { type: 'string', enum: ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'refunded'], default: 'pending', required: true },
      paymentStatus: { type: 'string', enum: ['pending', 'paid', 'failed', 'refunded', 'partially_refunded'], default: 'pending', required: true },
      fulfillmentStatus: { type: 'string', enum: ['unfulfilled', 'partial', 'fulfilled'], default: 'unfulfilled', required: true },
      items: {
        type: 'array',
        required: true,
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            productId: { type: 'reference', required: true },
            productName: { type: 'string', required: true },
            variantId: { type: 'string' },
            variantTitle: { type: 'string' },
            quantity: { type: 'number', integer: true, min: 1, required: true },
            price: { type: 'number', min: 0, required: true },
            total: { type: 'number', min: 0, required: true },
            sku: { type: 'string' }
          }
        }
      },
      shippingAddress: {
        type: 'object',
        required: true,
        properties: {
          name: { type: 'string', required: true },
          phone: { type: 'string' },
          street: { type: 'string', required: true },
          city: { type: 'string', required: true },
          state: { type: 'string', required: true },
          postalCode: { type: 'string', required: true },
          country: { type: 'string', pattern: '^[A-Z]{2}$', default: 'MX' }
        }
      },
      billingAddress: {
        type: 'object',
        required: false,
        properties: {
          name: { type: 'string' },
          street: { type: 'string' },
          city: { type: 'string' },
          state: { type: 'string' },
          postalCode: { type: 'string' },
          country: { type: 'string', pattern: '^[A-Z]{2}$' }
        }
      },
      subtotal: { type: 'number', min: 0, required: true },
      shippingCost: { type: 'number', min: 0, default: 0 },
      tax: { type: 'number', min: 0, default: 0 },
      discount: { type: 'number', min: 0, default: 0 },
      total: { type: 'number', min: 0, required: true },
      currency: { type: 'string', pattern: '^[A-Z]{3}$', default: 'MXN' },
      notes: { type: 'string', maxLength: 1000, required: false },
      tags: { type: 'array', items: { type: 'string' }, required: false },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  categories: {
    type: 'object',
    properties: {
      name: { type: 'string', minLength: 1, maxLength: 50, required: true },
      slug: { type: 'string', pattern: '^[a-z0-9-]+$', maxLength: 60, required: true },
      description: { type: 'string', maxLength: 500, required: false },
      image: { type: 'string', url: true, required: false },
      parentId: { type: 'reference', required: false },
      level: { type: 'number', integer: true, min: 0, max: 5, default: 0, readonly: true },
      sortOrder: { type: 'number', integer: true, default: 0 },
      isActive: { type: 'boolean', default: true },
      seo: {
        type: 'object',
        required: false,
        properties: {
          title: { type: 'string', maxLength: 60 },
          description: { type: 'string', maxLength: 160 }
        }
      },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  settings: {
    type: 'object',
    properties: {
      key: { type: 'string', pattern: '^[a-zA-Z][a-zA-Z0-9_]*$', required: true, readonly: true },
      value: { type: 'object', additionalProperties: true, required: true },
      description: { type: 'string', maxLength: 500, required: false },
      isPublic: { type: 'boolean', default: false },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: false
  },

  notifications: {
    type: 'object',
    properties: {
      userId: { type: 'reference', required: true },
      type: { type: 'string', enum: ['info', 'success', 'warning', 'error', 'promo'], required: true },
      title: { type: 'string', minLength: 1, maxLength: 100, required: true },
      message: { type: 'string', maxLength: 500, required: true },
      actionUrl: { type: 'string', url: true, required: false },
      actionLabel: { type: 'string', maxLength: 30, required: false },
      isRead: { type: 'boolean', default: false },
      readAt: { type: 'timestamp', required: false },
      metadata: { type: 'object', additionalProperties: true, required: false },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true }
    },
    additionalProperties: true
  },

  // ========================================
  // COLECCIONES EXISTENTES - PLATAFORMA FORTA
  // ========================================

  usuarios: {
    type: 'object',
    properties: {
      usuario: { type: 'string', minLength: 1, maxLength: 100, required: true },
      nombre: { type: 'string', maxLength: 200, required: false },
      email: { type: 'string', email: true, required: false },
      rol: { type: 'string', enum: ['admin', 'coordinador', 'visor'], required: false, default: 'visor' },
      activo: { type: 'boolean', default: true },
      municipioAsignado: { type: 'number', integer: true, min: 1, max: 2500, required: false },
      permisos: {
        type: 'array',
        required: false,
        items: { type: 'string' }
      },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  municipios_info: {
    type: 'object',
    properties: {
      municipio: { type: 'string', minLength: 1, maxLength: 200, required: true },
      'numero de municipio': { type: 'number', integer: true, min: 1, max: 2500, required: true },
      coordinador_zona: { type: 'string', maxLength: 200, required: false },
      prioridad: { type: 'string', maxLength: 50, required: false },
      delegado: { type: 'string', maxLength: 200, required: false },
      distrito_local: { type: 'string', maxLength: 50, required: false },
      distrito_federal: { type: 'string', maxLength: 50, required: false },
      listado_nominal: { type: 'number', integer: true, min: 0, required: false },
      secciones: { type: 'number', integer: true, min: 0, required: false },
      rutas: { type: 'number', integer: true, min: 0, required: false },
      casillas: { type: 'number', integer: true, min: 0, required: false },
      total_ediles: { type: 'number', integer: true, min: 0, required: false },
      militantes: { type: 'number', integer: true, min: 0, required: false },
      consejero_estatal: { type: 'string', maxLength: 200, required: false },
      consejero_nacional: { type: 'string', maxLength: 200, required: false },
      estatus_estructura: { type: 'string', maxLength: 200, required: false },
      soldados: { type: 'number', integer: true, min: 0, required: false },
      meta_afiliados: { type: 'number', integer: true, min: 0, required: false },
      vigencia: { type: 'string', maxLength: 100, required: false },
      financiamiento: { type: 'string', maxLength: 100, required: false },
      ejercicio: { type: 'string', maxLength: 100, required: false },
      presidente_estructura: { type: 'string', maxLength: 200, required: false },
      presidente_genero: { type: 'string', maxLength: 1, required: false },
      presidente_telefono: { type: 'string', maxLength: 50, required: false },
      presidente_fecha_nacimiento: { type: 'timestamp', required: false },
      secretario_general: { type: 'string', maxLength: 200, required: false },
      secretario_genero: { type: 'string', maxLength: 1, required: false },
      secretario_telefono: { type: 'string', maxLength: 50, required: false },
      secretario_fecha_nacimiento: { type: 'timestamp', required: false },
      regidores_pan: { type: 'string', maxLength: 500, required: false },
      secciones_detalle: { type: 'string', maxLength: 5000, required: false },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  municipios_votaciones: {
    type: 'object',
    properties: {
      'numero de municipio': { type: 'number', integer: true, min: 1, max: 2500, required: true },
      // Datos de votación - campos dinámicos por elección
      // Se permite additionalProperties para flexibilidad en años/elecciones
      // Ejemplo: '2024_presidente': { votos: 100, porcentaje: 45.5 }
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },

  municipios_contactos: {
    type: 'object',
    properties: {
      'numero de municipio': { type: 'number', integer: true, min: 1, max: 2500, required: true },
      sindicos: {
        type: 'array',
        required: false,
        items: {
          type: 'object',
          properties: {
            nombre: { type: 'string', maxLength: 200, required: true },
            telefono: { type: 'string', maxLength: 50, required: false },
            email: { type: 'string', email: true, required: false }
          }
        }
      },
      regidores: {
        type: 'array',
        required: false,
        items: {
          type: 'object',
          properties: {
            nombre: { type: 'string', maxLength: 200, required: true },
            telefono: { type: 'string', maxLength: 50, required: false },
            email: { type: 'string', email: true, required: false }
          }
        }
      },
      // Sistema
      createdAt: { type: 'timestamp', required: true, readonly: true },
      updatedAt: { type: 'timestamp', required: true, readonly: true },
      createdBy: { type: 'string', required: true, readonly: true },
      updatedBy: { type: 'string', required: true, readonly: true }
    },
    additionalProperties: true
  },
    additionalProperties: true
  }
};

// Metadatos para UI (labels, help text, etc.)
export const FIELD_UI_META = {
  users: {
    displayName: { label: 'Nombre visible', type: 'text', help: 'Nombre que verán otros usuarios', critical: false },
    email: { label: 'Email', type: 'email', help: 'Cambio requiere verificación', critical: true },
    phone: { label: 'Teléfono', type: 'tel', help: 'Formato internacional', critical: false },
    age: { label: 'Edad', type: 'number', help: 'Opcional', critical: false },
    isActive: { label: 'Activo', type: 'boolean', help: 'Usuario puede acceder al sistema', critical: false },
    role: { label: 'Rol', type: 'select', help: 'Permisos en el sistema', critical: true },
    preferences: { label: 'Preferencias', type: 'object', help: 'Configuración de usuario', critical: false },
    addresses: { label: 'Direcciones', type: 'array', help: 'Direcciones de envío', critical: false },
    tags: { label: 'Etiquetas', type: 'array', help: 'Tags para segmentación', critical: false },
    metadata: { label: 'Metadatos', type: 'object', help: 'Datos internos', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  products: {
    name: { label: 'Nombre', type: 'text', help: 'Nombre del producto', critical: false },
    slug: { label: 'Slug URL', type: 'text', help: 'Identificador único para URLs', critical: true },
    description: { label: 'Descripción', type: 'textarea', help: 'Descripción completa', critical: false },
    shortDescription: { label: 'Descripción corta', type: 'textarea', help: 'Resumen para listados', critical: false },
    price: { label: 'Precio', type: 'number', help: 'Precio de venta', critical: false },
    compareAtPrice: { label: 'Precio tachado', type: 'number', help: 'Precio original para descuentos', critical: false },
    cost: { label: 'Costo', type: 'number', help: 'Costo interno', critical: true },
    currency: { label: 'Moneda', type: 'select', help: 'ISO 4217', critical: false },
    sku: { label: 'SKU', type: 'text', help: 'Código de inventario', critical: false },
    barcode: { label: 'Código de barras', type: 'text', help: 'EAN/UPC/ISBN', critical: false },
    trackInventory: { label: 'Controlar inventario', type: 'boolean', help: 'Descontar stock al vender', critical: false },
    inventoryQuantity: { label: 'Stock', type: 'number', help: 'Unidades disponibles', critical: false },
    lowStockThreshold: { label: 'Umbral stock bajo', type: 'number', help: 'Alerta cuando stock <= umbral', critical: false },
    allowBackorder: { label: 'Permitir pedido en espera', type: 'boolean', help: 'Vender sin stock', critical: false },
    weight: { label: 'Peso', type: 'number', help: 'En gramos', critical: false },
    dimensions: { label: 'Dimensiones', type: 'object', help: 'Largo x Ancho x Alto', critical: false },
    images: { label: 'Imágenes', type: 'array', help: 'URLs de imágenes', critical: false },
    categories: { label: 'Categorías', type: 'array', help: 'IDs de categorías', critical: false },
    tags: { label: 'Etiquetas', type: 'array', help: 'Tags para filtrado', critical: false },
    status: { label: 'Estado', type: 'select', help: 'Visibilidad del producto', critical: false },
    featured: { label: 'Destacado', type: 'boolean', help: 'Mostrar en homepage', critical: false },
    seo: { label: 'SEO', type: 'object', help: 'Optimización buscadores', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  orders: {
    orderNumber: { label: 'Número de orden', type: 'string', readonly: true, critical: true },
    userId: { label: 'Usuario', type: 'reference', help: 'Referencia al usuario', critical: true },
    userEmail: { label: 'Email usuario', type: 'email', help: 'Email al momento de la orden', critical: true },
    status: { label: 'Estado', type: 'select', help: 'Estado de la orden', critical: false },
    paymentStatus: { label: 'Estado pago', type: 'select', help: 'Estado del pago', critical: false },
    fulfillmentStatus: { label: 'Estado envío', type: 'select', help: 'Estado de cumplimiento', critical: false },
    items: { label: 'Productos', type: 'array', help: 'Líneas de la orden', critical: false },
    shippingAddress: { label: 'Dirección envío', type: 'object', help: 'Datos de envío', critical: false },
    billingAddress: { label: 'Dirección facturación', type: 'object', help: 'Datos de facturación', critical: false },
    subtotal: { label: 'Subtotal', type: 'number', help: 'Suma de productos', critical: true },
    shippingCost: { label: 'Envío', type: 'number', help: 'Costo de envío', critical: false },
    tax: { label: 'Impuestos', type: 'number', help: 'Impuestos aplicados', critical: true },
    discount: { label: 'Descuento', type: 'number', help: 'Descuento aplicado', critical: false },
    total: { label: 'Total', type: 'number', help: 'Total final', critical: true },
    currency: { label: 'Moneda', type: 'select', help: 'ISO 4217', critical: false },
    notes: { label: 'Notas', type: 'textarea', help: 'Notas internas', critical: false },
    tags: { label: 'Etiquetas', type: 'array', help: 'Tags para segmentación', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  categories: {
    name: { label: 'Nombre', type: 'text', help: 'Nombre de la categoría', critical: false },
    slug: { label: 'Slug URL', type: 'text', help: 'Identificador único', critical: true },
    description: { label: 'Descripción', type: 'textarea', help: 'Descripción opcional', critical: false },
    image: { label: 'Imagen', type: 'url', help: 'URL de imagen', critical: false },
    parentId: { label: 'Categoría padre', type: 'reference', help: 'Subcategoría de', critical: false },
    level: { label: 'Nivel', type: 'number', readonly: true, help: 'Profundidad en árbol', critical: false },
    sortOrder: { label: 'Orden', type: 'number', help: 'Orden de visualización', critical: false },
    isActive: { label: 'Activa', type: 'boolean', help: 'Visible en tienda', critical: false },
    seo: { label: 'SEO', type: 'object', help: 'Optimización buscadores', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  settings: {
    key: { label: 'Clave', type: 'string', readonly: true, critical: true },
    value: { label: 'Valor', type: 'json', help: 'Objeto JSON', critical: false },
    description: { label: 'Descripción', type: 'textarea', help: 'Para qué sirve esta config', critical: false },
    isPublic: { label: 'Público', type: 'boolean', help: 'Accesible desde frontend', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  notifications: {
    userId: { label: 'Usuario', type: 'reference', help: 'Destinatario', critical: true },
    type: { label: 'Tipo', type: 'select', help: 'Clasificación visual', critical: false },
    title: { label: 'Título', type: 'text', help: 'Título de la notificación', critical: false },
    message: { label: 'Mensaje', type: 'textarea', help: 'Contenido completo', critical: false },
    actionUrl: { label: 'URL acción', type: 'url', help: 'Link al hacer click', critical: false },
    actionLabel: { label: 'Texto botón', type: 'text', help: 'Texto del botón', critical: false },
    isRead: { label: 'Leída', type: 'boolean', help: 'Estado de lectura', critical: false },
    readAt: { label: 'Leída en', type: 'timestamp', help: 'Timestamp de lectura', critical: false },
    metadata: { label: 'Metadatos', type: 'object', help: 'Datos adicionales', critical: false },
    createdAt: { label: 'Creada', type: 'timestamp', readonly: true, critical: true }
  },

  // ========================================
  // COLECCIONES EXISTENTES - PLATAFORMA FORTA
  // ========================================

  usuarios: {
    usuario: { label: 'Usuario', type: 'text', help: 'Nombre de usuario / ID', critical: true },
    nombre: { label: 'Nombre completo', type: 'text', help: 'Nombre del coordinador', critical: false },
    email: { label: 'Email', type: 'email', help: 'Correo electrónico', critical: false },
    rol: { label: 'Rol', type: 'select', help: 'Permisos en el sistema', critical: true },
    activo: { label: 'Activo', type: 'boolean', help: 'Usuario puede acceder', critical: false },
    municipioAsignado: { label: 'Municipio asignado', type: 'number', help: 'Número de municipio', critical: false },
    permisos: { label: 'Permisos', type: 'array', help: 'Permisos adicionales', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  municipios_info: {
    municipio: { label: 'Municipio', type: 'text', help: 'Nombre del municipio', critical: false },
    'numero de municipio': { label: 'Número de municipio', type: 'number', help: 'Clave única (1-2500)', critical: true },
    coordinador_zona: { label: 'Coordinador de zona', type: 'text', help: 'Nombre del coordinador', critical: false },
    prioridad: { label: 'Prioridad', type: 'text', help: 'Prioridad del municipio', critical: false },
    delegado: { label: 'Delegado', type: 'text', help: 'Delegado asignado', critical: false },
    distrito_local: { label: 'Distrito local', type: 'text', help: 'Distrito local electoral', critical: false },
    distrito_federal: { label: 'Distrito federal', type: 'text', help: 'Distrito federal electoral', critical: false },
    listado_nominal: { label: 'Listado nominal', type: 'number', help: 'Votantes en listado nominal', critical: false },
    secciones: { label: 'Secciones', type: 'number', help: 'Número de secciones electorales', critical: false },
    rutas: { label: 'Rutas', type: 'number', help: 'Número de rutas', critical: false },
    casillas: { label: 'Casillas', type: 'number', help: 'Número de casillas', critical: false },
    total_ediles: { label: 'Total de ediles', type: 'number', help: 'Total de ediles en el municipio', critical: false },
    militantes: { label: 'Militantes', type: 'number', help: 'Número de militantes', critical: false },
    consejero_estatal: { label: 'Consejero estatal', type: 'text', help: 'Nombre del consejero estatal', critical: false },
    consejero_nacional: { label: 'Consejero nacional', type: 'text', help: 'Nombre del consejero nacional', critical: false },
    estatus_estructura: { label: 'Estatus de estructura', type: 'text', help: 'CDM, DM, CO, Sin estructura', critical: false },
    soldados: { label: 'Meta soldados dic (2026)', type: 'number', help: 'Meta de soldados para 2026', critical: false },
    meta_afiliados: { label: 'Meta afiliados dic (2026)', type: 'number', help: 'Meta de afiliados para 2026', critical: false },
    vigencia: { label: 'Vigencia', type: 'text', help: 'Vigencia de la estructura', critical: false },
    financiamiento: { label: 'Financiamiento', type: 'text', help: 'Información de financiamiento', critical: false },
    ejercicio: { label: 'Ejercicio', type: 'text', help: 'Ejercicio fiscal', critical: false },
    presidente_estructura: { label: 'Presidente de estructura', type: 'text', help: 'Nombre del presidente', critical: false },
    presidente_genero: { label: 'Género presidente', type: 'text', help: 'F/M', critical: false },
    presidente_telefono: { label: 'Tel. presidente', type: 'tel', help: 'Teléfono del presidente', critical: false },
    presidente_fecha_nacimiento: { label: 'Fecha nac. presidente', type: 'timestamp', help: 'Fecha de nacimiento', critical: false },
    secretario_general: { label: 'Secretario general', type: 'text', help: 'Nombre del secretario', critical: false },
    secretario_genero: { label: 'Género secretario', type: 'text', help: 'F/M', critical: false },
    secretario_telefono: { label: 'Tel. secretario', type: 'tel', help: 'Teléfono del secretario', critical: false },
    secretario_fecha_nacimiento: { label: 'Fecha nac. secretario', type: 'timestamp', help: 'Fecha de nacimiento', critical: false },
    regidores_pan: { label: 'Regidores PAN 2025', type: 'text', help: 'Candidatos PAN 2025', critical: false },
    secciones_detalle: { label: 'Localidades/Secciones', type: 'textarea', help: 'Detalle de localidades', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  municipios_votaciones: {
    'numero de municipio': { label: 'Número de municipio', type: 'number', help: 'Clave única', critical: true },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  },

  municipios_contactos: {
    'numero de municipio': { label: 'Número de municipio', type: 'number', help: 'Clave única', critical: true },
    sindicos: { label: 'Síndicos', type: 'array', help: 'Lista de síndicos (nombre, teléfono, email)', critical: false },
    regidores: { label: 'Regidores', type: 'array', help: 'Lista de regidores (nombre, teléfono, email)', critical: false },
    createdAt: { label: 'Creado', type: 'timestamp', readonly: true, critical: true },
    updatedAt: { label: 'Actualizado', type: 'timestamp', readonly: true, critical: true },
    createdBy: { label: 'Creado por', type: 'string', readonly: true, critical: true },
    updatedBy: { label: 'Actualizado por', type: 'string', readonly: true, critical: true }
  }
};

// Obtener esquema para una colección
export function getSchema(collectionName) {
  return COLLECTION_SCHEMAS[collectionName] || null;
}

// Obtener metadatos UI para una colección
export function getFieldMeta(collectionName, fieldPath) {
  const meta = FIELD_UI_META[collectionName];
  if (!meta) return null;

  // Soporte para nested paths (ej: preferences.theme)
  const parts = fieldPath.split('.');
  let current = meta;
  for (const part of parts) {
    if (current && current[part]) {
      current = current[part];
    } else {
      return null;
    }
  }
  return current;
}

// Verificar si un campo es de solo lectura
export function isReadonlyField(collectionName, fieldPath) {
  const schema = getSchema(collectionName);
  if (!schema || schema.type !== 'object' || !schema.properties) return false;

  const parts = fieldPath.split('.');
  let current = schema.properties;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) return false;

    if (i === parts.length - 1) {
      return current[part].readonly === true;
    }

    if (current[part].type === 'object' && current[part].properties) {
      current = current[part].properties;
    } else if (current[part].type === 'array' && current[part].items && current[part].items.type === 'object' && current[part].items.properties) {
      current = current[part].items.properties;
    } else {
      return false;
    }
  }
  return false;
}

// Verificar si un campo es crítico (requiere aprobación)
export function isCriticalField(collectionName, fieldPath) {
  const meta = getFieldMeta(collectionName, fieldPath);
  return meta?.critical === true;
}

// Obtener tipo de campo para UI
export function getFieldUIType(collectionName, fieldPath) {
  const meta = getFieldMeta(collectionName, fieldPath);
  if (meta?.type) return meta.type;

  // Inferir del esquema
  const schema = getSchema(collectionName);
  if (!schema || schema.type !== 'object' || !schema.properties) return 'text';

  const parts = fieldPath.split('.');
  let current = schema.properties;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) return 'text';

    if (i === parts.length - 1) {
      const prop = current[part];
      switch (prop.type) {
        case 'string': return prop.enum ? 'select' : (prop.email ? 'email' : (prop.url ? 'url' : (prop.pattern ? 'text' : 'text')));
        case 'number': return 'number';
        case 'boolean': return 'boolean';
        case 'array': return 'array';
        case 'object': return 'object';
        case 'timestamp': return 'timestamp';
        case 'reference': return 'reference';
        default: return 'text';
      }
    }

    if (current[part].type === 'object' && current[part].properties) {
      current = current[part].properties;
    } else if (current[part].type === 'array' && current[part].items && current[part].items.type === 'object' && current[part].items.properties) {
      current = current[part].items.properties;
    } else {
      return 'text';
    }
  }
  return 'text';
}

// Obtener opciones para campos select/enum
export function getFieldOptions(collectionName, fieldPath) {
  const schema = getSchema(collectionName);
  if (!schema || schema.type !== 'object' || !schema.properties) return null;

  const parts = fieldPath.split('.');
  let current = schema.properties;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!current[part]) return null;

    if (i === parts.length - 1) {
      return current[part].enum || null;
    }

    if (current[part].type === 'object' && current[part].properties) {
      current = current[part].properties;
    } else if (current[part].type === 'array' && current[part].items && current[part].items.type === 'object' && current[part].items.properties) {
      current = current[part].items.properties;
    } else {
      return null;
    }
  }
  return null;
}

// Validar documento completo
export function validateDocument(collectionName, docData) {
  const schema = getSchema(collectionName);
  if (!schema) return { valid: true, errors: {} };
  return validateObject(docData, schema);
}