"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { saveStoredFile } from "@/components/SignedFileLink";
import { RelativeTime } from "@/components/RelativeTime";
import { TabPanel, Tabs } from "@/components/Tabs";
import { useSession, type SessionUser } from "@/lib/auth/AuthProvider";
import { ApiError } from "@/lib/api/client";
import {
  crmApi,
  DUPLICATE_REASON_LABEL,
  formatMoney,
  type ConversationDetail,
  type ConversationSummary,
  type ConversationView,
  type InboxMessage,
  type MessagingConnection,
  type QuickReply,
  type QuoteSummary,
  type SendableTemplate,
  type TeamMember,
} from "@/lib/api/crm";
import { BACKOFFICE_URL } from "@/lib/session";
import {
  CHANNEL_LABEL,
  CHANNELS,
  CONVERSATION_STATUS_LABEL,
  QUOTE_STATUS_LABEL,
  SALE_STATUS_LABEL,
  WHATSAPP_WINDOW_HOURS,
  type Channel,
} from "@/lib/domain/enums";
import { useDebouncedValue } from "@/lib/hooks/useDebouncedValue";
import { useIdempotencyKey } from "@/lib/hooks/useIdempotencyKey";
import { usePolling } from "@/lib/hooks/usePolling";
import { useInfiniteTrigger } from "@/lib/hooks/useInfiniteTrigger";
import { useThreadScroll } from "@/lib/hooks/useThreadScroll";
import {
  AssignConversationModal,
  DeleteConversationModal,
  DeleteMessageModal,
  TransferConversationModal,
} from "./modals";
import { useConversationFeed } from "./useConversationFeed";

const CHANNEL_CLASS: Record<Channel, string> = {
  whatsapp: "wa",
  messenger: "ms",
  instagram: "ig",
};

const VIEW_LABEL: Record<ConversationView, string> = {
  unassigned: "Sin asignar",
  mine: "Mías",
  all: "Todas",
  deleted: "Eliminadas",
};

/** "Eliminadas" no es una pestaña: es poco frecuente y se abre desde el pie de la lista. */
const TAB_VIEWS: ConversationView[] = ["unassigned", "mine", "all"];

const STATUS_FILTERS = ["open", "resolved"] as const;

/**
 * Cada cuánto se refrescan la lista y el hilo abierto.
 *
 * Diez segundos es "casi en tiempo real" para una conversación de ventas, y a
 * la vez es poco tráfico: una consulta de lista y una de hilo por pestaña visible.
 */
const POLL_MS = 10_000;
/** Mismo tope que el backend: avisar antes de subir ahorra la espera. */
const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
const WHATSAPP_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
const ATTACHMENT_ACCEPT = ".jpg,.jpeg,.png,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt";
/** Mensajes por tanda en el hilo: la primera pantalla y cada scroll hacia arriba. */
const MESSAGE_PAGE_SIZE = 25;
/** Tandas que el refresco recorre hacia atrás para cerrar un hueco (10 × 25 mensajes). */
const MAX_GAP_PAGES = 10;
/** La conexión con Meta cambia muy de vez en cuando: basta con mirarla cada minuto. */
const CONNECTION_POLL_MS = 60_000;

/**
 * Bandeja de mensajería unificada · wireframe 06 · HU-MSG-02 a HU-MSG-13.
 *
 * Los filtros y la conversación abierta viven en la URL, como en Cotizaciones y
 * Ventas: el expediente enlaza directo a una conversación (HU-EXP-05), volver
 * atrás conserva la vista y un enlace se puede compartir con un compañero.
 */
