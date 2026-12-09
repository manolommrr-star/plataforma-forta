# Propuesta Técnica: Herramienta de Administración de Datos para Firebase

## 1. Resumen Ejecutivo

Desarrollo de una herramienta de administración de datos para Firebase que permita la edición rápida y segura de valores y campos específicos sin alterar el esquema ni la estructura de datos existente, garantizando la integridad y consistencia de la información en todo momento.

---

## 2. Objetivos Principales

| Objetivo | Descripción |
|----------|-------------|
| **Edición granular** | Modificar campos/valores individuales sin afectar documentos completos |
| **Preservación de esquema** | No permitir cambios en la estructura (tipos, campos requeridos, índices) |
| **Integridad de datos** | Validaciones automáticas antes de persistir cambios |
| **Auditoría completa** | Registro inmutable de todas las operaciones realizadas |
| **Seguridad robusta** | Control de acceso basado en roles (RBAC) y aprobación de cambios críticos |

---

## 3. Arquitectura del Sistema

### 3.1 Componentes Principales

```
┌─────────────────────────────────────────────────────────────────┐
│                      CLIENTE WEB (React/Vue)                    │
├─────────────────────────────────────────────────────────────────┤
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐           │
│  │  Explorador  │  │   Editor     │  │  Historial   │           │
│  │  de Colec.   │  │  de Campos   │  │  de Cambios  │           │
│  └──────────────┘  └──────────────┘  └──────────────┘           │
└─────────────────────────────────────────────────────────────────┘
                              │
                    ┌─────────▼─────────┐
                    │   API GATEWAY     │
                    │  (Cloud Functions│
                    │   / Express)      │
                    └─────────┬─────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        ▼                     ▼                     ▼
┌───────────────┐    ┌───────────────┐    ┌───────────────┐
│  VALIDACIÓN   │    │  AUTORIZACIÓN │    │  AUDITORÍA    │
│  (Schemas)    │    │  (RBAC/Custom)│    │  (Firestore)  │
└───────────────┘    └───────────────┘    └───────────────┘
        │                     │                     │
        └─────────────────────┼─────────────────────┘
                              ▼
                    ┌───────────────────┐
                    │  FIRESTORE DATABASE│
                    └───────────────────┘
```

### 3.2 Flujo de Edición Segura

```
Usuario solicita edición
        │
        ▼
┌───────────────────┐
│ Verificar permisos │──► DENEGADO → Error 403
└───────────────────┘
        │ PERMITIDO
        ▼
┌───────────────────┐
│ Cargar esquema    │──► Validar existencia de campo
│ (definición TS/   │     y tipo de dato esperado
│  JSON Schema)     │
└───────────────────┘
        │
        ▼
┌───────────────────┐
│ Validar valor     │──► INVÁLIDO → Error detalle validación
│ contra esquema    │
└───────────────────┘
        │ VÁLIDO
        ▼
┌───────────────────┐
│ ¿Campo crítico?   │──► SÍ → Requerir aprobación (workflow)
└───────────────────┘
        │ NO
        ▼
┌───────────────────┐
│ Transacción       │
│ atómica Firestore │
└───────────────────┘
        │
        ▼
┌───────────────────┐
│ Registrar en      │
│ auditoría         │
└───────────────────┘
        │
        ▼
    ÉXITO
```

---

## 4. Interfaz de Usuario - Recomendaciones

### 4.1 Pantallas Principales

#### A. Dashboard / Explorador de Colecciones
- **Vista de árbol** navegable: Proyecto → Base de datos → Colecciones → Documentos
- **Filtros avanzados**: Por campo, valor, rango de fechas, tamaño
- **Paginación inteligente**: Carga progresiva (cursor-based) para colecciones grandes
- **Indicadores visuales**: 
  - 🔒 Campos de solo lectura (system fields)
  - ⚠️ Campos críticos (requieren aprobación)
  - ✏️ Campos editables
  - 🔗 Campos de referencia (subcolecciones)

#### B. Editor de Valores (Modal/Inline)
```
┌─────────────────────────────────────────────┐
│  Editar: users/{userId}/profile.displayName │
├─────────────────────────────────────────────┤
│  Tipo: string                               │
│  Requerido: Sí                              │
│  Longitud máx: 50 caracteres                │
│  Patrón: ^[a-zA-Z0-9_\s-]+$                 │
├─────────────────────────────────────────────┤
│  Valor actual: "Juan Pérez"                 │
│  ─────────────────────────────────────────  │
│  Nuevo valor: [____________________]        │
│  ✓ Validación en tiempo real                │
├─────────────────────────────────────────────┤
│  [Cancelar]          [Guardar Cambios]      │
└─────────────────────────────────────────────┘
```

