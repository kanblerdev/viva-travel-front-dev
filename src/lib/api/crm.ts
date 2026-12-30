"use client";

import { getIdToken } from "@/lib/firebase/client";
import { apiDownload, apiRequest, apiUpload, type Paginated } from "./client";
import type {
  Channel,
  ClientStatus,
  CommissionMode,
  ConversationStatus,
  DeliveryStatus,
  HsmCategory,
  MessageDirection,
  MessageType,
  FileType,
  PaymentKind,
  PaymentStatus,
  PipelineStageCode,
  QuoteStatus,
  QuoteType,
  SaleStatus,
  LossReasonScope,
  ServiceType,
  SourceChannel,
  SupplierType,
  UserRole,
} from "@/lib/domain/enums";

/* ──────────────────────────────── Tipos ───────────────────────────────────── */

export type PipelineStage = {
  id: string;
  code: PipelineStageCode;
  name: string;
  order: number;
  isTerminal: boolean;
};

export type Tag = {
  id: string;
  name: string;
  description: string | null;
  status: "active" | "inactive";
  usageCount: number;
};

/**
 * Motivo de pérdida del catálogo · HU-CLI-05.
 *
 * `code` es inmutable y es lo que agrupan los reportes; `name` es la etiqueta
 * visible, que un Administrador puede renombrar desde el backoffice.
 */
export type LossReason = {
  id: string;
  code: string;
  name: string;
  /** A qué se aplica: descarte de expediente o cierre de cotización. */
  scope: LossReasonScope;
  order: number;
  status: "active" | "inactive";
  usageCount: number;
};

export type TeamMember = {
  id: string;
  fullName: string;
  initials: string;
  role: UserRole;
};

/* ── Reportes · HU-REP-01 a HU-REP-06 ──────────────────────────────────────── */

export type ReportPeriod = { from: string; to: string };

export type ReportFilters = {
  from?: string;
  to?: string;
  advisorId?: string;
  /** Sucursal de ORIGEN del cliente · HU-REP-09. */
  branchId?: string;
  groupBy?: "destination" | "agency" | "advisor";
};

/** Una fila del desglose de utilidad: un destino, una agencia o un asesor. */
export type UtilityRow = {
  key: string | null;
  label: string;
  salesCount: number;
  revenue: string;
  utility: string;
  /** Utilidad ÷ vendido. `null` si no hubo ventas (DM-08: no hay costo). */
  marginPercent: number | null;
};

export type UtilityReport = {
  period: ReportPeriod;
  /** `null` = toda la agencia. Un Asesor siempre recibe el suyo (DM-19). */
  advisorId: string | null;
  totals: {
    salesCount: number;
    revenue: string;
    managementCommission: string;
    agencyCommission: string;
    utility: string;
    marginPercent: number | null;
  };
  groupBy: NonNullable<ReportFilters["groupBy"]>;
  breakdown: UtilityRow[];
};

export type PerformanceRow = {
  advisor: { id: string; fullName: string; role: UserRole; status: string };
  quotesSent: number;
  salesCount: number;
  revenue: string;
  utility: string;
  marginPercent: number | null;
  /** Fracción 0–1. Puede pasar de 1 (DM-03). */
  closeRate: number | null;
  /** Lo vendido en el período equivalente anterior y su variación (HU-DAS-08). */
  previousRevenue: string;
  revenueDeltaPercent: number | null;
  /** Cotizaciones enviadas vigentes, a hoy (DV-12). */
  expectedCount: number;
  expectedAmount: string;
  /** Saldo en la calle, a hoy, y su tramo más viejo (DV-13). */
  receivableBalance: string;
  receivableOldestBucket: ReceivableBucket | null;
};

export type PerformanceReport = {
  period: ReportPeriod;
  previousPeriod: ReportPeriod;
  rows: PerformanceRow[];
};

/* ── Reportería II · HU-REP-07 a HU-REP-12 ─────────────────────────────────── */

export type ReceivableBucket =
  | "current"
  | "due_1_30"
  | "due_31_60"
  | "due_61_plus"
  | "no_due_date";

export type ExpectedReport = {
  asOf: string;
  totals: { count: number; amount: string };
  /** Vigencias que vencen dentro de la ventana: la llamada de esta semana. */
  expiringSoon: { days: number; count: number; amount: string };
  byAdvisor: { id: string; name: string; count: number; amount: string }[];
  byBranch: { branchId: string | null; name: string | null; count: number; amount: string }[];
};

export type ReceivablesReport = {
  asOf: string;
  totals: { count: number; balance: string };
  buckets: { bucket: ReceivableBucket; count: number; balance: string }[];
  byAdvisor: {
    id: string;
    name: string;
    balance: string;
    oldestBucket: ReceivableBucket | null;
  }[];
  byBranch: { branchId: string | null; name: string | null; count: number; balance: string }[];
  rows: {
    saleId: string;
    code: string;
    clientName: string | null;
    advisorId: string | null;
    branchId: string | null;
    dueDate: string | null;
    balance: string;
    bucket: ReceivableBucket;
  }[];
};

export type BranchSalesReport = {
  period: ReportPeriod;
  rows: {
    branchId: string | null;
    branchName: string | null;
    count: number;
    totalAmount: string;
    collectedAmount: string;
    utility: string;
    marginPercent: number | null;
  }[];
};

export type TrendReport = {
  months: {
    month: string;
    salesCount: number;
    revenue: string;
    utility: string;
    quotesSent: number;
    closeRate: number | null;
  }[];
  caveat: string;
};

export type FunnelReport = {
  period: ReportPeriod;
  /**
   * En el orden del tablero, y ACUMULADO: `count` es cuántos alcanzaron la
   * etapa, no cuántos están parados en ella. Contando la ocupación actual la
   * serie no decrece y el porcentaje entre pasos no significa nada.
   */
  stages: { code: PipelineStageCode; name: string; count: number; current: number }[];
  /** La fuga. No es un escalón del embudo: se sale de él. */
  lost: number;
  lostReasons: { id: string | null; code: string | null; name: string; count: number }[];
  stageNames: Record<string, string>;
};

export type ChannelsReport = {
  period: ReportPeriod;
  sales: { channel: string; count: number; revenue: string }[];
  conversations: { channel: Channel; conversations: number; messages: number }[];
};

export type ReportCatalogItem = { kind: string; label: string; description: string };

export type ClientSummary = {
  id: string;
  fullName: string;
  initials: string;
  sourceChannel: SourceChannel;
  pipelineStageId: string;
  status: ClientStatus;
  primaryPhone: string | null;
  primaryEmail: string | null;
  destinations: string[];
  /** Decimal128 serializado. Nunca operar con él como número. */
  estimatedValue: string | null;
  tagIds: string[];
  advisor: { id: string; fullName: string; initials: string } | null;
  /** Sucursal de origen. `null` en prospectos de Meta aún sin asignarla. */
  branch: { id: string; name: string | null } | null;
  /** Referencia al catálogo. Ya no es texto concatenado con la nota. */
  lostReason: { id: string; code: string | null; name: string | null } | null;
  /** Detalle libre de ese descarte en particular. */
  lostReasonNote: string | null;
  /** Cuándo volvió al flujo activo. Reactivar ya no borra el motivo. */
  reactivatedAt: string | null;
  /** Última vez que alguien habló con el cliente. No la mueve editar la ficha. */
  lastContactAt: string | null;
  /** Próxima acción comprometida por el asesor. No dispara recordatorios. */
  nextFollowUpAt: string | null;
  updatedAt: string;
  /**
   * Posibles duplicados · HU-CLI-10. Solo lo trae el listado; en las demás
   * respuestas no viaja y se lee como cero.
   */
  duplicateCount?: number;
};

/** Por qué se sugiere que dos expedientes son la misma persona. */
export type DuplicateReason = "phone" | "email" | "name";

export const DUPLICATE_REASON_LABEL: Record<DuplicateReason, string> = {
  phone: "mismo teléfono",
  email: "mismo correo",
  name: "mismo nombre",
};