export function BandejaView() {
  const { user } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();

  const isManager = user?.role === "admin" || user?.role === "manager";
  const requestedView = params.get("vista");
  // Espejo de la regla del backend, que responde 403 a un Asesor en "Eliminadas".
  const view: ConversationView =
    requestedView === "deleted" && isManager
      ? "deleted"
      : (TAB_VIEWS.find((v) => v === requestedView) ?? "unassigned");
  const channel = CHANNELS.find((c) => c === params.get("canal"));
  const selectedId = params.get("conversacion");
  // Estado y asesor solo aplican a "Todas": las otras dos pestañas ya los fijan.
  const status = view === "all" ? STATUS_FILTERS.find((f) => f === params.get("estado")) : undefined;
  const advisorId = view === "all" ? (params.get("asesor") ?? undefined) : undefined;

  const hasActiveFilters = Boolean(channel || status || advisorId);
  // Plegados para dejarle el alto a la lista; abiertos si la URL ya trae filtros.
  const [filtersOpen, setFiltersOpen] = useState(hasActiveFilters);
  const [search, setSearch] = useState(params.get("q") ?? "");
  const debouncedSearch = useDebouncedValue(search.trim());
  const [showContext, setShowContext] = useState(false);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [connection, setConnection] = useState<MessagingConnection | null>(null);

  // Si falla, no se muestra ningún aviso: el aviso ayuda a leer la bandeja, y
  // una bandeja que funciona no puede taparse por no poder explicarse.
  usePolling(
    async () => {
      const next = await crmApi.messagingConnection().catch(() => null);
      if (next) setConnection(next);
    },
    CONNECTION_POLL_MS,
    Boolean(user),
  );

  useEffect(() => {
    // Solo alimenta el filtro por asesor: si falla, el filtro no aparece.
    crmApi.team().then(setTeam).catch(() => undefined);
  }, []);

  const setParams = useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      const query = next.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  // La búsqueda viaja a la URL recién cuando deja de escribirse.
  useEffect(() => {
    if ((params.get("q") ?? "") !== debouncedSearch) setParams({ q: debouncedSearch || null });
  }, [debouncedSearch, params, setParams]);

  // Por tandas de 20, con scroll infinito, y cada diez segundos solo lo que
  // cambió: ver `useConversationFeed`.
  const feed = useConversationFeed(
    { view, channel, status, advisorId, search: debouncedSearch || undefined },
    Boolean(user),
    POLL_MS,
  );
  const list = feed.items;
  const loadMoreRef = useInfiniteTrigger(() => void feed.loadMore(), {
    enabled: feed.hasMore && !feed.loadingMore,
    version: list?.length ?? 0,
    rootSelector: ".inbox-list",
  });

  const select = (id: string | null) => {
    setShowContext(false);
    setParams({ conversacion: id });
  };

  // Estables a propósito: el hilo los usa dentro de efectos.
  const handleChanged = feed.replace;
  const handleDeleted = feed.remove;

  const disconnected = Boolean(connection && connection.status !== "connected");

  return (
    <>
      {connection && disconnected && (
        <ConnectionNotice connection={connection} isAdmin={user?.role === "admin"} />
      )}
      <div
        className={`inbox${disconnected ? " with-notice" : ""}`}
        data-pane={selectedId ? "thread" : "list"}
        data-ctx={showContext ? "open" : "closed"}
      >
        {/* Columna izquierda · lista de conversaciones */}
        <div className="inbox-panel list-panel">
          {view === "deleted" ? (
            <div className="inbox-deleted-head">
              <span>Eliminadas</span>
              <button type="button" className="inbox-link" onClick={() => setParams({ vista: null })}>
                Volver a la bandeja
              </button>
            </div>
          ) : (
            <Tabs
              className="inbox-tabs"
              options={TAB_VIEWS.map((v) => ({ id: v, label: VIEW_LABEL[v] }))}
              value={view}
              onChange={(next) => setParams({ vista: next === "unassigned" ? null : next })}
              label="Vista de la bandeja"
              idPrefix="bandeja"
            />
          )}

          <div className="inbox-filters">
            <div className="inbox-search">
              <label className="sr-only" htmlFor="inboxSearch">
                Buscar contacto
              </label>
              <input
                id="inboxSearch"
                className="input"
                type="search"
                placeholder="Buscar contacto…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <button
                type="button"
                className={`btn ghost tiny inbox-filter-toggle${hasActiveFilters ? " is-active" : ""}`}
                aria-expanded={filtersOpen}
                aria-controls="inboxFilterPanel"
                onClick={() => setFiltersOpen((open) => !open)}
              >
                <Icon name="filter" />
                Filtros
                {hasActiveFilters && <span className="inbox-filter-dot" aria-label="con filtros activos" />}
              </button>
            </div>

            {filtersOpen && (
              <div className="inbox-filter-panel" id="inboxFilterPanel">
                <label className="sr-only" htmlFor="inboxChannel">
                  Canal
                </label>
                <select
                  id="inboxChannel"
                  className="input"
                  value={channel ?? ""}
                  onChange={(event) => setParams({ canal: event.target.value || null })}
                >
                  <option value="">Todos los canales</option>
                  {CHANNELS.map((c) => (
                    <option key={c} value={c}>
                      {CHANNEL_LABEL[c]}
                    </option>
                  ))}
                </select>
                {view === "all" && (
                  <>
                    <label className="sr-only" htmlFor="inboxStatus">
                      Estado
                    </label>
                    <select
                      id="inboxStatus"
                      className="input"
                      value={status ?? ""}
                      onChange={(event) => setParams({ estado: event.target.value || null })}
                    >
                      <option value="">Todos los estados</option>
                      <option value="open">Solo abiertas</option>
                      <option value="resolved">Solo resueltas</option>
                    </select>
                    <label className="sr-only" htmlFor="inboxAdvisor">
                      Asesor
                    </label>
                    <select
                      id="inboxAdvisor"
                      className="input"
                      value={advisorId ?? ""}
                      onChange={(event) => setParams({ asesor: event.target.value || null })}
                    >
                      <option value="">Todos los asesores</option>
                      {team.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.fullName}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {hasActiveFilters && (
                  <button
                    type="button"
                    className="inbox-link"
                    onClick={() => setParams({ canal: null, estado: null, asesor: null })}
                  >
                    Quitar filtros
                  </button>
                )}
              </div>
            )}
          </div>

          <ConversationListBody view={view}>
            {feed.error && (
              <div className="inbox-empty" role="alert">
                <span style={{ color: "var(--red)" }}>{feed.error}</span>
                <button type="button" className="btn ghost tiny" onClick={() => void feed.refresh()}>
                  Reintentar
                </button>
              </div>
            )}

            {!list && !feed.error && <div className="inbox-empty">Cargando conversaciones…</div>}

            {list?.map((conversation) => (
              <ConversationRow
                key={conversation.id}
                conversation={conversation}
                selected={conversation.id === selectedId}
                user={user}
                onSelect={() => select(conversation.id)}
              />
            ))}

            {list && list.length === 0 && (
              <div className="inbox-empty">
                {emptyMessage(view, Boolean(debouncedSearch || channel || status || advisorId))}
              </div>
            )}

            {list && feed.hasMore && (
              <div style={{ padding: 12, textAlign: "center" }}>
                {/* Se pide sola al acercarse; el botón queda para el teclado. */}
                <button
                  ref={loadMoreRef}
                  type="button"
                  className="btn ghost tiny"
                  disabled={feed.loadingMore}
                  onClick={() => void feed.loadMore()}
                >
                  {feed.loadingMore ? "Cargando…" : "Cargar más chats"}
                </button>
              </div>
            )}
          </ConversationListBody>

          {isManager && view !== "deleted" && (
            <div className="inbox-list-foot">
              <button type="button" className="inbox-link" onClick={() => setParams({ vista: "deleted" })}>
                <Icon name="trash" width={12} height={12} /> Ver eliminadas
              </button>
            </div>
          )}
        </div>

        {selectedId ? (
          <ConversationPanes
            key={selectedId}
            conversationId={selectedId}
            user={user}
            showContext={showContext}
            onToggleContext={() => setShowContext((open) => !open)}
            onBack={() => select(null)}
            onChanged={handleChanged}
            onDeleted={(id) => {
              handleDeleted(id);
              select(null);
            }}
          />
        ) : (
          <div className="inbox-panel thread-panel">
            <div className="inbox-empty" style={{ margin: "auto" }}>
              <Icon name="mail" width={28} height={28} style={{ color: "var(--text-faint)" }} />
              Elegí una conversación de la lista para ver el hilo.
            </div>
          </div>
        )}
      </div>
    </>
  );
}

/** "Eliminadas" no tiene pestaña que lo rotule: un panel de pestaña quedaría huérfano. */
function ConversationListBody({
  view,
  children,
}: {
  view: ConversationView;
  children: React.ReactNode;
}) {
  if (view === "deleted") {
    return (
      <div className="inbox-list" role="region" aria-label="Conversaciones eliminadas" tabIndex={0}>
        {children}
      </div>
    );
  }
  return (
    <TabPanel id={view} idPrefix="bandeja" className="inbox-list">
      {children}
    </TabPanel>
  );
}

const CONNECTION_COPY: Record<
  Exclude<MessagingConnection["status"], "connected">,
  { title: string; body: string; tone: "info" | "error" }
> = {
  not_configured: {
    title: "La mensajería todavía no está conectada con Meta.",
    body: "Cuando se registren las cuentas de WhatsApp, Messenger e Instagram, las conversaciones van a llegar acá solas. Mientras tanto la bandeja queda vacía.",
    tone: "info",
  },
  pending: {
    title: "Las cuentas de Meta están registradas pero todavía no llegó ningún mensaje.",
    body: "Falta verificar la conexión o suscribir el webhook en la consola de Meta.",
    tone: "info",
  },
  error: {
    title: "La conexión con Meta está fallando.",
    body: "La última verificación de las cuentas dio error, así que los mensajes nuevos podrían no estar llegando.",
    tone: "error",
  },
};

/**
 * Por qué la bandeja está vacía · decisión del 16 sep 2026.
 *
 * La bandeja se publica aunque Meta no esté conectada. Sin este aviso, un equipo
 * que la abre en su primera semana ve una pantalla vacía y concluye que el CRM no
 * funciona. El Administrador recibe además el camino para arreglarlo.
 */
function ConnectionNotice({
  connection,
  isAdmin,
}: {
  connection: MessagingConnection;
  isAdmin: boolean;
}) {
  if (connection.status === "connected") return null;
  const copy = CONNECTION_COPY[connection.status];

  return (
    <div className={`auth-alert ${copy.tone} inbox-notice`} role="status">
      <Icon name={copy.tone === "error" ? "target" : "globe"} />
      <div>
        <b>{copy.title}</b> {copy.body}{" "}
        {isAdmin ? (
          <a href={`${BACKOFFICE_URL}/integraciones`} target="_blank" rel="noreferrer">
            Ir a Integraciones
          </a>
        ) : (
          "Si tenés dudas, consultalo con el Administrador."
        )}
      </div>
    </div>
  );
}

function emptyMessage(view: ConversationView, filtered: boolean): string {
  if (filtered) return "Ninguna conversación coincide con los filtros elegidos.";
  if (view === "unassigned") {
    return "No hay conversaciones esperando. Cuando un cliente escriba por WhatsApp, Messenger o Instagram, aparece acá hasta que alguien la tome.";
  }
  if (view === "mine") return "No tenés conversaciones abiertas a tu cargo.";
  if (view === "deleted") return "No hay chats eliminados.";
  return "Todavía no llegó ninguna conversación.";
}

/* ──────────────────────────────── Fila ────────────────────────────────────── */

function ConversationRow({
  conversation,
  selected,
  user,
  onSelect,
}: {
  conversation: ConversationSummary;
  selected: boolean;
  user: SessionUser | null;
  onSelect: () => void;
}) {
  const name = conversation.client?.fullName ?? "Contacto sin expediente";
  const mine = conversation.advisor?.id === user?.id;
  const deleted = Boolean(conversation.deletedAt);

  return (
    <button
      type="button"
      className="inbox-item"
      // `aria-current` y no `aria-selected`: un botón no admite el segundo.
      aria-current={selected ? "true" : undefined}
      aria-label={`${name}, ${CHANNEL_LABEL[conversation.channel]}${conversation.unreadCount ? `, ${conversation.unreadCount} sin leer` : ""}`}
      onClick={onSelect}
    >
      <span className="av">
        {conversation.client?.initials ?? "··"}
      </span>
      <span className="body">
        <span className="top">
          <span className="nm">{name}</span>
          <time className="tm" dateTime={conversation.lastMessageAt} title={absolute(conversation.lastMessageAt)}>
            <RelativeTime iso={conversation.lastMessageAt} />
          </time>
        </span>
        <span className="prev">{conversation.lastMessagePreview ?? "—"}</span>
        <span className="inbox-item-tags">
          {/* El canal se escribe: un punto de color sobre el avatar se leía como "en línea". */}
          <span className={`chip ${CHANNEL_CLASS[conversation.channel]}`}>
            {CHANNEL_LABEL[conversation.channel]}
          </span>
          {deleted && <span className="chip red">Eliminada</span>}
          {!deleted && !conversation.advisor && conversation.status !== "resolved" && (
            <span className="chip amber">Sin asignar</span>
          )}
          {!deleted && conversation.advisor && !mine && conversation.status !== "resolved" && (
            <span className="chip navy">{conversation.advisor.fullName}</span>
          )}
          {!deleted && conversation.status === "resolved" && (
            <span className="chip green">Resuelta</span>
          )}
          {/* El contador solo significa algo para quien la atiende: es lo que
              esa persona no leyó. */}
          {!deleted && conversation.unreadCount > 0 && (mine || !conversation.advisor) && (
            <span className="inbox-unread">{conversation.unreadCount}</span>
          )}
        </span>
      </span>
    </button>
  );
}

/* ─────────────────────────── Hilo y contexto ──────────────────────────────── */

function ConversationPanes({
  conversationId,
  user,
  showContext,
  onToggleContext,
  onBack,
  onChanged,
  onDeleted,
}: {
  conversationId: string;
  user: SessionUser | null;
  showContext: boolean;
  onToggleContext: () => void;
  onBack: () => void;
  onChanged: (updated: ConversationSummary) => void;
  onDeleted: (id: string) => void;
}) {
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletingMessage, setDeletingMessage] = useState<InboxMessage | null>(null);
  // Una vez que la persona pidió mensajes anteriores, "hay más" lo decide esa
  // paginación y no el refresco de la página más reciente.
  const loadedOlder = useRef(false);
  const threadScroll = useThreadScroll(messages);
  // Lo ya cargado, a mano para el refresco sin volverlo a crear en cada mensaje.
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  /**
   * Refresco periódico: el detalle y la página más reciente de mensajes.
   *
   * Los mensajes se MEZCLAN por id con los ya cargados en vez de reemplazarlos:
   * si la persona subió a leer mensajes viejos, el refresco no se los puede
   * sacar de la pantalla.
   */
  const refresh = useCallback(async () => {
    try {
      const [nextDetail, latest] = await Promise.all([
        crmApi.getConversation(conversationId),
        crmApi.conversationMessages(conversationId, undefined, MESSAGE_PAGE_SIZE),
      ]);
      // Si llegaron más mensajes de los que caben en una tanda (la pestaña
      // estuvo oculta y el refresco en pausa), la más reciente no empalma con
      // lo ya cargado y quedaba un hueco en medio del hilo que nada rellenaba.
      // Se sigue hacia atrás hasta empalmar, con tope para no bajar un hilo
      // entero de una vez.
      let items = latest.items;
      let more = latest.hasMore;
      const known = new Set(messagesRef.current.map((message) => message.id));
      for (
        let pages = 0;
        known.size > 0 &&
        more &&
        items.length > 0 &&
        !items.some((message) => known.has(message.id)) &&
        pages < MAX_GAP_PAGES;
        pages += 1
      ) {
        const older = await crmApi.conversationMessages(
          conversationId,
          { before: items[0].occurredAt, beforeId: items[0].id },
          MESSAGE_PAGE_SIZE,
        );
        items = [...older.items, ...items];
        more = older.hasMore;
      }

      setDetail(nextDetail);
      setMessages((current) => mergeMessages(current, items));
      if (!loadedOlder.current) setHasMore(latest.hasMore);
      setError(null);
    } catch (caught) {
      setError(
        caught instanceof ApiError && caught.status === 404
          ? "Esta conversación ya no existe."
          : "No se pudo cargar la conversación.",
      );
    }
  }, [conversationId]);

  usePolling(refresh, POLL_MS);

  // Quien la atiende la abre: se apaga su contador. Otro que mira, no.
  useEffect(() => {
    if (!detail || !user || detail.deletedAt || detail.unreadCount === 0 || detail.advisor?.id !== user.id) {
      return;
    }
    crmApi
      .markConversationRead(detail.id)
      .then((updated) => {
        setDetail((current) => (current ? { ...current, unreadCount: updated.unreadCount } : current));
        onChanged(updated);
      })
      .catch(() => undefined);
  }, [detail, user, onChanged]);

  async function loadOlder() {
    const oldest = messages[0];
    if (!oldest || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const page = await crmApi.conversationMessages(
        conversationId,
        { before: oldest.occurredAt, beforeId: oldest.id },
        MESSAGE_PAGE_SIZE,
      );
      loadedOlder.current = true;
      threadScroll.keepPositionOnPrepend();
      setMessages((current) => mergeMessages(page.items, current));
      setHasMore(page.hasMore);
    } catch {
      // Sin aviso: el botón sigue ahí y el próximo scroll lo vuelve a intentar.
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  }

  // Al subir hasta el principio, como en WhatsApp Web: los anteriores llegan
  // solos y la posición se conserva (`keepPositionOnPrepend`).
  const olderRef = useInfiniteTrigger(() => void loadOlder(), {
    enabled: hasMore && !loadingOlder && messages.length > 0,
    version: messages.length,
    rootSelector: ".thread-body",
    margin: 160,
  });

  async function run(action: () => Promise<ConversationSummary>) {
    setBusy(true);
    setActionError(null);
    try {
      onChanged(await action());
      await refresh();
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : "No se pudo completar la acción.");
      // Un 409 dice que el estado cambió: se muestra el real.
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  /** Pinta el mensaje y actualiza el extracto de la lista, que pudo haber cambiado. */
  function applyMessageChange(message: InboxMessage) {
    setMessages((current) => mergeMessages(current, [message]));
    void crmApi
      .getConversation(conversationId)
      .then((next) => {
        setDetail(next);
        onChanged(next);
      })
      .catch(() => undefined);
  }

  async function restoreMessage(message: InboxMessage) {
    setActionError(null);
    try {
      applyMessageChange(await crmApi.restoreConversationMessage(conversationId, message.id));
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : "No se pudo restaurar el mensaje.");
    }
  }

  if (error) {
    return (
      <div className="inbox-panel thread-panel">
        <div className="inbox-empty" style={{ margin: "auto" }}>
          <span style={{ color: "var(--red)" }}>{error}</span>
          <button type="button" className="btn ghost tiny" onClick={onBack}>
            Volver a la lista
          </button>
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="inbox-panel thread-panel">
        <div className="inbox-empty" style={{ margin: "auto" }}>
          Cargando conversación…
        </div>
      </div>
    );
  }

  const isManager = user?.role === "admin" || user?.role === "manager";
  const attendsIt = Boolean(user && detail.advisor?.id === user.id);
  // Espejo de la matriz 4.2; el backend lo vuelve a comprobar en cada acción.
  const canHandle = isManager || attendsIt;
  // Se lo puede quitar el administrador a cada asesor desde el backoffice.
  const canTransfer = canHandle && user?.canTransferConversations !== false;
  const name = detail.client?.fullName ?? "Contacto sin expediente";
  const deleted = Boolean(detail.deletedAt);

  return (
    <>
      <div className="inbox-panel thread-panel">
        <div className="thread-head">
          <button type="button" className="iconbtn inbox-back" aria-label="Volver a la lista" onClick={onBack}>
            <Icon name="arrow-right" style={{ transform: "rotate(180deg)" }} />
          </button>
          <span className="avatar o1">{detail.client?.initials ?? "··"}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="thread-title">
              <b>{name}</b>
              <span className={`chip ${CHANNEL_CLASS[detail.channel]}`}>{CHANNEL_LABEL[detail.channel]}</span>
            </div>
            <div className="thread-sub">
              {CONVERSATION_STATUS_LABEL[detail.status]}
              {" · "}
              {detail.advisor ? `Atiende ${attendsIt ? "vos" : detail.advisor.fullName}` : "Sin asignar"}
            </div>
          </div>

          <div className="thread-actions">
            {deleted && (
              <button
                type="button"
                className="btn primary tiny"
                disabled={busy}
                onClick={() => void run(() => crmApi.restoreConversation(detail.id))}
              >
                <Icon name="check" />
                Restaurar
              </button>
            )}
            {!deleted && !detail.advisor && (
              <button
                type="button"
                className="btn primary tiny"
                disabled={busy}
                onClick={() => void run(() => crmApi.takeConversation(detail.id))}
              >
                <Icon name="check" />
                Tomar
              </button>
            )}
            {!deleted && canTransfer && detail.advisor && (
              <button type="button" className="btn ghost tiny" disabled={busy} onClick={() => setTransferring(true)}>
                <Icon name="arrow-right" />
                Transferir
              </button>
            )}
            {!deleted && isManager && (
              <button type="button" className="btn ghost tiny" disabled={busy} onClick={() => setAssigning(true)}>
                <Icon name="users" />
                Reasignar
              </button>
            )}
            {!deleted && canHandle && detail.advisor && detail.status !== "resolved" && (
              <button
                type="button"
                className="btn ghost tiny"
                disabled={busy}
                onClick={() => void run(() => crmApi.resolveConversation(detail.id))}
              >
                <Icon name="check" />
                Resolver
              </button>
            )}
            {!deleted && isManager && (
              <button type="button" className="btn ghost tiny" disabled={busy} onClick={() => setDeleting(true)}>
                <Icon name="trash" />
                Eliminar
              </button>
            )}
            <button type="button" className="btn ghost tiny inbox-ctx-toggle" onClick={onToggleContext}>
              <Icon name="folder" />
              {showContext ? "Ver hilo" : "Cliente"}
            </button>
          </div>
        </div>

        {detail.deletedAt && (
          <div className="auth-alert info thread-alert" role="status">
            <Icon name="trash" />
            <div>
              Chat eliminado{detail.deletedBy ? ` por ${detail.deletedBy.fullName}` : ""} (
              {absolute(detail.deletedAt)}). Si el cliente vuelve a escribir, reaparece solo.
            </div>
          </div>
        )}

        {actionError && (
          <div className="auth-alert error dismissable thread-alert" role="alert">
            <Icon name="target" />
            <div>{actionError}</div>
            <button type="button" className="iconbtn" aria-label="Cerrar aviso" onClick={() => setActionError(null)}>
              <Icon name="x" />
            </button>
          </div>
        )}

        <div className="thread-body" aria-live="polite" ref={threadScroll.viewportRef}>
          <div className="thread-content" ref={threadScroll.contentRef}>
            {hasMore && (
              <button
                ref={olderRef}
                type="button"
                className="btn ghost tiny"
                style={{ alignSelf: "center" }}
                disabled={loadingOlder}
                onClick={() => void loadOlder()}
              >
                {loadingOlder ? "Cargando…" : "Ver mensajes anteriores"}
              </button>
            )}
            {messages.length === 0 && <span className="thread-daysep">Sin mensajes todavía</span>}
            {withDaySeparators(messages).map((entry) =>
              entry.kind === "day" ? (
                <span key={entry.key} className="thread-daysep">
                  {entry.label}
                </span>
              ) : (
                <MessageBubble
                  key={entry.message.id}
                  message={entry.message}
                  canModerate={isManager && !deleted}
                  onDelete={setDeletingMessage}
                  onRestore={restoreMessage}
                />
              ),
            )}
          </div>
          {threadScroll.hasNew && (
            <button type="button" className="thread-new-message" onClick={threadScroll.toBottom}>
              <Icon name="arrow-right" width={12} height={12} style={{ transform: "rotate(90deg)" }} />
              Mensaje nuevo
            </button>
          )}
        </div>

        {!deleted && (
          <Composer
            conversation={detail}
            onSent={(message) => {
              threadScroll.revealNext();
              setMessages((current) => mergeMessages(current, [message]));
            }}
          />
        )}
      </div>

      <div className="inbox-panel ctx-panel">
        <ContextPanel detail={detail} onClose={onToggleContext} />
      </div>

      {transferring && (
        <TransferConversationModal
          conversation={detail}
          onClose={() => setTransferring(false)}
          onDone={(updated) => {
            setTransferring(false);
            onChanged(updated);
            void refresh();
          }}
        />
      )}

      {deleting && (
        <DeleteConversationModal
          conversation={detail}
          onClose={() => setDeleting(false)}
          onDone={() => onDeleted(detail.id)}
        />
      )}

      {deletingMessage && (
        <DeleteMessageModal
          conversationId={detail.id}
          message={deletingMessage}
          onClose={() => setDeletingMessage(null)}
          onDone={(message) => {
            setDeletingMessage(null);
            applyMessageChange(message);
          }}
        />
      )}

      {assigning && (
        <AssignConversationModal
          conversation={detail}
          onClose={() => setAssigning(false)}
          onDone={(updated) => {
            setAssigning(false);
            onChanged(updated);
            void refresh();
          }}
        />
      )}
    </>
  );
}

/** Une dos tandas de mensajes sin repetir y en orden cronológico. */
function mergeMessages(first: InboxMessage[], second: InboxMessage[]): InboxMessage[] {
  const byId = new Map<string, InboxMessage>();
  for (const message of [...first, ...second]) byId.set(message.id, message);
  return [...byId.values()].sort(
    (a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id),
  );
}

type ThreadEntry =
  | { kind: "day"; key: string; label: string }
  | { kind: "message"; message: InboxMessage };

function withDaySeparators(messages: InboxMessage[]): ThreadEntry[] {
  const entries: ThreadEntry[] = [];
  let lastDay = "";
  for (const message of messages) {
    const date = new Date(message.occurredAt);
    const day = date.toDateString();
    if (day !== lastDay) {
      entries.push({ kind: "day", key: `day-${day}`, label: dayLabel(date) });
      lastDay = day;
    }
    entries.push({ kind: "message", message });
  }
  return entries;
}

function dayLabel(date: Date): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Hoy";
  if (date.toDateString() === yesterday.toDateString()) return "Ayer";
  return date.toLocaleDateString("es-SV", { weekday: "long", day: "numeric", month: "long" });
}

function absolute(iso: string): string {
  return new Date(iso).toLocaleString("es-SV", { dateStyle: "medium", timeStyle: "short" });
}

const MEDIA_LABEL: Record<NonNullable<InboxMessage["media"]>["kind"], string> = {
  image: "Imagen",
  video: "Video",
  audio: "Audio",
  sticker: "Sticker",
  document: "Documento",
};

const DELIVERY_MARK: Partial<Record<InboxMessage["deliveryStatus"], string>> = {
  sent: " ✓",
  delivered: " ✓✓",
  read: " ✓✓",
  queued: " · enviando…",
};

/**
 * El motivo del fallo, dicho para quien atiende.
 *
 * El backend ya guarda el motivo traducido y con la acción que corresponde, así
 * que lo normal es que este helper solo le ponga el prefijo. Sigue traduciendo
 * por dos razones:
 *
 *  - los mensajes que ya están en los hilos guardaron el texto crudo de Meta,
 *    en inglés ("Authentication Error"), y el historial también se lee;
 *  - los errores de configuración llegan con el nombre de la variable que
 *    falta: preciso para quien despliega, inútil para quien atiende.
 *
 * El texto técnico queda en el `title`, al alcance de quien lo necesite.
 */
function failureNote(reason: string | null): string {
  if (!reason) return "No se envió";
  return `No se envió · ${failureText(reason)}`;
}

function failureText(reason: string): string {
  if (/no está definida en el servidor|META_[A-Z_]+/.test(reason)) {
    return "falta conectar WhatsApp, avisale al administrador";
  }
  if (/authentication error|access token|oauth/i.test(reason)) {
    return "el token de WhatsApp venció, avisale al administrador";
  }
  if (/no respondió|tiempo de espera/i.test(reason)) return "Meta no respondió a tiempo";
  if (/límite|rate limit/i.test(reason)) {
    return "demasiados envíos seguidos, probá en un momento";
  }
  return reason;
}

function MessageBubble({
  message,
  canModerate,
  onDelete,
  onRestore,
}: {
  message: InboxMessage;
  canModerate: boolean;
  onDelete: (message: InboxMessage) => void;
  onRestore: (message: InboxMessage) => void;
}) {
  if (message.messageType === "system") {
    return <span className="thread-system">{message.text}</span>;
  }

  if (message.deleted) {
    return <DeletedBubble message={message} canRestore={canModerate} onRestore={onRestore} />;
  }

  const time = new Date(message.occurredAt).toLocaleTimeString("es-SV", {
    hour: "2-digit",
    minute: "2-digit",
  });

  /*
   * Un saliente que NO salió se marca en la burbuja, no solo en el aviso del
   * cuadro de respuesta: ese aviso se va con la siguiente pulsación y el
   * mensaje se queda en el hilo idéntico a uno entregado. El asesor creería
   * que el cliente lo recibió, que es justo lo que no puede pasar en un hilo
   * de atención.
   */
  const failed = message.direction === "outbound" && message.deliveryStatus === "failed";

  const bubble = (
    <div
      className={`bubble ${message.direction === "inbound" ? "in" : "out"}${failed ? " failed" : ""}`}
    >
      <MessageContent message={message} />
      <time className="meta" dateTime={message.occurredAt} title={absolute(message.occurredAt)}>
        {time}
        {message.direction === "outbound" && (DELIVERY_MARK[message.deliveryStatus] ?? "")}
        {message.sentOutsideCrm && " · enviado fuera del CRM"}
        {message.sentBy && ` · ${message.sentBy.fullName}`}
      </time>
    </div>
  );

  // La nota del fallo va FUERA de la burbuja: dentro, su largo decidía el ancho
  // del mensaje y un error de dos líneas hacía la burbuja más grande que
  // cualquier respuesta enviada con éxito.
  const body = failed ? (
    <div className="bubble-failed-wrap">
      {bubble}
      <span className="bubble-failed" title={message.failureReason ?? undefined}>
        <Icon name="target" width={10} height={10} />
        <span>{failureNote(message.failureReason)}</span>
      </span>
    </div>
  ) : (
    bubble
  );

  if (!canModerate) return body;

  return (
    <div className={`bubble-row ${message.direction === "inbound" ? "in" : "out"}`}>
      {body}
      <button
        type="button"
        className="bubble-action"
        aria-label="Eliminar este mensaje"
        title="Eliminar este mensaje"
        onClick={() => onDelete(message)}
      >
        <Icon name="trash" />
      </button>
    </div>
  );
}

/** Adjunto y texto del mensaje: lo comparten la burbuja y el original de uno eliminado. */
function MessageContent({ message }: { message: InboxMessage }) {
  const media = message.media;
  const [imageFailed, setImageFailed] = useState(false);
  // Estable: `BubbleImage` lo usa en un efecto, y el hilo se redibuja con cada refresco.
  const markImageFailed = useCallback(() => setImageFailed(true), []);
  const showImage = Boolean(
    media &&
      !imageFailed &&
      (media.fileId || media.temporaryUrl) &&
      (media.kind === "image" || media.mimeType?.startsWith("image/")),
  );

  return (
    <>
      {media && showImage && (
        <BubbleImage
          fileId={media.fileId}
          temporaryUrl={media.temporaryUrl}
          filename={media.filename}
          onUnavailable={markImageFailed}
        />
      )}
      {media && !showImage && (
        <div className="bubble-media">
          <Icon name={media.kind === "document" ? "paperclip" : "image"} />
          <span>
            {MEDIA_LABEL[media.kind]}
            {media.filename ? `: ${media.filename}` : ""}
          </span>
          {media.fileId ? (
            <AttachmentLink fileId={media.fileId} />
          ) : media.temporaryUrl ? (
            // Respaldo: el enlace que Meta manda en el evento, que caduca en
            // minutos. Solo queda cuando la descarga no pudo hacerse.
            <a href={media.temporaryUrl} target="_blank" rel="noreferrer">
              Abrir
            </a>
          ) : (
            // DM-10 deja fuera audio, video y stickers en la primera versión.
            <span className="bubble-media-note">sin vista previa</span>
          )}
        </div>
      )}
      {message.text && <span style={{ whiteSpace: "pre-wrap" }}>{message.text}</span>}
    </>
  );
}

/**
 * La marca que queda en el hilo. Al Asesor el API no le manda el contenido, así que
 * "Ver original" solo aparece si hay algo que mostrar.
 */
function DeletedBubble({
  message,
  canRestore,
  onRestore,
}: {
  message: InboxMessage;
  canRestore: boolean;
  onRestore: (message: InboxMessage) => void;
}) {
  const [showOriginal, setShowOriginal] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const hasOriginal = Boolean(message.text || message.media);
  const time = new Date(message.occurredAt).toLocaleTimeString("es-SV", {
    hour: "2-digit",
    minute: "2-digit",
  });

  async function restore() {
    setRestoring(true);
    await onRestore(message);
    setRestoring(false);
  }

  return (
    <div className={`bubble deleted ${message.direction === "inbound" ? "in" : "out"}`}>
      <span className="bubble-deleted-label">
        <Icon name="trash" width={12} height={12} />
        Mensaje eliminado
      </span>
      {showOriginal && (
        <div className="bubble-deleted-original">
          <MessageContent message={message} />
        </div>
      )}
      <time className="meta" dateTime={message.occurredAt} title={absolute(message.occurredAt)}>
        {time}
        {message.deleted?.by && ` · eliminado por ${message.deleted.by.fullName}`}
      </time>
      {(hasOriginal || canRestore) && (
        <div className="bubble-deleted-actions">
          {hasOriginal && (
            <button
              type="button"
              className="bubble-media-open"
              aria-expanded={showOriginal}
              onClick={() => setShowOriginal((open) => !open)}
            >
              {showOriginal ? "Ocultar original" : "Ver original"}
            </button>
          )}
          {canRestore && (
            <button
              type="button"
              className="bubble-media-open"
              disabled={restoring}
              onClick={() => void restore()}
            >
              {restoring ? "Restaurando…" : "Restaurar"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Foto dentro de la burbuja; al tocarla se ve en grande.
 *
 * La URL firmada se pide cuando la burbuja está por entrar en pantalla: un hilo con
 * muchas fotos no pide decenas de enlaces que quizá nadie llegue a ver. Caduca a los
 * 15 minutos, así que si el navegador la rechaza se pide otra una vez; si vuelve a
 * fallar, o era el enlace temporal de Meta, la burbuja vuelve a la fila con el nombre.
 */
function BubbleImage({
  fileId,
  temporaryUrl,
  filename,
  onUnavailable,
}: {
  fileId: string | null;
  temporaryUrl: string | null;
  filename: string | null;
  onUnavailable: () => void;
}) {
  const frame = useRef<HTMLButtonElement>(null);
  const retried = useRef(false);
  const [near, setNear] = useState(false);
  const [src, setSrc] = useState<string | null>(fileId ? null : temporaryUrl);
  const [loaded, setLoaded] = useState(false);
  const [viewing, setViewing] = useState(false);
  const alt = filename ? `Imagen: ${filename}` : "Imagen del mensaje";

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: "300px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const requestUrl = useCallback(async () => {
    if (!fileId) return;
    try {
      setSrc((await crmApi.fileUrl(fileId)).url);
    } catch {
      onUnavailable();
    }
  }, [fileId, onUnavailable]);

  useEffect(() => {
    if (near && !src) void requestUrl();
    // `src` queda fuera: solo se pide al acercarse; el reintento lo hace onError.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [near, requestUrl]);

  function handleError() {
    if (fileId && !retried.current) {
      retried.current = true;
      void requestUrl();
    } else {
      onUnavailable();
    }
  }

  return (
    <>
      <button
        ref={frame}
        type="button"
        className={`bubble-image${loaded ? " is-loaded" : ""}`}
        aria-label={`Ver en grande. ${alt}`}
        disabled={!loaded}
        onClick={() => setViewing(true)}
      >
        {near && src && (
          // eslint-disable-next-line @next/next/no-img-element -- URL firmada de Storage, sin optimizador
          <img src={src} alt={alt} onLoad={() => setLoaded(true)} onError={handleError} />
        )}
      </button>

      {/* En el `body`: dentro de la burbuja heredaría su color y su tamaño de letra. */}
      {viewing &&
        src &&
        createPortal(
          <ImageViewer
            src={src}
            alt={alt}
            fileId={fileId}
            filename={filename}
            onClose={() => setViewing(false)}
            onError={() => {
              setViewing(false);
              handleError();
            }}
          />,
          document.body,
        )}
    </>
  );
}

function ImageViewer({
  src,
  alt,
  fileId,
  filename,
  onClose,
  onError,
}: {
  src: string;
  alt: string;
  fileId: string | null;
  filename: string | null;
  onClose: () => void;
  onError: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  async function save() {
    if (!fileId) return;
    setSaving(true);
    setSaveFailed(false);
    try {
      await saveStoredFile(fileId, filename ?? "imagen.jpg");
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={filename ?? "Imagen"} onClose={onClose} wide>
      {/* eslint-disable-next-line @next/next/no-img-element -- URL firmada de Storage, sin optimizador */}
      <img className="image-viewer" src={src} alt={alt} onError={onError} />
      {fileId && (
        <div className="modal-foot">
          {saveFailed && (
            <span style={{ fontSize: 12, color: "var(--red)" }} role="alert">
              No se pudo descargar.
            </span>
          )}
          <button type="button" className="btn ghost" onClick={() => void save()} disabled={saving}>
            <Icon name="download" />
            {saving ? "Descargando…" : "Descargar"}
          </button>
        </div>
      )}
    </Modal>
  );
}

/* ────────────────────────────── Respuesta ─────────────────────────────────── */

/** Tope de un mensaje de texto en WhatsApp. */
const MESSAGE_MAX_LENGTH = 4096;

/**
 * Cuadro de respuesta · HU-MSG-10 y HU-MSG-12.
 *
 * El envío NO es optimista a propósito. El mensaje aparece en el hilo cuando el
 * backend confirma que lo guardó, porque el resultado que importa —enviado,
 * entregado o fallido— solo lo sabe él. Pintarlo antes obligaría a despintarlo
 * ante un rechazo de Meta, y un mensaje que se borra solo es peor que uno que
 * tarda medio segundo en aparecer.
 *
 * Un 201 con `failed` NO es un error de la petición: el mensaje entra al hilo
 * con su motivo a la vista. Solo la ventana cerrada (409) se muestra como aviso.
 */
function Composer({
  conversation,
  onSent,
}: {
  conversation: ConversationDetail;
  onSent: (message: InboxMessage) => void;
}) {
  const replyWindow = useMemo(() => windowState(conversation), [conversation]);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usingTemplate, setUsingTemplate] = useState(false);
  const [sharingQuote, setSharingQuote] = useState(false);
  const [pickingReply, setPickingReply] = useState(false);
  const [attachment, setAttachment] = useState<File | null>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Un Enter repetido o un reintento tras "no respondió a tiempo" no manda el
  // mismo texto dos veces al cliente: el backend devuelve el primer envío.
  const idem = useIdempotencyKey();

  const canSend = replyWindow.open && text.trim().length > 0 && !sending;

  /*
   * Con la ventana cerrada, WhatsApp solo acepta una plantilla aprobada. Es el
   * único camino que queda, así que el cuadro se convierte en el selector en vez
   * de dejar un campo deshabilitado que no explica qué hacer.
   */
  const windowClosed = conversation.channel === "whatsapp" && !replyWindow.open;

  /*
   * Compartir la cotización es un envío de texto libre con un PDF encima, así
   * que vive bajo las mismas reglas: WhatsApp y ventana abierta. Fuera de eso ni
   * se ofrece, porque el único camino es reabrir con una plantilla.
   */
  const canShareQuote =
    conversation.channel === "whatsapp" && replyWindow.open && Boolean(conversation.client);

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    try {
      const body = text.trim();
      const message = await crmApi.sendConversationMessage(conversation.id, body, {
        idempotencyKey: idem.keyFor({ conversation: conversation.id, text: body }),
      });
      idem.renew();
      setText("");
      onSent(message);
      if (message.deliveryStatus === "failed") {
        setError(failureText(message.failureReason ?? "Meta rechazó el envío."));
      }
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "No se pudo enviar. Revisá la conexión y probá de nuevo.",
      );
    } finally {
      setSending(false);
    }
  }

  // El campo crece con el texto: un mensaje predeterminado suele traer varias
  // líneas y hay que poder leerlo entero antes de mandarlo.
  useLayoutEffect(() => {
    const field = textInput.current;
    if (!field) return;
    field.style.height = "auto";
    // `scrollHeight` no cuenta el borde; sin sumarlo aparece una barra de sobra.
    field.style.height = `${field.scrollHeight + 2}px`;
  }, [text, pickingReply, sharingQuote, attachment, usingTemplate]);

  /** Se agrega a lo ya escrito: elegir uno no puede borrar una respuesta a medias. */
  function insertReply(body: string) {
    setPickingReply(false);
    setText((current) =>
      (current.trim() ? `${current.trimEnd()}\n${body}` : body).slice(0, MESSAGE_MAX_LENGTH),
    );
    window.requestAnimationFrame(() => textInput.current?.focus());
  }

  function pickAttachment(file: File | undefined) {
    // Vaciarlo permite volver a elegir el mismo archivo después de cancelar.
    if (fileInput.current) fileInput.current.value = "";
    if (!file) return;
    if (file.size > ATTACHMENT_MAX_BYTES) {
      setError("El archivo supera el límite de 10 MB.");
      return;
    }
    setError(null);
    setAttachment(file);
  }

  function handleAttachmentSent(message: InboxMessage) {
    setAttachment(null);
    onSent(message);
    if (message.deliveryStatus === "failed") {
      setError(failureText(message.failureReason ?? "Meta rechazó el envío."));
    }
  }

  return (
    <div className="composer">
      <div className="window">
        {conversation.channel === "whatsapp" ? (
          replyWindow.open ? (
            <>
              <span className="ok">● Ventana de {WHATSAPP_WINDOW_HOURS} h abierta</span>
              <span style={{ color: "var(--text-mute)", fontWeight: 500 }}>
                Respuesta libre permitida · cierra en {replyWindow.remaining}
              </span>
            </>
          ) : (
            <>
              <span className="closed">● Ventana de {WHATSAPP_WINDOW_HOURS} h cerrada</span>
              <span style={{ color: "var(--text-mute)", fontWeight: 500 }}>
                Solo se puede escribir con una plantilla aprobada
              </span>
            </>
          )
        ) : (
          <span style={{ color: "var(--text-mute)", fontWeight: 500 }}>
            {CHANNEL_LABEL[conversation.channel]} · lo que se responda desde Meta Business Suite aparece en este hilo
          </span>
        )}
      </div>

      {error && (
        <div className="composer-error" role="alert">
          <Icon name="target" width={12} height={12} />
          <span>{error}</span>
        </div>
      )}

      {attachment && replyWindow.open ? (
        <AttachmentSender
          conversationId={conversation.id}
          channel={conversation.channel}
          file={attachment}
          onCancel={() => setAttachment(null)}
          onSent={handleAttachmentSent}
        />
      ) : pickingReply && replyWindow.open ? (
        <QuickReplyPicker onCancel={() => setPickingReply(false)} onPick={insertReply} />
      ) : canShareQuote && sharingQuote ? (
        <QuoteSharer
          conversationId={conversation.id}
          clientId={conversation.client!.id}
          onCancel={() => setSharingQuote(false)}
          onSent={(message) => {
            setSharingQuote(false);
            onSent(message);
            if (message.deliveryStatus === "failed") {
              setError(failureText(message.failureReason ?? "Meta rechazó el envío."));
            }
          }}
        />
      ) : windowClosed && usingTemplate ? (
        <TemplatePicker
          conversationId={conversation.id}
          onCancel={() => setUsingTemplate(false)}
          onSent={(message) => {
            setUsingTemplate(false);
            onSent(message);
            if (message.deliveryStatus === "failed") {
              setError(failureText(message.failureReason ?? "Meta rechazó el envío."));
            }
          }}
        />
      ) : windowClosed ? (
        <button
          type="button"
          className="composer-template-cta"
          onClick={() => {
            setError(null);
            setUsingTemplate(true);
          }}
        >
          <Icon name="doc" width={14} height={14} />
          Escribir con una plantilla aprobada
        </button>
      ) : (
        <div className="row">
          <textarea
            ref={textInput}
            rows={1}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              // Enter manda; Shift+Enter baja de línea. Con un acento o una
              // sugerencia a medio componer, Enter la confirma y no envía.
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            disabled={!replyWindow.open || sending}
            maxLength={MESSAGE_MAX_LENGTH}
            placeholder="Escribí tu respuesta…"
            aria-label="Mensaje"
          />
          <input
            ref={fileInput}
            type="file"
            hidden
            accept={conversation.channel === "instagram" ? ".jpg,.jpeg,.png" : ATTACHMENT_ACCEPT}
            aria-label="Elegir archivo para adjuntar"
            onChange={(event) => pickAttachment(event.target.files?.[0])}
          />
          <button
            type="button"
            className="composer-attach"
            aria-label="Usar un mensaje predeterminado"
            title="Usar un mensaje predeterminado"
            onClick={() => {
              setError(null);
              setPickingReply(true);
            }}
            disabled={sending || !replyWindow.open}
          >
            <Icon name="tag" />
          </button>
          <button
            type="button"
            className="composer-attach"
            aria-label="Adjuntar una foto o un archivo"
            title="Adjuntar una foto o un archivo"
            onClick={() => fileInput.current?.click()}
            disabled={sending || !replyWindow.open}
          >
            <Icon name="paperclip" />
          </button>
          {canShareQuote && (
            <button
              type="button"
              className="composer-attach"
              aria-label="Compartir una cotización"
              title="Compartir una cotización"
              onClick={() => {
                setError(null);
                setSharingQuote(true);
              }}
              disabled={sending}
            >
              <Icon name="doc" />
            </button>
          )}
          <button
            type="button"
            className={sending ? "send is-sending" : "send"}
            aria-label={sending ? "Enviando" : "Enviar"}
            onClick={() => void send()}
            disabled={!canSend}
          >
            <Icon name="arrow-right" />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Abrir un adjunto ya guardado en Storage · DM-10.
 *
 * La URL firmada se pide AL HACER CLIC y no al pintar el hilo: caduca a los
 * quince minutos, y una pedida mientras se cargaban cien mensajes ya estaría
 * vencida cuando el asesor llega a tocarla (misma lección que `SignedFileLink`).
 *
 * Es un enlace y no un botón con chrome propio porque vive dentro de una
 * burbuja de chat, donde un botón con borde y fondo rompe la lectura.
 */
function AttachmentLink({ fileId }: { fileId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function open() {
    setBusy(true);
    setError(false);
    try {
      const file = await crmApi.fileUrl(fileId);
      window.open(file.url, "_blank", "noopener");
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  if (error) return <span className="bubble-media-note">no se pudo abrir</span>;

  return (
    <button type="button" className="bubble-media-open" onClick={() => void open()} disabled={busy}>
      {busy ? "Abriendo…" : "Abrir"}
    </button>
  );
}

/* ───────────────────────── Mensajes predeterminados ───────────────────────── */

/**
 * Elegir un mensaje predeterminado.
 *
 * Elegirlo lo escribe en el campo, no lo envía: el asesor lo ajusta antes. Se
 * administran en el backoffice y no son las plantillas de Meta, que son las
 * únicas que salen con la ventana cerrada.
 */
function QuickReplyPicker({
  onCancel,
  onPick,
}: {
  onCancel: () => void;
  onPick: (body: string) => void;
}) {
  const [replies, setReplies] = useState<QuickReply[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    crmApi
      .quickReplies()
      .then((items) => alive && setReplies(items))
      .catch((caught: unknown) => {
        if (!alive) return;
        setReplies([]);
        setError(
          caught instanceof ApiError ? caught.message : "No se pudieron cargar los mensajes.",
        );
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="composer-template">
      <span className="composer-template-label">Mensajes predeterminados</span>
      {error && (
        <div className="composer-error" role="alert">
          <Icon name="target" width={12} height={12} />
          <span>{error}</span>
        </div>
      )}
      {replies === null && <p>Cargando mensajes…</p>}
      {replies?.length === 0 && !error && (
        <p>
          Todavía no hay mensajes predeterminados. Un Gerente o un Administrador los crea en el
          backoffice, en <b>Catálogos → Mensajes</b>.
        </p>
      )}
      {replies && replies.length > 0 && (
        <ul className="quick-replies">
          {replies.map((reply) => (
            <li key={reply.id}>
              <button type="button" onClick={() => onPick(reply.body)}>
                <b>{reply.title}</b>
                <span>{reply.body}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn ghost tiny" onClick={onCancel}>
        Volver
      </button>
    </div>
  );
}

/* ─────────────────────────── Adjuntar un archivo ──────────────────────────── */

/**
 * Revisar el archivo antes de mandarlo: una vez que sale, no se puede retirar del
 * teléfono del cliente. El texto solo se ofrece en WhatsApp: Messenger e Instagram
 * no lo llevan en el mismo mensaje. El backend vuelve a comprobarlo todo.
 */
function AttachmentSender({
  conversationId,
  channel,
  file,
  onCancel,
  onSent,
}: {
  conversationId: string;
  channel: Channel;
  file: File;
  onCancel: () => void;
  onSent: (message: InboxMessage) => void;
}) {
  const [caption, setCaption] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const idem = useIdempotencyKey();

  const image = file.type === "image/jpeg" || file.type === "image/png";
  const whatsapp = channel === "whatsapp";

  useEffect(() => {
    if (!image) return;
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file, image]);

  async function send() {
    if (sending) return;
    setSending(true);
    setError(null);
    try {
      const text = whatsapp ? caption.trim() || undefined : undefined;
      const message = await crmApi.sendConversationAttachment(conversationId, file, text, {
        idempotencyKey: idem.keyFor({ conversation: conversationId, file, caption: text }),
      });
      idem.renew();
      onSent(message);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : "No se pudo enviar el archivo.");
      setSending(false);
    }
  }

  return (
    <div className="composer-template">
      {error && (
        <div className="composer-error" role="alert">
          <Icon name="target" width={12} height={12} />
          <span>{error}</span>
        </div>
      )}

      <div className="composer-attachment-file">
        {previewUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- vista previa local (blob:)
          <img src={previewUrl} alt={`Vista previa de ${file.name}`} />
        ) : (
          <Icon name="paperclip" />
        )}
        <div>
          <b title={file.name}>{file.name}</b>
          {file.size < 1024 * 1024
            ? `${Math.ceil(file.size / 1024)} KB`
            : `${(file.size / (1024 * 1024)).toFixed(1)} MB`}
          {whatsapp && image && file.size > WHATSAPP_IMAGE_MAX_BYTES && " · sale como documento por su tamaño"}
        </div>
      </div>

      {whatsapp ? (
        <div>
          <label className="composer-template-label" htmlFor="attachment-caption">
            Mensaje que lo acompaña
          </label>
          <input
            id="attachment-caption"
            value={caption}
            onChange={(event) => setCaption(event.target.value)}
            maxLength={900}
            disabled={sending}
            placeholder="Opcional"
            autoComplete="off"
          />
        </div>
      ) : (
        <p style={{ fontSize: 11 }}>
          {CHANNEL_LABEL[channel]} no lleva texto junto al archivo: si hace falta, escribilo en un
          mensaje aparte.
        </p>
      )}

      <div className="composer-template-actions">
        <button type="button" className="btn primary tiny" onClick={() => void send()} disabled={sending}>
          {sending ? "Enviando…" : "Enviar archivo"}
        </button>
        <button type="button" className="btn ghost tiny" onClick={onCancel} disabled={sending}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/* ──────────────────────── Compartir una cotización ────────────────────────── */

/**
 * Compartir una cotización por el hilo · HU-COT-10.
 *
 * Solo las del expediente de ESTA conversación, y solo las que se pueden
 * compartir: una vencida llevaría al cliente un precio que ya caducó, y una
 * aceptada o descartada ya no está en juego. El backend vuelve a comprobarlo.
 *
 * El PDF lo regenera el servidor desde la versión vigente, así que acá no hay
 * archivo que elegir: solo cuál cotización y qué decirle al cliente.
 */
function QuoteSharer({
  conversationId,
  clientId,
  onCancel,
  onSent,
}: {
  conversationId: string;
  clientId: string;
  onCancel: () => void;
  onSent: (message: InboxMessage) => void;
}) {
  const [quotes, setQuotes] = useState<QuoteSummary[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    crmApi
      .listQuotes({ clientId, pageSize: 50 })
      .then((response) => {
        if (!alive) return;
        // Los mismos estados que acepta el backend al compartir: lo demás sería
        // ofrecer un botón que termina en un 400.
        const shareable = response.items.filter(
          (quote) =>
            !quote.isOverdue &&
            (quote.status === "draft" ||
              quote.status === "sent" ||
              quote.status === "negotiation"),
        );
        setQuotes(shareable);
        if (shareable[0]) setSelectedId(shareable[0].id);
      })
      .catch((caught: unknown) => {
        if (!alive) return;
        setQuotes([]);
        setError(
          caught instanceof ApiError ? caught.message : "No se pudieron cargar las cotizaciones.",
        );
      });
    return () => {
      alive = false;
    };
  }, [clientId]);

  const selected = quotes?.find((quote) => quote.id === selectedId) ?? null;
  const idem = useIdempotencyKey();

  async function share() {
    if (!selected || sending) return;
    setSending(true);
    setError(null);
    try {
      const note = message.trim() || undefined;
      const sent = await crmApi.shareQuote(conversationId, selected.id, note, {
        idempotencyKey: idem.keyFor({ conversation: conversationId, quote: selected.id, note }),
      });
      idem.renew();
      onSent(sent);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "No se pudo compartir. Revisá la conexión y probá de nuevo.",
      );
      setSending(false);
    }
  }

  if (quotes === null) {
    return <div className="composer-template">Buscando cotizaciones del expediente…</div>;
  }

  if (quotes.length === 0) {
    return (
      <div className="composer-template">
        <p>
          <b>Este expediente no tiene ninguna cotización para compartir.</b> Una vencida no se
          comparte tal cual —sería mandarle un precio que ya caducó—: emití una versión nueva
          con vigencia futura desde <b>Cotizaciones</b>.
        </p>
        {error && (
          <div className="composer-error" role="alert">
            <Icon name="target" width={12} height={12} />
            <span>{error}</span>
          </div>
        )}
        <button type="button" className="btn ghost tiny" onClick={onCancel}>
          Volver
        </button>
      </div>
    );
  }

  return (
    <div className="composer-template">
      {error && (
        <div className="composer-error" role="alert">
          <Icon name="target" width={12} height={12} />
          <span>{error}</span>
        </div>
      )}

      <label className="composer-template-label" htmlFor="quote-choice">
        Cotización
      </label>
      <select
        id="quote-choice"
        value={selectedId}
        onChange={(event) => {
          setSelectedId(event.target.value);
          setError(null);
        }}
        disabled={sending}
      >
        {quotes.map((quote) => (
          <option key={quote.id} value={quote.id}>
            {quote.code}
            {quote.destination ? ` · ${quote.destination}` : ""} ·{" "}
            {formatMoney(quote.finalPrice)} · {QUOTE_STATUS_LABEL[quote.status]}
          </option>
        ))}
      </select>

      <div>
        <label className="composer-template-label" htmlFor="quote-message">
          Mensaje que la acompaña
        </label>
        <input
          id="quote-message"
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={900}
          disabled={sending}
          placeholder={selected ? `Cotización ${selected.code}` : "Le comparto la cotización…"}
          autoComplete="off"
        />
      </div>

      {selected && (
        <div className="composer-template-preview">
          <span>Se enviará</span>
          <p>
            📄 {selected.code}.pdf
            {"\n"}
            {message.trim() || `Cotización ${selected.code}`}
          </p>
        </div>
      )}

      <p style={{ fontSize: 11 }}>
        Compartirla la da por <b>enviada</b>, igual que mandarla por correo.
      </p>

      <div className="composer-template-actions">
        <button
          type="button"
          className="btn primary tiny"
          onClick={() => void share()}
          disabled={!selected || sending}
        >
          {sending ? "Compartiendo…" : "Compartir cotización"}
        </button>
        <button type="button" className="btn ghost tiny" onClick={onCancel} disabled={sending}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/* ─────────────────────── Plantilla con la ventana cerrada ─────────────────── */

/**
 * Selector de plantilla HSM · HU-HSM-04.
 *
 * Solo aparece con la ventana de 24 h cerrada, porque es el único momento en que
 * hace falta: dentro de la ventana el texto libre es más rápido y no consume una
 * plantilla.
 *
 * La vista previa se arma con los valores que se van escribiendo. Un mensaje
 * fuera de ventana reabre una conversación fría y cuesta dinero; que el asesor
 * lea exactamente lo que va a salir antes de pulsar enviar evita el mensaje con
 * el nombre de otro cliente.
 */
function TemplatePicker({
  conversationId,
  onCancel,
  onSent,
}: {
  conversationId: string;
  onCancel: () => void;
  onSent: (message: InboxMessage) => void;
}) {
  const [templates, setTemplates] = useState<SendableTemplate[] | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [values, setValues] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    crmApi
      .conversationTemplates(conversationId)
      .then((response) => {
        if (!alive) return;
        setTemplates(response.items);
        const first = response.items[0];
        if (first) {
          setSelectedId(first.id);
          setValues(first.variables.map(() => ""));
        }
      })
      .catch((caught: unknown) => {
        if (!alive) return;
        setTemplates([]);
        setError(
          caught instanceof ApiError
            ? caught.message
            : "No se pudieron cargar las plantillas.",
        );
      });
    return () => {
      alive = false;
    };
  }, [conversationId]);

  const selected = templates?.find((template) => template.id === selectedId) ?? null;
  const complete = Boolean(selected) && values.every((value) => value.trim().length > 0);
  const idem = useIdempotencyKey();

  async function send() {
    if (!selected || !complete || sending) return;
    setSending(true);
    setError(null);
    try {
      const filled = values.map((value) => value.trim());
      const sent = await crmApi.sendConversationTemplate(conversationId, selected.id, filled, {
        idempotencyKey: idem.keyFor({ conversation: conversationId, template: selected.id, filled }),
      });
      idem.renew();
      onSent(sent);
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "No se pudo enviar. Revisá la conexión y probá de nuevo.",
      );
      setSending(false);
    }
  }

  if (templates === null) {
    return <div className="composer-template">Buscando plantillas aprobadas…</div>;
  }

  if (templates.length === 0) {
    return (
      <div className="composer-template">
        <p>
          <b>No hay ninguna plantilla aprobada</b> para esta cuenta de WhatsApp, así que
          esta conversación no se puede reabrir desde el CRM. Un Gerente o Administrador
          las redacta en <b>Backoffice → Plantillas HSM</b>; la aprobación de Meta tarda.
        </p>
        {error && <div className="composer-error" role="alert">{error}</div>}
        <button type="button" className="btn ghost tiny" onClick={onCancel}>
          Volver
        </button>
      </div>
    );
  }

  return (
    <div className="composer-template">
      {error && (
        <div className="composer-error" role="alert">
          <Icon name="target" width={12} height={12} />
          <span>{error}</span>
        </div>
      )}

      <label className="composer-template-label" htmlFor="template-choice">
        Plantilla
      </label>
      <select
        id="template-choice"
        value={selectedId}
        onChange={(event) => {
          const next = templates.find((template) => template.id === event.target.value);
          setSelectedId(event.target.value);
          setValues(next ? next.variables.map(() => "") : []);
          setError(null);
        }}
        disabled={sending}
      >
        {templates.map((template) => (
          <option key={template.id} value={template.id}>
            {template.name} · {template.language}
          </option>
        ))}
      </select>

      {selected && selected.variables.length > 0 && (
        <div className="composer-template-vars">
          {selected.variables.map((variable, index) => (
            <div key={`${selected.id}-${index}`}>
              <label
                className="composer-template-label"
                htmlFor={`template-value-${index}`}
              >
                {variable}
              </label>
              <input
                id={`template-value-${index}`}
                value={values[index] ?? ""}
                onChange={(event) =>
                  setValues((prev) =>
                    prev.map((item, position) =>
                      position === index ? event.target.value : item,
                    ),
                  )
                }
                maxLength={400}
                disabled={sending}
                autoComplete="off"
              />
            </div>
          ))}
        </div>
      )}

      {selected && (
        <div className="composer-template-preview">
          <span>Se enviará</span>
          <p>{fillTemplate(selected.body, values)}</p>
        </div>
      )}

      <div className="composer-template-actions">
        <button
          type="button"
          className="btn primary tiny"
          onClick={() => void send()}
          disabled={!complete || sending}
        >
          {sending ? "Enviando…" : "Enviar plantilla"}
        </button>
        <button type="button" className="btn ghost tiny" onClick={onCancel} disabled={sending}>
          Cancelar
        </button>
      </div>
    </div>
  );
}

/**
 * La vista previa, con los huecos todavía sin llenar a la vista.
 *
 * Un valor vacío deja `{{n}}` en vez de un blanco: así se ve que falta algo,
 * que es justamente lo que el botón deshabilitado está esperando.
 */
function fillTemplate(body: string, values: string[]): string {
  return body.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, index: string) => {
    const value = values[Number(index) - 1]?.trim();
    return value ? value : match;
  });
}

function windowState(conversation: ConversationSummary): { open: boolean; remaining: string } {
  const expires = conversation.whatsAppWindowExpiresAt
    ? new Date(conversation.whatsAppWindowExpiresAt).getTime()
    : 0;
  const minutes = Math.floor((expires - Date.now()) / 60_000);
  if (minutes <= 0) return { open: false, remaining: "" };
  return { open: true, remaining: `${Math.floor(minutes / 60)} h ${minutes % 60} m` };
}

/* ───────────────────────── Contexto del cliente ───────────────────────────── */

/**
 * Panel de contexto · HU-MSG-13.
 *
 * Lo necesario para contestar sin salir de la bandeja. El aviso de duplicado va
 * arriba de todo: es en la bandeja donde primero se ve que el prospecto que
 * acaba de escribir ya estaba cargado (HU-CLI-10).
 */
function ContextPanel({ detail, onClose }: { detail: ConversationDetail; onClose: () => void }) {
  const client = detail.client;
  const { context } = detail;

  if (!client) {
    return <div className="ctx inbox-empty">El expediente de este contacto ya no existe.</div>;
  }

  return (
    <div className="ctx">
      <button type="button" className="btn ghost tiny inbox-ctx-close" onClick={onClose}>
        Volver al hilo
      </button>

      <div className="who">
        <div className="av">{client.initials}</div>
        <b>{client.fullName}</b>
        <span>
          {client.stage?.name ?? "Sin etapa"}
          {context.clientAdvisor ? ` · ${context.clientAdvisor.fullName}` : " · expediente sin responsable"}
        </span>
      </div>

      {context.duplicates.length > 0 && (
        <div className="ctx-duplicates" role="note">
          <b>
            <Icon name="users" /> Posible duplicado
          </b>
          {context.duplicates.map((match) => (
            <Link key={match.client.id} href={`/clientes/${match.client.id}`}>
              {match.client.fullName}
              <span>{match.reasons.map((reason) => DUPLICATE_REASON_LABEL[reason]).join(", ")}</span>
            </Link>
          ))}
          <p>Si son la misma persona, un Gerente los fusiona desde el expediente.</p>
        </div>
      )}

      <div className="sect">CONTACTO</div>
      {client.primaryPhone && (
        <div className="kv">
          <Icon name="phone" />
          {client.primaryPhone}
        </div>
      )}
      {context.primaryEmail && (
        <div className="kv">
          <Icon name="mail" />
          {context.primaryEmail}
        </div>
      )}
      <div className="kv">
        <Icon name="pin" />
        {context.destinations.length > 0 ? context.destinations.join(", ") : "Sin destinos cargados"}
      </div>
      {context.estimatedValue && (
        <div className="kv">
          <Icon name="tag" />
          Valor estimado {formatMoney(context.estimatedValue)}
        </div>
      )}

      <div className="sect">COMERCIAL</div>
      {context.latestQuote ? (
        <Link href={`/cotizaciones/${context.latestQuote.id}`} className="kv ctx-link">
          <Icon name="doc" />
          {context.latestQuote.code} · {QUOTE_STATUS_LABEL[context.latestQuote.status]}
          {context.latestQuote.currentPrice ? ` · ${formatMoney(context.latestQuote.currentPrice)}` : ""}
        </Link>
      ) : (
        <div className="kv">
          <Icon name="doc" />
          Sin cotizaciones
        </div>
      )}
      {context.latestSale && (
        <Link href={`/ventas/${context.latestSale.id}`} className="kv ctx-link">
          <Icon name="cart" />
          {context.latestSale.code} · {SALE_STATUS_LABEL[context.latestSale.saleStatus]} · saldo{" "}
          {formatMoney(context.latestSale.balanceAmount)}
        </Link>
      )}

      <div className="sect">ACCIONES</div>
      <Link href={`/cotizaciones/nueva?clientId=${client.id}`} className="btn primary">
        <Icon name="doc" />
        Crear cotización
      </Link>
      <Link href={`/clientes/${client.id}`} className="btn ghost">
        <Icon name="folder" />
        Abrir expediente
      </Link>
    </div>
  );
}
