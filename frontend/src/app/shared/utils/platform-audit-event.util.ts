// The platform view of the audit trail: the events that belong to no
// institution. They are the accesses of the superadmin, the attempts whose
// username matches no user, and the attempts the rate limiter blocked.
//
// The backend answers a listing of its own: `scope=platform`, and the same
// filters the trail of a student has — the range of days, the type of the
// event, the name that was tried and the address it came from.

export const PLATFORM_EVENTS_PAGE_SIZE = 50;

// The backend refuses a text filter longer than this.
export const PLATFORM_TEXT_FILTER_MAX = 255;

export interface PlatformEventFilters {
  eventType: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  username: string | null;
  ip: string | null;
}

// A text filter is what the user wrote, without the spaces around it and
// never longer than the backend accepts. An empty filter is no filter.
export function normalizePlatformTextFilter(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, PLATFORM_TEXT_FILTER_MAX);
}

// The text filter that a new value leaves applied, and whether it differs
// from the one already applied: Enter followed by a blur, or a blur with no
// edit, asks for nothing again.
export function nextPlatformTextFilter(
  applied: string | null,
  raw: string | null | undefined,
): { value: string | null; changed: boolean } {
  const value = normalizePlatformTextFilter(raw);
  return { value, changed: value !== applied };
}

// The gate between the requests of a list and their answers. load() takes a
// new ticket with start(), which makes every earlier ticket stale; loadMore()
// takes the ticket of the list it continues with current(). An answer (page or
// failure) is used only while its ticket is still current.
export interface RequestGate {
  start(): number;
  current(): number;
  isCurrent(ticket: number): boolean;
}

export function createRequestGate(): RequestGate {
  let latest = 0;
  return {
    start: () => ++latest,
    current: () => latest,
    isCurrent: (ticket) => ticket === latest,
  };
}

// The tabs of the administration only a superadmin opens. Anyone else who
// lands on one (a typed or shared address) is sent to the users.
export const SUPERADMIN_ONLY_ADMIN_TABS: readonly string[] = ['institutions', 'platform-events'];

export function adminTabRedirect(tab: string | null, isSuperAdmin: boolean): string | null {
  if (!tab) return 'users';
  if (!isSuperAdmin && SUPERADMIN_ONLY_ADMIN_TABS.includes(tab)) return 'users';
  return null;
}

// The events that can happen without an institution.
export const PLATFORM_EVENT_TYPE_OPTIONS: { value: string | null; label: string }[] = [
  { value: null, label: 'Todos' },
  { value: 'LoginSucceeded', label: 'Inicio de sesión exitoso' },
  { value: 'LoginFailed', label: 'Inicio de sesión fallido' },
  { value: 'LoginRateLimited', label: 'Inicio de sesión bloqueado' },
];

// The address of a page of the platform. The values travel escaped, so a
// name with spaces or symbols arrives as it was written.
export function platformAuditEventsUrl(
  filters: PlatformEventFilters,
  beforeId: number | null,
  limit: number,
): string {
  const params = ['scope=platform', `limit=${limit}`];

  if (filters.eventType) params.push(`event_type=${encodeURIComponent(filters.eventType)}`);
  if (filters.dateFrom) params.push(`date_from=${encodeURIComponent(filters.dateFrom)}`);
  if (filters.dateTo) params.push(`date_to=${encodeURIComponent(filters.dateTo)}`);

  const username = normalizePlatformTextFilter(filters.username);
  if (username) params.push(`username=${encodeURIComponent(username)}`);

  const ip = normalizePlatformTextFilter(filters.ip);
  if (ip) params.push(`ip=${encodeURIComponent(ip)}`);

  if (beforeId !== null) params.push(`before_id=${beforeId}`);

  return `/api/audit-events?${params.join('&')}`;
}

// A range that goes backwards is refused here: the backend would answer it
// with an empty list, and an empty list does not say what was wrong. The
// rule only reads the two ends of the range, so every list of the trail can
// ask for it.
export function platformDateRangeError(filters: {
  dateFrom: string | null;
  dateTo: string | null;
}): string | null {
  if (!filters.dateFrom || !filters.dateTo) return null;
  if (filters.dateFrom > filters.dateTo) {
    return 'La fecha "Desde" no puede ser posterior a "Hasta".';
  }
  return null;
}

// What a refusal says. The answer of the backend for a forbidden view is
// plain; the copy of the screen says it in the words of the school.
export function platformEventsErrorMessage(status: number): { message: string; canRetry: boolean } {
  if (status === 403) {
    return {
      message: 'Solo un superadmin puede ver los eventos de plataforma.',
      canRetry: false,
    };
  }
  if (status === 400) {
    return {
      message: 'Los filtros no son válidos. Revisa las fechas y el tipo de evento.',
      canRetry: false,
    };
  }
  return {
    message: 'No se pudieron cargar los eventos de plataforma.',
    canRetry: true,
  };
}