#### C. Editor en Massa (Bulk Edit)
- Selección múltiple con checkboxes
- Operaciones permitidas: `set`, `increment`, `deleteField`, `arrayUnion`, `arrayRemove`
- Vista previa de cambios (diff) antes de confirmar
- Límite configurable (ej. máx 500 docs/operación)

#### D. Historial de Cambios / Auditoría
- Timeline vertical con filtros: usuario, colección, tipo de operación, fecha
- Detalle expandible: valor anterior → valor nuevo, metadatos (IP, user-agent)
- Botón "Revertir" para cambios propios (si política lo permite)
- Exportación a CSV/JSON para compliance

### 4.2 Principios UX Clave

| Principio | Implementación |
|-----------|----------------|
| **Feedback inmediato** | Validación on-blur + on-change, indicadores de carga |
| **Prevención de errores** | Confirmación doble para eliminaciones, campos críticos |
| **Visibilidad de estado** | Badges de estado: `Pendiente`, `Aprobado`, `Rechazado`, `Aplicado` |
| **Accesibilidad** | ARIA labels, navegación por teclado, contraste WCAG AA |
| **Responsive** | Layout adaptativo: sidebar colapsable en móvil |

---

## 5. Métodos de Validación de Datos

### 5.1 Estrategia Multi-Capa

```
┌────────────────────────────────────────────────────────────┐
│                    CAPA 1: CLIENTE                         │
│  - Validación instantánea (regex, tipos, rangos)           │
│  - Feedback visual en campo (verde/rojo)                   │
│  - Deshabilitar botón guardar si inválido                  │
└────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌────────────────────────────────────────────────────────────┐
│                    CAPA 2: API GATEWAY                     │
│  - Validación de esquema completa (JSON Schema / Zod)      │
│  - Sanitización de entrada (XSS, injection)                │
│  - Rate limiting por usuario/IP                            │
└────────────────────────────────────────────────────────────┘
                              │
                              ▼
┌────────────────────────────────────────────────────────────┐
│                    CAPA 3: FIRESTORE RULES                 │
│  - Reglas de seguridad nativas (última línea defensa)      │
│  - Validación de tipos, tamaños, referencias               │
│  - Bloqueo de escritura si no cumple reglas                │
└────────────────────────────────────────────────────────────┘
```

### 5.2 Definición de Esquemas (Source of Truth)

```typescript
// schemas/users.ts - Single source of truth
export const UserProfileSchema = z.object({
  displayName: z.string()
    .min(1, "Nombre requerido")
    .max(50, "Máximo 50 caracteres")
    .regex(/^[a-zA-Z0-9_\s-]+$/, "Solo alfanuméricos, espacios, _ y -"),
  
  email: z.string().email("Email inválido"),
  
  age: z.number()
    .int("Debe ser entero")
    .min(0, "Edad no puede ser negativa")
    .max(150, "Edad inválida")
    .optional(),
  
  preferences: z.object({
    theme: z.enum(["light", "dark", "system"]),
    notifications: z.boolean(),
    language: z.string().length(2).optional(),
  }).optional(),
  
  // Campos de solo lectura (sistema)
  createdAt: z.string().datetime().readonly(),
  updatedAt: z.string().datetime().readonly(),
  createdBy: z.string().readonly(),
});

// Metadatos para UI
export const UserProfileUIMeta = {
  displayName: { 
    label: "Nombre visible", 
    type: "text", 
    critical: false,
    helpText: "Nombre que verán otros usuarios"
  },
  email: { 
    label: "Email", 
    type: "email", 
    critical: true, // Requiere aprobación
    helpText: "Cambio requiere verificación"
  },
  age: { 
    label: "Edad", 
    type: "number", 
    critical: false 
  },
  preferences: { 
    label: "Preferencias", 
    type: "object", 
    critical: false,
    fields: { /* nested meta */ }
  },
  createdAt: { 
    label: "Creado", 
    type: "datetime", 
    readonly: true,
    critical: true 
  },
};
```

### 5.3 Tipos de Validación Soportados

| Tipo | Validaciones Disponibles |
|------|-------------------------|
| **string** | min/max length, regex, enum, email, URL, UUID, ISO date |
| **number** | min/max, integer, multipleOf, finite |
| **boolean** | - |
| **array** | min/max items, uniqueItems, items schema |
| **object** | required fields, additionalProperties, nested schema |
| **reference** | valid collection, document exists, permissions |
| **timestamp** | before/after date, relative ranges |

### 5.4 Validaciones Cross-Field (Reglas de Negocio)