export type DuplicateMatch = { client: ClientSummary; reasons: DuplicateReason[] };

export type ClientIdentity = {
  channel: "whatsapp" | "messenger" | "instagram";
  externalId: string;
  username: string | null;
  displayName: string | null;
  isPrimary: boolean;
};

export type ClientDetail = ClientSummary & {
  normalizedName: string;
  identities: ClientIdentity[];
  travelPreferences: {
    destinations: string[];
    interests: string[];
    notes: string | null;
  };
  internalNotes: string | null;
  mergedIntoClientId: string | null;
  createdAt: string;
};

export type ActivityEvent = {
  id: string;
  action: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  occurredAt: string;
  actor: string;
};

/**
 * Columnas ordenables de la vista de lista · HU-CLI-08.
 *
 * Son las que el backend acepta y esta tabla dibuja. Responsable y Etapa no
 * están: se resuelven mejor con el filtro de asesor y con el Kanban.
 */
export const CLIENT_SORT_FIELDS = ["name", "channel", "value", "contact"] as const;
export type ClientSortField = (typeof CLIENT_SORT_FIELDS)[number];
export type ClientSort = { by: ClientSortField; dir: "asc" | "desc" };

export type ClientFilters = {
  search?: string;
  advisorId?: string;
  channel?: SourceChannel;
  tagId?: string;
  destination?: string;
  pipelineStageId?: string;
  /**
   * Sin contacto hace tantos días o más · HU-CLI-06.
   *
   * Incluye a los que nunca se contactaron, que es lo que lo distingue de un
   * rango por fecha de último contacto.
   */
  staleDays?: number;
  /** Seguimientos comprometidos hasta esta fecha, inclusive. Fecha ISO. */
  followUpUntil?: string;
  sortBy?: ClientSortField;
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type CreateClientInput = {
  fullName: string;
  primaryPhone?: string;
  primaryEmail?: string;
  sourceChannel: SourceChannel;
  /** Sucursal de origen · obligatoria en el alta manual. */
  branchId: string;
  assignedAdvisorId?: string;
  tagIds?: string[];
  travelPreferences?: { destinations?: string[]; interests?: string[]; notes?: string };
  internalNotes?: string;
  estimatedValue?: string;
};

/**
 * Edición del expediente · HU-EXP-02.
 *
 * Vaciar un campo se pide con `null`, no con `""`: la cadena vacía no pasa la
 * validación de correo del backend. Lo que no se manda, no se toca — el canal de
 * origen, la etapa y el responsable ni siquiera están acá porque tienen sus
 * propias reglas y endpoints.
 */
export type UpdateClientInput = {
  fullName?: string;
  primaryPhone?: string | null;
  primaryEmail?: string | null;
  /** Se puede corregir, nunca vaciar: el dashboard tabula por ella. */
  branchId?: string;
  tagIds?: string[];
  travelPreferences?: {
    destinations?: string[];
    interests?: string[];
    notes?: string | null;
    /**
   * `updatedAt` que la pantalla leyó al empezar a editar · `D5`.
   *
   * Si el expediente cambió desde entonces, el backend responde 409 en vez de
   * pisar el trabajo de la otra persona.
   */
  expectedUpdatedAt?: string;
};
  internalNotes?: string | null;
  estimatedValue?: string | null;
};

/* ────────────────────────────── Proveedores ───────────────────────────────── */

export type SupplierContacts = {
  phones: string[];
  emails: string[];
  whatsapp: string | null;
  website: string | null;
  other: string | null;
};

export type Supplier = {
  id: string;
  name: string;
  type: SupplierType;
  serviceTypes: ServiceType[];
  contacts: SupplierContacts;
  /** Referencia para precargar cotizaciones; no altera las ya emitidas. */
  defaultCommission: { mode: CommissionMode; value: string } | null;
  internalNotes: string | null;
  status: "active" | "inactive";
  createdAt: string;
  updatedAt: string;
};

/** Dónde se usa un proveedor · HU-PRO-04. */
export type SupplierUsage = {
  supplierId: string;
  asAgency: number;
  inServiceLines: number;
  totalQuotes: number;
  quotes: {
    id: string;
    code: string;
    status: string;
    clientName: string | null;
    createdAt: string;
    role: "agency" | "service_line";
  }[];
};

export type SupplierFilters = {
  search?: string;
  type?: SupplierType;
  serviceType?: ServiceType;
  status?: "active" | "inactive";
  sortBy?: "name" | "type" | "created";
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type SupplierInput = {
  name: string;
  type: SupplierType;
  serviceTypes?: ServiceType[];
  contacts: {
    phones?: string[];
    emails?: string[];
    whatsapp?: string;
    website?: string;
    other?: string;
  };
  defaultCommission?: { mode: CommissionMode; value: string } | null;
  internalNotes?: string;
};

/* ────────────────────────────── Cotizaciones ──────────────────────────────── */

export type QuoteRef = { id: string; name: string } | null;

export type QuoteSummary = {
  id: string;
  code: string;
  status: QuoteStatus;
  quoteType: QuoteType;
  client: QuoteRef;
  advisor: QuoteRef;
  supplierAgency: QuoteRef;
  destination: string | null;
  finalPrice: string;
  currency: string;
  versionCount: number;
  /** Última versión que salió por correo. `null` en las anteriores al campo. */
  lastSentVersionNumber: number | null;
  validUntil: string | null;
  sentAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Vigencia pasada y todavía sin procesar por el job de vencimiento. */
  isOverdue: boolean;
  /** DV-07: 5 días hábiles desde el envío sin respuesta. */
  noAnswer: boolean;
  /**
   * Hay una versión emitida que el cliente todavía no recibió.
   *
   * Lo resuelve el backend, como los otros dos avisos: la regla es una sola y no
   * puede vivir escrita en dos lenguajes.
   */
  hasUnsentChanges: boolean;
};

export type QuoteServiceLine = {
  serviceType: ServiceType;
  supplierId: string | null;
  description: string;
  startDate: string | null;
  endDate: string | null;
};

export type QuoteCommission = {
  mode: CommissionMode;
  value: string;
  /** Monto resuelto en USD, calculado en el backend. */
  amount: string;
};

/**
 * Viajero con nombre o edad · 18 oct 2026.
 *
 * Información complementaria y opcional de los cupos de adultos y menores. El
 * titular del expediente es el adulto 1; el resto son acompañantes. El backend
 * guarda solo las filas que traen algún dato.
 */
export type QuoteTraveler = {
  kind: "adult" | "child";
  name: string | null;
  age: number | null;
};

export type QuoteTravelerInput = {
  kind: "adult" | "child";
  name?: string;
  age?: number;
};

/** Contenido, precio y comisiones de un paquete: el principal o una opción. */
export type QuotePackage = {
  serviceLines: QuoteServiceLine[];
  supplierProposal: {
    description: string;
    includes: string[];
    excludes: string[];
  } | null;
  pricing: { finalPrice: string; currency: string };
  /**
   * Zona INTERNA: nunca sale en el PDF ni en el correo al cliente.
   *
   * `null` cuando quien consulta no puede verlas: un Asesor solo recibe las de
   * sus propias cotizaciones (DM-19, la misma regla de Ventas).
   */
  commissions: {
    management: QuoteCommission;
    agency: QuoteCommission | null;
    totalUtility: string;
  } | null;
};

/** Paquete opcional · alternativa a la propuesta del asesor. */
export type QuoteOption = QuotePackage & {
  id: string;
  title: string;
  destination: string;
  startDate: string;
  endDate: string;
  supplierAgencyId: string | null;
};

export type QuoteVersionData = QuotePackage & {
  id: string;
  versionNumber: number;
  clientSnapshot: { fullName: string; email: string | null; phone: string | null };
  trip: {
    destination: string;
    startDate: string;
    endDate: string;
    passengers: { adults: number; children: number; travelers: QuoteTraveler[] };
  };
  /** Paquetes opcionales, en el orden en que los lee el cliente. */
  options: QuoteOption[];
  conditions: string | null;
  clientNotes: string | null;
  /** Aviso de vigencia del precio: lo que el cliente lee en vez de una fecha. */
  validityNote: string | null;
  internalNotes: string | null;
  /** Anexo del PDF, en su orden. Vacío en las versiones anteriores al campo. */
  annexImageIds: string[];
  issuedAt: string;
  /** Vigencia INTERNA (vencimiento, KPI): el cliente no la ve desde el 18 oct 2026. */
  validUntil: string;
  pdfFileId: string | null;
  /** El borrador cambió después de generar el PDF. */
  pdfOutdated: boolean;
  createdBy: QuoteRef;
};

export type QuoteDetail = QuoteSummary & {
  currentVersion: QuoteVersionData | null;
  acceptedAt: string | null;
  rejectedAt: string | null;
  archivedAt: string | null;
  /** Motivo catalogado del cierre. Es lo que agrupa el análisis de pérdida. */
  closeReason: QuoteRef;
  /** Detalle libre de ese cierre concreto. */
  closeReasonNote: string | null;
  saleId: string | null;
  /** Paquete opcional que eligió el cliente. `null` = el principal. */
  acceptedOptionId: string | null;
};

export type QuoteStatusCounts = Record<QuoteStatus, number>;

export type QuotesSummary = {
  total: number;
  byStatus: QuoteStatusCounts;
  noAnswer: number;
  noAnswerBusinessDays: number;
};

export type QuoteSortField = "code" | "created" | "price" | "validUntil";

export type QuoteFilters = {
  search?: string;
  clientId?: string;
  advisorId?: string;
  status?: QuoteStatus;
  quoteType?: QuoteType;
  supplierAgencyId?: string;
  /** Creadas desde / hasta (ISO). El backend ya los aceptaba. */
  from?: string;
  to?: string;
  /** Los dos avisos del listado, ahora también como filtro. */
  overdue?: boolean;
  noAnswer?: boolean;
  /** Las descartadas salen del listado salvo que se pidan. */
  includeArchived?: boolean;
  sortBy?: QuoteSortField;
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type QuoteServiceLineInput = {
  serviceType: ServiceType;
  supplierId?: string;
  description: string;
  startDate?: string;
  endDate?: string;
};

/** Lo que se cotiza en un paquete: igual en el principal y en cada opción. */
export type QuotePackageInput = {
  supplierAgencyId?: string;
  serviceLines?: QuoteServiceLineInput[];
  supplierProposal?: { description: string; includes?: string[]; excludes?: string[] };
  finalPrice: string;
  managementCommission: { mode: CommissionMode; value: string };
};

export type QuoteOptionInput = QuotePackageInput & {
  title: string;
  destination: string;
  startDate: string;
  endDate: string;
  agencyCommission?: { mode: CommissionMode; value: string };
};

export type QuoteInput = QuotePackageInput & {
  clientId: string;
  /**
   * Sucursal de origen PARA EL EXPEDIENTE, exigida solo cuando el cliente aún
   * no la tiene (prospectos de Meta). Se guarda en el cliente, no en la
   * cotización.
   */
  branchId?: string;
  /**
   * Asesor responsable. Vacío = quien cotiza.
   *
   * Solo Gerente y Administrador pueden indicar a otro; el backend rechaza que
   * un Asesor cotice a nombre ajeno. Sin este campo, toda cotización creada por
   * un gerente quedaba a su propio nombre y descuadraba el reporte por asesor.
   */
  advisorId?: string;
  quoteType: QuoteType;
  trip: {
    destination: string;
    startDate: string;
    endDate: string;
    passengers: { adults: number; children?: number; travelers?: QuoteTravelerInput[] };
  };
  agencyCommission?: { mode: CommissionMode; value: string } | null;
  /** Paquetes opcionales. En el PATCH, omitirlos los conserva y `[]` los quita. */
  options?: QuoteOptionInput[];
  conditions?: string;
  clientNotes?: string;
  /** Aviso de vigencia del precio, visible para el cliente. */
  validityNote?: string;
  internalNotes?: string;
  /**
   * Anexo del PDF: ids de imágenes del expediente, en el orden en que se
   * incrustan. En el PATCH, omitirlo conserva el anexo y `[]` lo quita.
   */
  annexImageIds?: string[];
  /**
   * Vigencia interna. El editor ya no la manda (18 oct 2026): cada versión
   * nace con 30 días. Queda por si una integración la necesita.
   */
  validUntil?: string;
};

/**
 * Cuerpo del PATCH de una cotización · HU-COT-11.
 *
 * Los campos que se pueden vaciar admiten `null` explícito, que es lo que los
 * distingue de omitirlos: omitir conserva, `null` borra.
 */
export type QuoteUpdateInput = Partial<
  Omit<
    QuoteInput,
    "clientId" | "quoteType" | "conditions" | "clientNotes" | "validityNote" | "internalNotes"
  >
> & {
  conditions?: string | null;
  clientNotes?: string | null;
  validityNote?: string | null;
  internalNotes?: string | null;
};

/** Mensaje predeterminado: texto libre, no una plantilla aprobada por Meta. */
export type QuickReply = { id: string; title: string; body: string };

export type StoredFileRef = {
  id: string;
  clientId: string;
  fileType: FileType;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  relatedEntity: { entityType: string; entityId: string } | null;
  uploadedAt: string;
};

/* ───────────────────────────────── Ventas ─────────────────────────────────── */

export type SaleSummary = {
  id: string;
  code: string;
  saleStatus: SaleStatus;
  paymentStatus: PaymentStatus;
  quoteType: QuoteType;
  client: QuoteRef;
  advisor: QuoteRef;
  supplierAgency: QuoteRef;
  destination: string;
  tripStart: string | null;
  tripEnd: string | null;
  /** Decimal128 serializado. Nunca operar con él como número. */
  finalPrice: string;
  paidAmount: string;
  balanceAmount: string;
  paymentDueDate: string | null;
  paymentsCount: number;
  /** Contacto del cliente, para poder llamarlo desde la agenda de cobro. */
  clientContact: { phone: string | null; email: string | null } | null;
  /** Última gestión de cobro registrada · agenda de cobro. */
  lastCollectionContactAt: string | null;
  lastCollectionNote: string | null;
  invoiceCode: string | null;
  /** Fecha límite pasada con saldo pendiente. */
  isPaymentOverdue: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SalePayment = {
  id: string;
  receiptCode: string;
  amount: string;
  kind: PaymentKind;
  /** Forma de pago · DM-18. `null` en los abonos anteriores al catálogo. */
  method: QuoteRef;
  paidAt: string;
  notes: string | null;
  /** Comprobante que aportó el cliente. */
  receiptFileId: string | null;
  /** Comprobante REC-NNNN que emitió el CRM. */
  receiptPdfFileId: string | null;
  createdBy: QuoteRef;
  /**
   * Anulación · DM-15. El asiento se conserva con su código y deja de sumar al
   * cobro; nunca se borra ni se edita.
   */
  voidedAt: string | null;
  voidReason: string | null;
  voidedBy: QuoteRef;
};

export type SaleDetail = SaleSummary & {
  quote: QuoteRef;
  /** Paquete opcional vendido. `null` = el principal, o venta directa. */
  quoteOptionTitle: string | null;
  quoteVersionId: string | null;
  /**
   * Zona INTERNA: nunca sale en la factura, el comprobante ni el correo.
   *
   * `null` cuando quien mira no puede verla (DM-19): un Asesor solo ve la
   * utilidad de SUS ventas. Es `null` y no cero a propósito — un cero diría que
   * la venta no dejó nada.
   */
  commissions: {
    managementAmount: string;
    agencyAmount: string;
    totalUtility: string;
  } | null;
  payments: SalePayment[];
  documents: {
    quotePdfFileId: string | null;
    invoiceCode: string | null;
    invoiceFileId: string | null;
    invoiceIssuedAt: string | null;
    /** Anulada · DM-20. El correlativo se conserva y no se reemite. */
    invoiceVoidedAt: string | null;
    invoiceVoidReason: string | null;
  };
  cancelReason: string | null;
  canceledAt: string | null;
};

/** Entrada del historial · `G5`. Viene de `audit_events`, que es append-only. */
export type SaleActivity = {
  id: string;
  action: string;
  changes: Record<string, { from: unknown; to: unknown }> | null;
  occurredAt: string;
  /** "Sistema" cuando no hubo una persona detrás. */
  actor: string;
};

export type SalesSummary = {
  count: number;
  /** Vigentes con saldo y plazo vencido · alimenta la tarjeta "Atrasadas". */
  overdueCount: number;
  byStatus: Record<SaleStatus, number>;
  totalAmount: string;
  paidAmount: string;
  balanceAmount: string;
  averageTicket: string;
};

export type SaleFilters = {
  search?: string;
  clientId?: string;
  advisorId?: string;
  saleStatus?: SaleStatus;
  paymentStatus?: PaymentStatus;
  from?: string;
  to?: string;
  /** Solo las que pasaron su fecha límite con saldo pendiente. */
  overdue?: boolean;
  /** Solo las que tienen algo por cobrar. */
  hasBalance?: boolean;
  tripFrom?: string;
  tripTo?: string;
  sortBy?: "code" | "created" | "price" | "balance" | "tripStart" | "dueDate";
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export type CreateSaleInput = {
  /** Pago total ahora: la confirmación sale después del cobro. */
  deferConfirmation?: boolean;
  clientId: string;
  advisorId?: string;
  quoteType: QuoteType;
  supplierAgencyId?: string;
  destination: string;
  tripStart?: string;
  tripEnd?: string;
  finalPrice: string;
  managementCommission: { mode: CommissionMode; value: string };
  agencyCommission?: { mode: CommissionMode; value: string };
  paymentDueDate?: string;
};

export type PaymentMethodOption = {
  id: string;
  code: string;
  name: string;
  order: number;
  status: "active" | "inactive";
};

export type RegisterPaymentInput = {
  amount: string;
  kind: PaymentKind;
  /** Forma de pago · DM-18. */
  methodId?: string;
  paidAt?: string;
  receiptFileId?: string;
  notes?: string;
};

/** Resultado del correo al cliente; el backend nunca falla la venta por esto. */
export type ConfirmationResult = {
  sent: boolean;
  simulated: boolean;
  recipients: string[];
  error?: string;
  /** No se intentó: se envía después de registrar el cobro. */
  deferred?: boolean;
};

export type SaleWithConfirmation = {
  sale: SaleDetail;
  confirmation: ConfirmationResult;
};

/* ─────────────────────────────── Dashboard ────────────────────────────────── */

export type DashboardSummary = {
  period: { from: string; to: string };
  openOpportunities: {
    count: number;
    estimatedValue: string;
    byStage: { stageCode: PipelineStageCode | null; count: number; estimatedValue: string }[];
  };
  sales: {
    count: number;
    totalAmount: string;
    collectedAmount: string;
    outstandingAmount: string;
    averageTicket: string;
  };
  /**
   * Ingresos por sucursal de ORIGEN del cliente. `branchId: null` agrupa las
   * ventas de expedientes anteriores al campo ("sin sucursal").
   */
  salesByBranch: {
    branchId: string | null;
    branchName: string | null;
    count: number;
    totalAmount: string;
    collectedAmount: string;
  }[];
  closeRate: {
    salesCreated: number;
    quotesSent: number;
    /** Fracción 0–1, o null si no hubo cotizaciones enviadas en el período. */
    rate: number | null;
    caveat: string;
  };
  /** Dinero esperado por cotizaciones, a hoy (HU-REP-07). */
  expected: {
    count: number;
    amount: string;
    expiringSoon: { days: number; count: number; amount: string };
  };
  /** El espejo del período equivalente anterior, para los deltas (HU-DAS-08). */
  previous: {
    period: { from: string; to: string };
    sales: {
      count: number;
      totalAmount: string;
      collectedAmount: string;
      outstandingAmount: string;
      averageTicket: string;
    };
    closeRate: { salesCreated: number; quotesSent: number; rate: number | null };
  };
  pending: {
    quotesNoAnswer: number;
    noAnswerBusinessDays: number;
    quotesExpiringSoon: number;
    expiringSoonDays: number;
    quotesOverdue: number;
    salesWithBalance: number;
    outstandingAmount: string;
    salesPaymentOverdue: number;
    salesToComplete: number;
  };
};

/* ─────────────────────────── Bandeja · Sprint 6 ───────────────────────────── */

export type ConversationPerson = { id: string; fullName: string; initials: string };

export type ConversationSummary = {
  id: string;
  channel: Channel;
  status: ConversationStatus;
  client: {
    id: string;
    fullName: string;
    initials: string;
    status: ClientStatus;
    primaryPhone: string | null;
    stage: { id: string; code: PipelineStageCode; name: string } | null;
  } | null;
  /** Quien atiende. `null` = sin asignar. */
  advisor: ConversationPerson | null;
  externalContactId: string;
  lastMessagePreview: string | null;
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  /** Solo WhatsApp: hasta cuándo se puede responder sin plantilla (HU-MSG-12). */
  whatsAppWindowExpiresAt: string | null;
  unreadCount: number;
  resolvedAt: string | null;
  /** Con fecha, el chat está eliminado. Solo lo ven Gerente y Administrador. */
  deletedAt: string | null;
  deletedBy: ConversationPerson | null;
  createdAt: string;
};

/** Panel de contexto del cliente · HU-MSG-13. Sin comisiones: es para conversar. */
export type ConversationDetail = ConversationSummary & {
  context: {
    primaryEmail: string | null;
    destinations: string[];
    estimatedValue: string | null;
    clientAdvisor: ConversationPerson | null;
    latestQuote: {
      id: string;
      code: string;
      status: QuoteStatus;
      currentPrice: string | null;
      validUntil: string | null;
    } | null;
    latestSale: {
      id: string;
      code: string;
      saleStatus: SaleStatus;
      destination: string;
      balanceAmount: string;
    } | null;
    duplicates: DuplicateMatch[];
  };
};

export type InboxMessage = {
  id: string;
  direction: MessageDirection;
  messageType: MessageType;
  text: string | null;
  media: {
    kind: "image" | "video" | "audio" | "sticker" | "document";
    mimeType: string | null;
    filename: string | null;
    /**
     * Archivo ya guardado en Storage · DM-10.
     *
     * Con esto se pide una URL firmada cuando el asesor quiere verlo. Es `null`
     * para los tipos que DM-10 deja fuera de la primera versión —audio, video,
     * stickers— y cuando la descarga no pudo hacerse.
     */
    fileId: string | null;
    /** Messenger e Instagram: enlace que Meta manda y que caduca en minutos. */
    temporaryUrl: string | null;
  } | null;
  deliveryStatus: DeliveryStatus;
  failureReason: string | null;
  /** Mandado desde Meta Business Suite o el celular, no desde el CRM. */
  sentOutsideCrm: boolean;
  sentBy: ConversationPerson | null;
  occurredAt: string;
  /**
   * Con valor, el hilo dibuja "Mensaje eliminado". A un Asesor le llega sin texto,
   * sin adjunto y sin `by`; Gerente y Administrador reciben el original.
   */
  deleted: { at: string; by: ConversationPerson | null } | null;
};

/**
 * Plantilla aprobada que se puede enviar por un hilo · HU-HSM-03.
 *
 * Es lo único que el CRM ofrece con la ventana de 24 h cerrada. Las administra
 * el backoffice; acá solo se eligen y se completan.
 */
export type SendableTemplate = {
  id: string;
  name: string;
  language: string;
  category: HsmCategory;
  /** Texto con las variables como `{{1}}`, `{{2}}`, … */
  body: string;
  /** Qué significa cada variable, en orden: `variables[0]` describe `{{1}}`. */
  variables: string[];
};

export type ConversationView = "unassigned" | "mine" | "all" | "deleted";

export type ConversationFilters = {
  view?: ConversationView;
  channel?: Channel;
  status?: ConversationStatus | "open";
  advisorId?: string;
  clientId?: string;
  search?: string;
  page?: number;
  pageSize?: number;
  /** Cursor de la tanda siguiente: el `nextCursor` de la respuesta anterior. */
  before?: string;
  beforeId?: string;
};

/** Una tanda de la bandeja, paginada por posición. */
export type ConversationPage = {
  items: ConversationSummary[];
  hasMore: boolean;
  /** Para pedir la tanda siguiente; `null` si no hay más. */
  nextCursor: { before: string; beforeId: string } | null;
  pageSize: number;
  /** Solo si se pidió por `page`. */
  total: number | null;
  /** Desde dónde preguntar por cambios después de esta tanda. */
  nextSince: string;
};

/** Lo que cambió en la bandeja desde `since`. */
export type ConversationChanges = {
  /** Demasiados cambios: recargar la primera tanda. */
  reset: boolean;
  /** Los tocados que corresponden a la vista, ya actualizados. */
  items: ConversationSummary[];
  /** Los tocados que dejaron de corresponder: se sacan de la lista. */
  removedIds: string[];
  nextSince: string;
};

/**
 * Por qué la bandeja puede estar vacía · visible para cualquier rol.
 *
 * `not_configured`: ninguna cuenta registrada en Integraciones. `pending`:
 * registradas, sin verificar y sin eventos. `error`: todas fallaron al verificar.
 * `connected`: alguna verificó su token o ya mandó mensajes.
 */
export type MessagingConnection = {
  status: "not_configured" | "pending" | "error" | "connected";
  channels: Channel[];
  lastEventAt: string | null;
};

/** Solo conversaciones abiertas (HU-NAV-04). */
export type ConversationCounts = {
  unassigned: number;
  mine: number;
  all: number;
  unreadMine: number;
};

/* ─────────────────────────────── Transporte ───────────────────────────────── */

async function authed<T>(
  path: string,
  options: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    idempotencyKey?: string;
    timeoutMs?: number;
  } = {},
): Promise<T> {
  const token = await getIdToken();
  if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
  return apiRequest<T>(path, { ...options, token });
}

/**
 * Opciones de una acción que crea o envía algo. `idempotencyKey` sale de
 * `useIdempotencyKey`: con ella un doble clic o un reintento no la duplica.
 */
export type MutationOptions = { idempotencyKey?: string };

/** Descarta los filtros vacíos para no ensuciar la URL ni la caché. */
function toQuery(filters: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === null || value === "") continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

/* ─────────────────────────────── Operaciones ──────────────────────────────── */

export const crmApi = {
  stages: () => authed<PipelineStage[]>("/pipeline-stages"),

  /** Formas de pago vigentes · DM-18. */
  paymentMethods: () => authed<PaymentMethodOption[]>("/payment-methods"),

  /**
   * Etiquetas del catálogo. Con `includeInactive` vienen también las
   * desactivadas: un expediente puede tener una asignada de antes y hay que
   * poder mostrarla con su nombre.
   */
  tags: (includeInactive = false) =>
    authed<Tag[]>(`/tags${includeInactive ? "?includeInactive=true" : ""}`),

  team: () => authed<TeamMember[]>("/team"),

  /**
   * Motivos de pérdida del catálogo · HU-CLI-05 y HU-COT-12.
   *
   * El ámbito decide la lista: los de expediente no sirven para cerrar una
   * cotización y el backend rechaza mezclarlos.
   */
  lossReasons: (scope: LossReasonScope = "client", includeInactive = false) =>
    authed<LossReason[]>(`/loss-reasons${toQuery({ scope, includeInactive })}`),

  /**
   * Destinos sugeridos para el editor de cotizaciones.
   *
   * Son sugerencias, no un catálogo cerrado: el asesor puede escribir un
   * destino que no está acá y no se agrega solo (lo cura el backoffice).
   */
  quoteDestinations: () =>
    authed<{ id: string; name: string; status: string }[]>("/quote-destinations"),

  /** Textos con los que nace una cotización. Editables en cada una. */
  /** Mensajes predeterminados de la bandeja: solo los activos. */
  quickReplies: () => authed<QuickReply[]>("/quick-replies"),

  quoteDefaults: () =>
    authed<{
      conditions: string | null;
      clientNotes: string | null;
      validityNote: string | null;
    }>("/quote-defaults"),

  /** Sucursales activas: origen del prospecto, obligatorio en el alta manual. */
  branches: () =>
    authed<{ id: string; name: string; status: string }[]>("/branches"),

  listClients: (filters: ClientFilters = {}) =>
    authed<Paginated<ClientSummary>>(`/clients${toQuery(filters)}`),

  /** Contadores de las columnas del Kanban; respeta los mismos filtros. */
  stageCounts: (filters: ClientFilters = {}) =>
    authed<Record<string, number>>(`/clients/stage-counts${toQuery(filters)}`),

  getClient: (id: string) => authed<ClientDetail>(`/clients/${id}`),

  activity: (id: string) => authed<ActivityEvent[]>(`/clients/${id}/activity`),

  createClient: (input: CreateClientInput, opts: MutationOptions = {}) =>
    authed<ClientDetail>("/clients", { method: "POST", body: input, ...opts }),

  updateClient: (id: string, input: UpdateClientInput) =>
    authed<ClientDetail>(`/clients/${id}`, { method: "PATCH", body: input }),

  moveStage: (id: string, pipelineStageId: string) =>
    authed<ClientSummary>(`/clients/${id}/stage`, {
      method: "PATCH",
      body: { pipelineStageId },
    }),

  /**
   * Descartar un prospecto · HU-CLI-05.
   *
   * El motivo es obligatorio y viaja como referencia al catálogo, no como texto:
   * el análisis de pérdida agrupa por código, no parseando cadenas.
   */
  markLost: (id: string, lostReasonId: string, note?: string) =>
    authed<ClientSummary>(`/clients/${id}/lost`, {
      method: "PATCH",
      body: { lostReasonId, note },
    }),

  /** Reasignar la cartera de otro. Solo Gerente y Administrador (HU-CLI-04). */
  assignAdvisor: (id: string, assignedAdvisorId: string | null) =>
    authed<ClientSummary>(`/clients/${id}/advisor`, {
      method: "PATCH",
      body: { assignedAdvisorId },
    }),

  /**
   * Dejar constancia de que se habló con el cliente · HU-EXP-02.
   *
   * La fecha del contacto la pone el servidor. `nextFollowUpAt` es opcional:
   * omitirlo deja la próxima acción como está, `null` la borra.
   */
  logContact: (
    id: string,
    input: { note?: string; nextFollowUpAt?: string | null },
    opts: MutationOptions = {},
  ) => authed<ClientDetail>(`/clients/${id}/contacto`, { method: "POST", body: input, ...opts }),

  /**
   * Tomar un prospecto sin dueño · HU-CLI-04.
   *
   * No lleva cuerpo a propósito: el responsable nuevo es siempre quien llama, y
   * eso lo decide el backend a partir de la sesión. Es la vía de captación de los
   * prospectos que entran sin asignar.
   */
  claimClient: (id: string) =>
    authed<ClientSummary>(`/clients/${id}/claim`, { method: "PATCH" }),

  /* ── Duplicados y fusión · HU-CLI-10 y HU-CLI-11 ─────────────────────────── */

  /** Candidatos a ser la misma persona. Solo sugiere: nada se une solo. */
  clientDuplicates: (id: string) => authed<DuplicateMatch[]>(`/clients/${id}/duplicados`),

  /**
   * Cuántos elementos tiene cada pestaña del expediente · `C7`.
   *
   * Un solo viaje: el backend cuenta por índice sin traer documentos. Pedir las
   * cuatro listas con `pageSize: 1` para leer el total serían cuatro peticiones
   * en cada apertura del expediente.
   */
  clientTabCounts: (id: string) =>
    authed<{
      quotes: number;
      sales: number;
      conversations: number;
      files: number;
      /** Cotizado, vendido y saldo del expediente · `F5`, HU-EXP-01. */
      economics: {
        quotedAmount: string;
        quotedCount: number;
        soldAmount: string;
        soldCount: number;
        outstandingAmount: string;
      };
    }>(`/clients/${id}/counts`),

  /** Lo mismo para un alta que todavía no se guardó (`F2`). */
  probeDuplicates: (input: { fullName?: string; primaryPhone?: string; primaryEmail?: string }) =>
    authed<DuplicateMatch[]>(`/clients/posibles-duplicados${toQuery(input)}`),

  /**
   * Fusiona `sourceClientId` en `targetId`, que es el que queda. Solo Gerente y
   * Administrador; no se deshace.
   */
  mergeClients: (targetId: string, sourceClientId: string, opts: MutationOptions = {}) =>
    authed<ClientDetail>(`/clients/${targetId}/fusionar`, {
      method: "POST",
      body: { sourceClientId },
      ...opts,
    }),

  /* ── Proveedores · HU-PRO-01 a HU-PRO-05 ─────────────────────────────────── */

  listSuppliers: (filters: SupplierFilters = {}) =>
    authed<Paginated<Supplier>>(`/suppliers${toQuery(filters)}`),

  getSupplier: (id: string) => authed<Supplier>(`/suppliers/${id}`),

  supplierUsage: (id: string) => authed<SupplierUsage>(`/suppliers/${id}/usage`),

  createSupplier: (input: SupplierInput, opts: MutationOptions = {}) =>
    authed<Supplier>("/suppliers", { method: "POST", body: input, ...opts }),

  /** El tipo no viaja: no se edita una vez registrado. */
  updateSupplier: (id: string, input: Omit<Partial<SupplierInput>, "type">) =>
    authed<Supplier>(`/suppliers/${id}`, { method: "PATCH", body: input }),

  /** Desactivar, nunca eliminar (DM-06): devuelve cuántas cotizaciones lo usan. */
  deactivateSupplier: (id: string) =>
    authed<Supplier & { totalQuotes: number }>(`/suppliers/${id}/deactivate`, {
      method: "PATCH",
    }),

  activateSupplier: (id: string) =>
    authed<Supplier & { totalQuotes: number }>(`/suppliers/${id}/activate`, {
      method: "PATCH",
    }),

  /* ── Cotizaciones · HU-COT-01 a HU-COT-12 ────────────────────────────────── */

  listQuotes: (filters: QuoteFilters = {}) =>
    authed<Paginated<QuoteSummary>>(`/quotes${toQuery(filters)}`),

  /** KPI del listado; respeta los mismos filtros. */
  quotesSummary: (filters: QuoteFilters = {}) =>
    authed<QuotesSummary>(`/quotes/summary${toQuery(filters)}`),

  getQuote: (id: string) => authed<QuoteDetail>(`/quotes/${id}`),

  /** Historial completo; la vigente es la de mayor número (HU-COT-11). */
  quoteVersions: (id: string) => authed<QuoteVersionData[]>(`/quotes/${id}/versions`),

  createQuote: (input: QuoteInput, opts: MutationOptions = {}) =>
    authed<QuoteDetail>("/quotes", { method: "POST", body: input, ...opts }),

  /**
   * En borrador corrige la versión vigente; enviada, genera una nueva.
   *
   * `null` en un campo lo VACÍA; omitirlo lo conserva. La distinción es real y
   * el backend la respeta: sin ella no había forma de borrar unas condiciones y
   * cada versión nueva salía con el texto viejo pegado.
   */
  updateQuote: (id: string, input: QuoteUpdateInput, opts: MutationOptions = {}) =>
    authed<QuoteDetail>(`/quotes/${id}`, { method: "PATCH", body: input, ...opts }),

  /**
   * El motivo CATALOGADO es obligatorio al rechazar y al descartar.
   *
   * `reason` es el detalle libre y acompaña al motivo; no lo sustituye.
   */
  changeQuoteStatus: (
    id: string,
    status: QuoteStatus,
    close: { reasonId?: string; reason?: string } = {},
  ) =>
    authed<QuoteDetail>(`/quotes/${id}/status`, {
      method: "PATCH",
      body: { status, ...close },
    }),

  /** Copia la versión vigente en un borrador nuevo, con código propio. */
  duplicateQuote: (id: string, opts: MutationOptions = {}) =>
    authed<QuoteDetail>(`/quotes/${id}/duplicar`, { method: "POST", ...opts }),

  /**
   * Contenido del archivo, servido por el API · HU-ARC-02.
   *
   * Se usa para DESCARGAR. Para mostrarlo incrustado sigue sirviendo `fileUrl`,
   * que devuelve el enlace firmado y se consume al instante.
   */
  downloadFile: async (fileId: string) => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiDownload(`/files/${fileId}/download`, token);
  },

  /** Reasignar el responsable. Solo Gerente y Administrador (matriz 4.2). */
  reassignQuote: (id: string, advisorId: string) =>
    authed<QuoteDetail>(`/quotes/${id}/asesor`, {
      method: "PATCH",
      body: { advisorId },
    }),

  /** Deja el PDF listo para descargar, sin enviarlo ni cambiar el estado. */
  generateQuotePdf: (id: string, opts: MutationOptions = {}) =>
    authed<QuoteDetail>(`/quotes/${id}/pdf`, { method: "POST", timeoutMs: 60_000, ...opts }),

  /** El asesor ya entregó el PDF en persona: pasa a "enviada" sin correo. */
  markQuoteDelivered: (id: string, opts: MutationOptions = {}) =>
    authed<QuoteDetail>(`/quotes/${id}/entregada`, { method: "POST", ...opts }),

  /** Genera el PDF y lo manda; el estado avanza solo si el correo salió. */
  sendQuote: (
    id: string,
    input: { to?: string[]; message?: string } = {},
    opts: MutationOptions = {},
  ) =>
    authed<{ quote: QuoteDetail; recipients: string[]; simulated: boolean }>(
      `/quotes/${id}/send`,
      // Genera el PDF y llama al proveedor de correo: 15 s se quedan cortos.
      { method: "POST", body: input, timeoutMs: 60_000, ...opts },
    ),

  /* ── Ventas y cobros · HU-VEN-01 a HU-VEN-08 ─────────────────────────────── */

  listSales: (filters: SaleFilters = {}) =>
    authed<Paginated<SaleSummary>>(`/sales${toQuery(filters)}`),

  /** KPI del listado; respeta los mismos filtros. */
  salesSummary: (filters: SaleFilters = {}) =>
    authed<SalesSummary>(`/sales/summary${toQuery(filters)}`),

  getSale: (id: string) => authed<SaleDetail>(`/sales/${id}`),

  /**
   * Estado de cuenta en PDF · hallazgo `F1`.
   *
   * Pasa por `apiDownload` y no por un enlace directo al endpoint: la ruta exige
   * sesión, y una navegación del navegador no lleva la cabecera `Authorization`
   * —abrirla en una pestaña devolvía 401 sin decir por qué—.
   */
  saleStatement: async (id: string) => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiDownload(`/sales/${id}/estado-cuenta`, token);
  },

  /** Crea UNA venta ligada a la versión aceptada (HU-VEN-02). */
  acceptQuote: (
    quoteId: string,
    input: {
      paymentDueDate?: string;
      optionId?: string;
      /** Versión a la vista: el API rechaza con 409 si ya no es la vigente. */
      expectedVersionNumber?: number;
      /** Pago total ahora: la confirmación sale después del cobro. */
      deferConfirmation?: boolean;
    } = {},
    opts: MutationOptions = {},
  ) =>
    authed<SaleWithConfirmation>(`/quotes/${quoteId}/accept`, {
      method: "POST",
      body: input,
      timeoutMs: 60_000,
      ...opts,
    }),

  createSale: (input: CreateSaleInput, opts: MutationOptions = {}) =>
    authed<SaleWithConfirmation>("/sales", {
      method: "POST",
      body: input,
      timeoutMs: 60_000,
      ...opts,
    }),

  /** El backend recalcula saldo y emite el comprobante REC-NNNN. */
  registerPayment: (id: string, input: RegisterPaymentInput, opts: MutationOptions = {}) =>
    authed<SaleDetail>(`/sales/${id}/payments`, { method: "POST", body: input, ...opts }),

  /** Corregir destino, fechas de viaje y fecha límite · `B3`. */
  updateSale: (
    id: string,
    input: {
      destination?: string;
      tripStart?: string | null;
      tripEnd?: string | null;
      paymentDueDate?: string | null;
    },
  ) => authed<SaleDetail>(`/sales/${id}`, { method: "PATCH", body: input }),

  /** Reasignar el asesor · `B3`. Gerente o Administrador. */
  reassignSale: (id: string, advisorId: string) =>
    authed<SaleDetail>(`/sales/${id}/asesor`, {
      method: "PATCH",
      body: { advisorId },
    }),

  /** Dejar constancia de una gestión de cobro · agenda de cobro. */
  logCollectionContact: (id: string, note?: string, opts: MutationOptions = {}) =>
    authed<SaleDetail>(`/sales/${id}/gestion-cobro`, {
      method: "POST",
      body: { note },
      ...opts,
    }),

  /** Historial append-only de la venta · `G5`. */
  saleActivity: (id: string) => authed<SaleActivity[]>(`/sales/${id}/activity`),

  /** Anular la factura interna · DM-20. Gerente o Administrador. */
  voidInvoice: (id: string, reason: string, opts: MutationOptions = {}) =>
    authed<SaleDetail>(`/sales/${id}/invoice/anular`, {
      method: "POST",
      body: { reason },
      ...opts,
    }),

  /** Anular un abono · DM-15. Gerente o Administrador. */
  voidPayment: (id: string, paymentId: string, reason: string, opts: MutationOptions = {}) =>
    authed<SaleDetail>(`/sales/${id}/payments/${paymentId}/anular`, {
      method: "POST",
      body: { reason },
      ...opts,
    }),

  changeSaleStatus: (id: string, status: SaleStatus, reason?: string) =>
    authed<SaleDetail>(`/sales/${id}/status`, {
      method: "PATCH",
      body: { status, reason },
    }),

  /** Correlativo permanente: solo se emite una vez por venta (DV-11). */
  issueInvoice: (id: string, opts: MutationOptions = {}) =>
    authed<SaleDetail>(`/sales/${id}/invoice`, { method: "POST", ...opts }),

  sendSaleConfirmation: (
    id: string,
    input: { to?: string[]; message?: string } = {},
    opts: MutationOptions = {},
  ) =>
    authed<SaleWithConfirmation>(`/sales/${id}/confirmation`, {
      method: "POST",
      body: input,
      timeoutMs: 60_000,
      ...opts,
    }),

  /* ── Archivos · HU-ARC-01 y HU-ARC-02 ────────────────────────────────────── */

  clientFiles: (clientId: string) =>
    authed<StoredFileRef[]>(`/files?clientId=${clientId}`),

  /** URL firmada temporal: los archivos nunca son públicos. */
  fileUrl: (id: string) =>
    authed<{ url: string; fileName: string; mimeType: string; expiresInMinutes: number }>(
      `/files/${id}/url`,
    ),

  /**
   * Cambia el nombre visible y de descarga. La extensión la conserva el
   * backend: se manda solo el nombre, sin ella.
   */
  renameFile: (id: string, name: string) =>
    authed<StoredFileRef>(`/files/${id}`, { method: "PATCH", body: { name } }),

  /** PDF, JPG o PNG · máximo 10 MB. El backend vuelve a validarlo. */
  uploadFile: async (
    file: File,
    params: {
      clientId: string;
      fileType: FileType;
      relatedEntityId?: string;
      relatedEntityType?: "quoteVersion" | "sale" | "other";
    },
    opts: MutationOptions = {},
  ) => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiUpload<StoredFileRef>(
      `/files${toQuery(params)}`,
      file,
      token,
      undefined,
      {},
      opts.idempotencyKey,
    );
  },

  /* ── Dashboard · HU-DAS-01, HU-DAS-02 y HU-DAS-07 ────────────────────────── */

  dashboard: (filters: { from?: string; to?: string; advisorId?: string } = {}) =>
    authed<DashboardSummary>(`/dashboard/summary${toQuery(filters)}`),

  /* ── Bandeja · HU-MSG-02 a HU-MSG-13 ─────────────────────────────────────── */

  listConversations: (filters: ConversationFilters = {}) =>
    authed<ConversationPage>(`/conversations${toQuery(filters)}`),

  /** Actualización periódica de la bandeja: solo lo que cambió. */
  conversationChanges: (
    filters: Omit<ConversationFilters, "page" | "pageSize" | "before" | "beforeId" | "clientId"> & {
      since: string;
    },
  ) => authed<ConversationChanges>(`/conversations/cambios${toQuery(filters)}`),

  conversationCounts: () => authed<ConversationCounts>("/conversations/counts"),

  messagingConnection: () => authed<MessagingConnection>("/conversations/conexion"),

  getConversation: (id: string) => authed<ConversationDetail>(`/conversations/${id}`),

  /** Página de mensajes anteriores al cursor, en orden cronológico. */
  conversationMessages: (
    id: string,
    cursor?: { before: string; beforeId: string },
    limit?: number,
  ) =>
    authed<{ items: InboxMessage[]; hasMore: boolean }>(
      `/conversations/${id}/messages${toQuery({ ...cursor, limit })}`,
    ),

  /** A nombre de quien llama. 409 si otra persona la tomó antes. */
  takeConversation: (id: string) =>
    authed<ConversationSummary>(`/conversations/${id}/tomar`, { method: "POST" }),

  transferConversation: (id: string, toUserId: string, note?: string) =>
    authed<ConversationSummary>(`/conversations/${id}/transferir`, {
      method: "POST",
      body: { toUserId, note },
    }),

  /** Solo Gerente y Administrador. `null` la deja sin asignar. */
  assignConversation: (id: string, advisorId: string | null) =>
    authed<ConversationSummary>(`/conversations/${id}/asesor`, {
      method: "PATCH",
      body: { advisorId },
    }),

  resolveConversation: (id: string) =>
    authed<ConversationSummary>(`/conversations/${id}/resolver`, { method: "POST" }),

  /** Solo Gerente y Administrador. Conserva mensajes y adjuntos. */
  deleteConversation: (id: string) =>
    authed<ConversationSummary>(`/conversations/${id}`, { method: "DELETE" }),

  restoreConversation: (id: string) =>
    authed<ConversationSummary>(`/conversations/${id}/restaurar`, { method: "POST" }),

  /** Solo Gerente y Administrador. No lo retira del teléfono del cliente. */
  deleteConversationMessage: (id: string, messageId: string) =>
    authed<InboxMessage>(`/conversations/${id}/messages/${messageId}`, { method: "DELETE" }),

  restoreConversationMessage: (id: string, messageId: string) =>
    authed<InboxMessage>(`/conversations/${id}/messages/${messageId}/restaurar`, { method: "POST" }),

  /** Solo apaga el contador si quien llama la atiende. */
  markConversationRead: (id: string) =>
    authed<ConversationSummary>(`/conversations/${id}/leida`, { method: "POST" }),

  /**
   * Responder por el canal del hilo · HU-MSG-10.
   *
   * Devuelve el mensaje ya guardado. Ojo: un 201 NO garantiza que el cliente lo
   * haya recibido —puede volver con `deliveryStatus: "failed"` y su motivo—,
   * porque un rechazo de Meta es parte del historial y no un error de la
   * petición. Fuera de la ventana de 24 h responde 409 (HU-MSG-12).
   */
  sendConversationMessage: (id: string, text: string, opts: MutationOptions = {}) =>
    authed<InboxMessage>(`/conversations/${id}/messages`, {
      method: "POST",
      body: { text },
      ...opts,
    }),

  /**
   * Compartir una cotización por el hilo · HU-COT-10.
   *
   * El backend regenera el PDF de la versión vigente y lo manda como documento.
   * Solo WhatsApp y solo con la ventana abierta: fuera de ella responde 409.
   * Si Meta lo acepta, la cotización queda como enviada.
   */
  shareQuote: (id: string, quoteId: string, message?: string, opts: MutationOptions = {}) =>
    authed<InboxMessage>(`/conversations/${id}/cotizacion`, {
      method: "POST",
      body: { quoteId, ...(message ? { message } : {}) },
      // Regenera el PDF y lo sube a Meta antes de responder.
      timeoutMs: 60_000,
      ...opts,
    }),

  /**
   * Foto o archivo por el hilo. Igual que el texto, un 201 no garantiza la
   * entrega: un rechazo de Meta vuelve como mensaje `failed`.
   */
  sendConversationAttachment: async (
    id: string,
    file: File,
    caption?: string,
    opts: MutationOptions = {},
  ) => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiUpload<InboxMessage>(
      `/conversations/${id}/adjunto`,
      file,
      token,
      60_000,
      caption ? { caption } : {},
      opts.idempotencyKey,
    );
  },

  /** Aprobadas en la cuenta de este hilo · HU-HSM-03. Vacío fuera de WhatsApp. */
  conversationTemplates: (id: string) =>
    authed<{ items: SendableTemplate[] }>(`/conversations/${id}/plantillas`),

  /**
   * Enviar una plantilla aprobada · HU-HSM-04.
   *
   * Los valores van por POSICIÓN, en el orden de las variables de la plantilla.
   * Igual que la respuesta libre, puede volver con `failed` y su motivo: un
   * rechazo de Meta es parte del historial, no un error de la petición.
   */
  sendConversationTemplate: (
    id: string,
    templateId: string,
    values: string[],
    opts: MutationOptions = {},
  ) =>
    authed<InboxMessage>(`/conversations/${id}/plantilla`, {
      method: "POST",
      body: { templateId, values },
      ...opts,
    }),
  /* ── Reportes · HU-REP-01 a HU-REP-06 ────────────────────────────────────── */

  /** Qué reportes puede ver quien pregunta: la pantalla no ofrece un 403. */
  reportCatalog: () => authed<{ items: ReportCatalogItem[] }>("/reports"),

  utilityReport: (filters: ReportFilters = {}) =>
    authed<UtilityReport>(`/reports/utilidad${toQuery(filters)}`),

  /** Solo Gerente y Administrador: el Asesor recibe 403 (HU-REP-02). */
  performanceReport: (filters: ReportFilters = {}) =>
    authed<PerformanceReport>(`/reports/desempeno${toQuery(filters)}`),

  funnelReport: (filters: ReportFilters = {}) =>
    authed<FunnelReport>(`/reports/embudo${toQuery(filters)}`),

  channelsReport: (filters: ReportFilters = {}) =>
    authed<ChannelsReport>(`/reports/canales${toQuery(filters)}`),

  /** Dinero esperado por cotizaciones, a hoy (HU-REP-07, DV-12). */
  expectedReport: (filters: ReportFilters = {}) =>
    authed<ExpectedReport>(`/reports/esperado${toQuery(filters)}`),

  /** Cuentas por cobrar con antigüedad, a hoy (HU-REP-08, DV-13). */
  receivablesReport: (filters: ReportFilters = {}) =>
    authed<ReceivablesReport>(`/reports/cobranza${toQuery(filters)}`),

  /** Ventas por sucursal de origen del cliente (HU-REP-09). */
  branchSalesReport: (filters: ReportFilters = {}) =>
    authed<BranchSalesReport>(`/reports/sucursales${toQuery(filters)}`),

  /** Tendencia de 12 meses hasta hoy (HU-REP-12). */
  trendReport: (filters: ReportFilters = {}) =>
    authed<TrendReport>(`/reports/tendencia${toQuery(filters)}`),

  /** Las dos listas de acción del acabado de Ventas. */
  travelAlerts: () =>
    authed<{ departingWithBalance: SaleSummary[]; endedInProgress: SaleSummary[] }>(
      "/reports/alertas-viaje",
    ),

  /**
   * Descarga el XLSX de un reporte · HU-REP-06, DM-12.
   *
   * Pasa por el API y no por un enlace directo: la descarga necesita la sesión,
   * y el backend aplica los mismos permisos que la pantalla.
   */
  downloadReport: async (
    kind: string,
    filters: ReportFilters = {},
    format: "xlsx" | "pdf" = "xlsx",
  ) => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiDownload(`/reports/${kind}/${format}${toQuery(filters)}`, token);
  },

  /** El libro completo del período: una hoja por reporte (HU-REP-11). */
  downloadReportBook: async (filters: ReportFilters = {}, format: "xlsx" | "pdf" = "xlsx") => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiDownload(`/reports/libro/${format}${toQuery(filters)}`, token);
  },

  /** La cartera filtrada, con los mismos filtros del listado · `F6`. */
  downloadClients: async (filters: ClientFilters = {}) => {
    const token = await getIdToken();
    if (!token) throw new Error("La sesión expiró. Volvé a iniciar sesión.");
    return apiDownload(`/clients/xlsx${toQuery(filters)}`, token);
  },

  /** Reasignar o etiquetar varios expedientes · `F3`, HU-CLI-04. */
  bulkUpdateClients: (
    input: {
      clientIds: string[];
      advisorId?: string | null;
      addTagIds?: string[];
    },
    opts: MutationOptions = {},
  ) =>
    authed<{ applied: number; skipped: number; total: number }>("/clients/lote", {
      method: "POST",
      body: input,
      ...opts,
    }),
};

