// The activity of one user, seen from the administration: what the user did
// (the events it is the actor of), what was changed on the account (the
// events about it) and the accesses to it (the logins that targeted it).
//
// The backend answers one listing for all of them: `/api/audit-events`, with
// the filters the trail of a student has and the cursor of the pages. No
// change of the backend is needed for any of the three.

import type { Course } from '../../core/models/index';
import type { ModuleNode } from '../../core/nav-items';

export const USER_EVENTS_PAGE_SIZE = 50;

// The three lists the dialog holds: what the user did, what was changed on
// the account, and the accesses to it.
export type UserAuditTab = 'activity' | 'changes' | 'accesses';

// The three lists, in the order the dialog holds them.
export const USER_AUDIT_TABS: readonly UserAuditTab[] = ['activity', 'changes', 'accesses'];

export interface UserEventFilters {
  eventType: string | null;
  dateFrom: string | null;
  dateTo: string | null;
}

// The filters of a list, in the order the backend receives them.
function userEventQuery(filters: UserEventFilters, beforeId: number | null): string[] {
  const params: string[] = [];
  if (filters.eventType) params.push(`event_type=${encodeURIComponent(filters.eventType)}`);
  if (filters.dateFrom) params.push(`date_from=${encodeURIComponent(filters.dateFrom)}`);
  if (filters.dateTo) params.push(`date_to=${encodeURIComponent(filters.dateTo)}`);
  if (beforeId !== null) params.push(`before_id=${beforeId}`);
  return params;
}

// What the user did: the events it is the actor of.
export function userActivityUrl(
  userId: number,
  filters: UserEventFilters,
  beforeId: number | null,
  limit: number,
): string {
  const params = [
    `actor_user_id=${userId}`,
    `limit=${limit}`,
    ...userEventQuery(filters, beforeId),
  ];
  return `/api/audit-events?${params.join('&')}`;
}

// What was changed on the account: the events about the user.
export function userChangesUrl(
  userId: number,
  filters: UserEventFilters,
  beforeId: number | null,
  limit: number,
): string {
  const params = [
    'entity_type=user',
    `entity_id=${userId}`,
    `limit=${limit}`,
    ...userEventQuery(filters, beforeId),
  ];
  return `/api/audit-events?${params.join('&')}`;
}

// The accesses to the account: the logins that targeted the user, the
// successful ones and the refused ones.
export function userAccessesUrl(
  userId: number,
  filters: UserEventFilters,
  beforeId: number | null,
  limit: number,
): string {
  const params = [
    'entity_type=access',
    `entity_id=${userId}`,
    `limit=${limit}`,
    ...userEventQuery(filters, beforeId),
  ];
  return `/api/audit-events?${params.join('&')}`;
}

// The address of a page, decided by the tab that asks for it.
export function userEventsUrl(
  tab: UserAuditTab,
  userId: number,
  filters: UserEventFilters,
  beforeId: number | null,
  limit: number,
): string {
  if (tab === 'changes') return userChangesUrl(userId, filters, beforeId, limit);
  if (tab === 'accesses') return userAccessesUrl(userId, filters, beforeId, limit);
  return userActivityUrl(userId, filters, beforeId, limit);
}

// What a refusal says. The answer of the backend for a forbidden view is
// plain; the copy of the screen says it in the words of the school.
export function userEventsErrorMessage(
  tab: UserAuditTab,
  status: number,
): { message: string; canRetry: boolean } {
  if (status === 403) {
    return {
      message: 'No tienes acceso a la auditoría de toda la institución.',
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
    message: USER_EVENTS_LOAD_ERROR[tab],
    canRetry: true,
  };
}

// What each list says when it could not be loaded.
const USER_EVENTS_LOAD_ERROR: Record<UserAuditTab, string> = {
  activity: 'No se pudo cargar la actividad del usuario.',
  changes: 'No se pudieron cargar los cambios del usuario.',
  accesses: 'No se pudieron cargar los accesos del usuario.',
};

// What each list says when it has nothing to show.
export const USER_EVENTS_EMPTY_TEXT: Record<UserAuditTab, string> = {
  activity: 'Este usuario no tiene actividad registrada para estos filtros.',
  changes: 'No hay cambios registrados sobre este usuario para estos filtros.',
  accesses: 'No hay accesos registrados de este usuario para estos filtros.',
};

// The name of a course: the full name when it has one, the short name
// otherwise. A course nobody knows is said by its number.
export function courseValueLabels(
  courses: readonly Pick<Course, 'id' | 'name' | 'fullName'>[],
): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const course of courses) {
    labels[String(course.id)] = course.fullName ?? course.name;
  }
  return labels;
}

// The name of a module: the tree of the permissions, with the children
// flattened next to their parent.
export function moduleValueLabels(tree: readonly ModuleNode[]): Record<string, string> {
  const labels: Record<string, string> = {};
  const walk = (nodes: readonly ModuleNode[]) => {
    for (const node of nodes) {
      labels[node.key] = node.label;
      if (node.children) walk(node.children);
    }
  };
  walk(tree);
  return labels;
}

// What each list says when it opens.
export const USER_EVENTS_INTRO: Record<UserAuditTab, string> = {
  activity: 'Lo que este usuario hizo en la institución, del más reciente al más antiguo.',
  changes: 'Lo que se cambió en esta cuenta: datos, rol, cursos, módulos y plantillas de mensaje.',
  accesses:
    'Los inicios de sesión de esta cuenta, exitosos y fallidos, con su motivo, IP y navegador.',
};