```typescript
// Ejemplo: Validación condicional
const BusinessRules = z.object({
  subscriptionTier: z.enum(["free", "pro", "enterprise"]),
  maxProjects: z.number().int().positive(),
}).refine(data => {
  const limits = { free: 3, pro: 25, enterprise: 999 };
  return data.maxProjects <= limits[data.subscriptionTier];
}, {
  message: "Límite de proyectos excede el permitido para el tier",
  path: ["maxProjects"]
});
```

---

## 6. Medidas de Seguridad

### 6.1 Control de Acceso (RBAC)

```typescript
// roles.ts
export enum Permission {
  READ = "read",
  WRITE = "write",
  DELETE = "delete",
  APPROVE = "approve",
  ADMIN = "admin",
  AUDIT = "audit",
}

export const RolePermissions: Record<string, Permission[]> = {
  viewer: [Permission.READ],
  editor: [Permission.READ, Permission.WRITE],
  seniorEditor: [Permission.READ, Permission.WRITE, Permission.DELETE],
  approver: [Permission.READ, Permission.WRITE, Permission.APPROVE],
  admin: Object.values(Permission),
  auditor: [Permission.READ, Permission.AUDIT],
};

// Asignación por colección
export const CollectionPermissions = {
  users: {
    viewer: [Permission.READ],
    editor: [Permission.READ, Permission.WRITE], // Solo campos no críticos
    admin: Object.values(Permission),
  },
  billing: {
    viewer: [],
    editor: [Permission.READ],
    admin: Object.values(Permission),
  },
  systemConfig: {
    admin: [Permission.READ, Permission.WRITE, Permission.APPROVE],
  },
};
```

### 6.2 Flujo de Aprobación para Cambios Críticos

```
Editor solicita cambio en campo crítico
              │
              ▼
    ┌─────────────────┐
    │ Crear solicitud │
    │ de aprobación   │
    │ (estado: pending)│
    └─────────────────┘
              │
              ▼
    ┌─────────────────┐
    │ Notificar       │
    │ aprobadores     │
    │ (email/push)    │
    └─────────────────┘
              │
    ┌─────────┴─────────┐
    ▼                   ▼
┌─────────┐        ┌─────────┐
│ Aprobar │        │ Rechazar│
└─────────┘        └─────────┘
    │                   │
    ▼                   ▼
┌─────────────────────────────────┐
│ Aplicar cambio + Auditar        │
│ Notificar solicitante           │
└─────────────────────────────────┘
```

### 6.3 Protección contra Corrupción de Datos

| Medida | Implementación |
|--------|----------------|
| **Transacciones atómicas** | `runTransaction` para escrituras multi-documento |
| **Validación de esquema obligatoria** | Rechazo en Cloud Functions si no pasa Zod/JSON Schema |
| **Campos de solo lectura** | `createdAt`, `createdBy`, `id` marcados `readonly` en esquema |
| **Referencias íntegras** | Verificar existencia de docs referenciados antes de escribir |
| **Límites de escritura** | Max 100 escrituras/segundo por usuario (configurable) |
| **Backup automático** | Export programado a Cloud Storage (diario/semanal) |
| **Point-in-time recovery** | Habilitar PITR en Firestore (retención 7 días) |

### 6.4 Auditoría Inmutable

```typescript
// Estructura de registro de auditoría
interface AuditLog {
  id: string;                    // Auto-generated
  timestamp: Timestamp;          // Server timestamp
  userId: string;                // UID del usuario autenticado
  userEmail: string;             // Email para legibilidad
  userRole: string;              // Rol en momento de la acción
  action: "create" | "update" | "delete" | "bulk_update";
  collection: string;            // Colección afectada
  documentId: string;            // Documento afectado
  fieldPath?: string;            // Campo específico (si aplica)
  previousValue: any;            // Valor anterior (null si create)
  newValue: any;                 // Nuevo valor (null si delete)
  metadata: {
    ip?: string;
    userAgent?: string;
    sessionId?: string;
    approvalRequestId?: string;  // Si requirió aprobación
    batchId?: string;            // Si fue operación en lote
  };
  // Hash de integridad (SHA-256 del contenido)
  integrityHash: string;
}
```

**Reglas de seguridad para auditoría:**
- Solo `admin` y `auditor` pueden LEER
- **Nadie** puede ESCRIBIR/ELIMINAR (solo Cloud Functions del sistema)
- Retención mínima: 1 año (configurable por compliance)

### 6.5 Medidas Adicionales