/** Formato de moneda para montos que llegan como string desde Decimal128. */
export function formatMoney(value: string | null): string {
  if (value === null) return "—";
  const amount = Number(value);
  if (Number.isNaN(amount)) return "—";
  return `$${amount.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
}

/**
 * Igual que `formatMoney`, pero con los centavos a la vista.
 *
 * Los cobros se muestran al centavo: un abono de 1,300.50 redondeado a 1,301
 * en la pantalla del saldo hace que las cuentas no cierren contra el
 * comprobante que recibió el cliente.
 */
export function formatAmount(value: string | null): string {
  if (value === null) return "—";
  const amount = Number(value);
  if (Number.isNaN(amount)) return "—";
  return `$${amount.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

/** Porcentaje cobrado de una venta, acotado a 0–100 para la barra de progreso. */
export function paidPercentage(paid: string, total: string): number {
  const paidValue = Number(paid);
  const totalValue = Number(total);
  if (!Number.isFinite(paidValue) || !Number.isFinite(totalValue) || totalValue <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((paidValue / totalValue) * 100)));
}

/** "hace 2 h", "ayer", "5 d" — como en las tarjetas del wireframe. */
/**
 * ¿La próxima acción ya venció? · HU-EXP-02.
 *
 * Se compara contra el FIN del día comprometido, no contra el instante: una
 * fecha de hoy no está vencida hasta que hoy termina. Sin eso, un seguimiento
 * puesto para hoy aparecía en rojo desde la mañana.
 */
export function isFollowUpOverdue(iso: string | null): boolean {
  if (!iso) return false;
  const due = new Date(iso);
  due.setHours(23, 59, 59, 999);
  return due.getTime() < Date.now();
}

export function relativeTime(iso: string | null): string {
  if (!iso) return "—";
  const minutes = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "ahora";
  if (minutes < 60) return `${minutes} m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "ayer";
  if (days < 30) return `${days} d`;
  return new Date(iso).toLocaleDateString("es-SV", { day: "2-digit", month: "short" });
}