| Área | Medida |
|------|--------|
| **Autenticación** | Firebase Auth obligatorio, MFA para roles admin/approver |
| **Sesiones** | Timeout 30 min inactividad, refresh token rotation |
| **Red** | Solo acceso via HTTPS, CSP headers estrictos |
| **Dependencias** | Audit npm (`npm audit`), Dependabot alerts, lockfile |
| **Secrets** | Variables de entorno en Secret Manager, nunca en código |

---

## 7. Stack Tecnológico Recomendado

| Capa | Tecnología | Justificación |
|------|------------|---------------|
| **Frontend** | React 18 + TypeScript + Vite | Ecosistema maduro, tipado estricto |
| **UI Library** | Radix UI + Tailwind CSS | Accesible, personalizable, sin runtime pesado |
| **State** | TanStack Query + Zustand | Server state + client state separados |
| **Validación** | Zod (esquemas) + React Hook Form | Type-safe, inferencia TS automática |
| **Backend** | Cloud Functions (Node.js 20) / Cloud Run | Serverless, escala automática, integración nativa |
| **API** | tRPC o GraphQL (Apollo) | Tipos end-to-end, validación automática |
| **Auth** | Firebase Auth + Custom Claims | RBAC nativo, tokens JWT verificables |
| **Database** | Firestore (Native mode) | Tiempo real, escalabilidad, seguridad granular |
| **Monitoring** | Cloud Logging + Cloud Monitoring + Sentry | Observabilidad completa |

---

## 8. Plan de Implementación por Fases

### Fase 1: MVP (4-6 semanas)
- [ ] Autenticación + RBAC básico (viewer/editor/admin)
- [ ] Explorador de colecciones con paginación
- [ ] Editor inline para campos simples (string, number, boolean)
- [ ] Validación Zod cliente + servidor
- [ ] Auditoría básica (create/update/delete)
- [ ] Tests unitarios + E2E (Cypress/Playwright)

### Fase 2: Funcionalidades Avanzadas (3-4 semanas)
- [ ] Editor de objetos anidados y arrays
- [ ] Referencias (subcolecciones, documentos relacionados)
- [ ] Flujo de aprobación para campos críticos
- [ ] Bulk edit con vista previa diff
- [ ] Filtros avanzados y búsqueda full-text
- [ ] Exportación de auditoría (CSV/JSON)

### Fase 3: Enterprise (2-3 semanas)
- [ ] PITR integration + restore UI
- [ ] Políticas de retención configurables
- [ ] Webhooks para cambios externos
- [ ] API pública documentada (OpenAPI)
- [ ] Multi-proyecto / multi-entorno
- [ ] SSO (SAML/OIDC) integration

---

## 9. Consideraciones de Rendimiento

| Escenario | Solución |
|-----------|----------|
| Colecciones > 100k docs | Cursor-based pagination, índices compuestos |
| Lecturas frecuentes | Cache TanStack Query (staleTime: 30s), Firestore bundles |
| Escrituras en lote | `WriteBatch` (500 ops), paralelización controlada |
| Validación compleja | Compilar esquemas a código (Zod -> JSON Schema) |
| Tiempo real opcional | `onSnapshot` solo en vista detalle, no en lista |

---

## 10. Riesgos y Mitigaciones

| Riesgo | Probabilidad | Impacto | Mitigación |
|--------|--------------|---------|------------|
| Borrado accidental masivo | Media | Crítico | Confirmación doble, soft-delete, PITR |
| Corrupción por bug validación | Baja | Alto | Tests exhaustivos, schema-as-code, staging |
| Escalada de privilegios | Baja | Crítico | Custom claims + Firestore rules + auditoría |
| Pérdida de datos por conflicto | Media | Alto | Transacciones, versionado optimista (timestamp) |
| Fuga de datos sensibles | Baja | Crítico | Field-level security, encriptación en tránsito/reposo |

---

## 11. Métricas de Éxito (KPIs)

| Métrica | Objetivo |
|---------|----------|
| Tiempo medio edición campo | < 10 segundos |
| Tasa de errores de validación | < 1% |
| Tiempo respuesta API (p95) | < 200ms |
| Disponibilidad | 99.9% |
| Cambios revertidos por error | < 0.1% |
| Cobertura tests | > 80% |

---

## 12. Conclusión

Esta propuesta define una arquitectura robusta, segura y escalable para una herramienta de administración de datos Firebase. Los pilares fundamentales son:

1. **Validación en capas** (cliente → API → base de datos)
2. **Esquema como única fuente de verdad** (TypeScript/Zod)
3. **RBAC granular + aprobación para campos críticos**
4. **Auditoría inmutable e inmutable**
5. **UX orientada a prevención de errores**

La implementación por fases permite entregar valor temprano mientras se construye hacia una solución enterprise completa.

---

*Documento versión 1.0 - Para revisión técnica*