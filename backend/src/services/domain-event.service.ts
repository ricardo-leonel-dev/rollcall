import { EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { assertEnrollmentInScope } from './enrollment-scope';

export type DomainEventType =
  | 'AbsenceRecorded'
  | 'AbsenceUpdated'
  | 'AbsenceDeleted'
  | 'CitationCreated'
  | 'CitationUpdated'
  | 'CitationClosed'
  | 'CitationDeleted'
  | 'EnrollmentCreated'
  | 'EnrollmentUpdated'
  | 'EnrollmentDeleted'
  | 'JustificationCreated'
  | 'JustificationUpdated'
  | 'JustificationDeleted'
  | 'StudentWithdrawn'
  | 'StudentReinstated'
  | 'WithdrawalVisibilityChanged'
  | 'UserCreated'
  | 'UserUpdated'
  | 'UserDeleted'
  | 'UserCoursesChanged'
  | 'UserModulesChanged'
  | 'UserMessageTemplateChanged'
  | 'LoginSucceeded'
  | 'LoginFailed'
  | 'LoginRateLimited'
  | 'ExcelExported'
  | 'RosterImported';

export interface DomainEventInput {
  // NULL only for a login event without a tenant (a superadmin's login, an
  // attempt with a username that matches no user, or a login blocked by the
  // rate limiter). The database CHECK refuses any other event without an
  // institution.
  institutionId: number | null;
  eventType: DomainEventType;
  entityType:
    | 'absence'
    | 'citation'
    | 'enrollment'
    | 'justification'
    | 'student_withdrawal'
    | 'user'
    | 'access'
    | 'academic_year';
  // NULL only for a LoginFailed or a LoginRateLimited with no tenant: the
  // attempted username matches no user, so there is no row to point at.
  entityId: number | null;
  actorUserId: number | null;
  payload: { before: Record<string, unknown> | null; after: Record<string, unknown> | null } & Record<string, unknown>;
}

// The audit row travels with the change it describes: it is written on the
// caller's transaction, so the event exists if and only if the action
// committed. One statement for the whole batch keeps the write cost flat no
// matter how many rows the action touched.
export async function recordEvents(em: EntityManager, events: DomainEventInput[]): Promise<void> {
  if (!events.length) return;

  const params: unknown[] = [];
  const tuples = events.map((e) => {
    const at = params.length + 1;
    params.push(e.institutionId, e.eventType, e.entityType, e.entityId, e.actorUserId, JSON.stringify(e.payload));
    // The actor's name is read in the same statement, from the same
    // transaction as the action, so the event carries who the actor was at
    // the moment it happened and not who the actor is now.
    return `($${at}::int, $${at + 1}, $${at + 2}, $${at + 3}::int, $${at + 4},
            (SELECT username  FROM users WHERE id = $${at + 4}::int),
            (SELECT full_name FROM users WHERE id = $${at + 4}::int),
            $${at + 5}::jsonb)`;
  });

  await em.query(
    `INSERT INTO domain_events (institution_id, event_type, entity_type, entity_id, actor_user_id, actor_username, actor_name, payload)
     VALUES ${tuples.join(', ')}`,
    params,
  );
}

export interface AuditEventQuery {
  limit?: unknown;
  entity_type?: unknown;
  event_type?: unknown;
  entity_id?: unknown;
  actor_user_id?: unknown;
  username?: unknown;
  ip?: unknown;
  before_id?: unknown;
  date_from?: unknown;
  date_to?: unknown;
  enrollment_id?: unknown;
}

export interface AuditEventItem {
  id: number;
  eventType: string;
  entityType: string;
  // null only for the platform view: a failed attempt with a username that
  // matches no user has no row to point at.
  entityId: number | null;
  actorUserId: number | null;
  actorUsername: string | null;
  actorName: string | null;
  payload: Record<string, unknown>;
  occurredAt: Date;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// date_from/date_to name school days, so they are local days, not UTC days.
// The bounds become instants compared against the bare column, which keeps the
// (institution_id, occurred_at) index usable.
export const LOCAL_TIME_ZONE = 'America/Guayaquil';

function invalidQuery(): Error {
  return Object.assign(new Error('Parámetros de consulta inválidos'), { status: 400 });
}

function single(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

function parsePositiveInt(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const raw = single(value);
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw invalidQuery();
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw invalidQuery();
  return parsed;
}

function parseDate(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const raw = single(value);
  if (typeof raw !== 'string' || !DATE_RE.test(raw)) throw invalidQuery();
  const [year, month, day] = raw.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) {
    throw invalidQuery();
  }
  return raw;
}

function parseText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const raw = single(value);
  if (typeof raw !== 'string' || !raw.length || raw.length > 64) throw invalidQuery();
  return raw;
}

// The longest term a search accepts. It is the width of the column the term
// is compared against, so a longer one could never match a whole name.
const SEARCH_MAX = 255;

// A search term: trimmed, and never longer than SEARCH_MAX. A term that is
// empty after the trim is a bad query value, not "no filter": a request that
// searches for nothing asks for something else.
function parseSearch(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const raw = single(value);
  if (typeof raw !== 'string') throw invalidQuery();
  const trimmed = raw.trim();
  if (!trimmed.length || trimmed.length > SEARCH_MAX) throw invalidQuery();
  return trimmed;
}

// The "contains" pattern of a search term: the wildcards of ILIKE are
// literal, so a term is matched as it was typed. The backslash is escaped
// too, and before the other two: escaped on its own it would take the
// wildcard that follows it as a literal character.
function likeContains(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

function parseLimit(value: unknown): number {
  if (value === undefined) return 50;
  const raw = single(value);
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) throw invalidQuery();
  const parsed = Number(raw);
  if (parsed < 1 || parsed > 200) throw invalidQuery();
  return parsed;
}

// The events of one enrollment: the events of the enrollment itself and the
// events of its records — absences, justifications, withdrawals, citations —
// whose payload carries the enrollment before and after the change.
//
// The three branches together are exactly the events of the enrollment:
//
//   1. the COALESCE of both sides: the record was created for the enrollment
//      or updated inside it, so both sides name it or only one does.
//   2. the 'before' side with a different 'after': the record changed
//      enrollment, so the event belongs to the enrollment it left. The
//      COALESCE of branch 1 does not reach it, because the 'after' side
//      wins; the index of the 'before' side does.
//   3. the enrollment's own event, whose entity row carries its id.
//
// The first branch is the expression the index carries, and the second the
// one the index of the 'before' side carries, so the planner answers the
// filter from the indexes instead of walking the whole history.
//
// A course-scoped caller filtering by an enrollment in its scope may see the
// 'after' (or 'before') side of a record that moved to or from an enrollment
// outside its scope. This is accepted on purpose: it only reveals the other
// enrollment id and the record's own fields, which the caller already knew.
function enrollmentCondition(textParam: string, idParam: string): string {
  return `(
    COALESCE(e.payload->'after'->>'enrollmentId', e.payload->'before'->>'enrollmentId') = ${textParam}::text
    OR (e.payload->'before'->>'enrollmentId' = ${textParam}::text AND e.payload->'after'->>'enrollmentId' IS NOT NULL)
    OR (e.entity_type = 'enrollment' AND e.entity_id = ${idParam}::int)
  )`;
}

// Keyset pagination: the page walks backwards from the cursor instead of
// counting rows, so the cost of a page does not grow with the history size.
//
// A null institutionId is the platform view: the listing answers for the
// events that have no institution (a superadmin's login, an attempt with a
// username that matches no user).
export async function findAll(
  institutionId: number | null,
  courseIds: number[] | null,
  query: AuditEventQuery,
): Promise<{ items: AuditEventItem[]; nextBeforeId: number | null }> {
  const { text, params, limit } = await buildAuditEventSql(institutionId, courseIds, query);
  const rows = await AppDataSource.query(text, params);

  const items: AuditEventItem[] = rows.map((r: any) => ({
    id: Number(r.id),
    eventType: r.event_type,
    entityType: r.entity_type,
    entityId: r.entity_id ?? null,
    actorUserId: r.actor_user_id,
    actorUsername: r.actor_username ?? null,
    actorName: r.actor_name ?? null,
    payload: r.payload,
    occurredAt: r.occurred_at,
  }));

  return {
    items,
    nextBeforeId: items.length === limit ? items[items.length - 1].id : null,
  };
}

// The platform view: the events that have no institution. It is the same
// listing as the institution one, with the tenant predicate inverted.
export async function findPlatform(
  query: AuditEventQuery,
): Promise<{ items: AuditEventItem[]; nextBeforeId: number | null }> {
  return findAll(null, null, query);
}

// The statement the listing runs, with its parameters. It is built apart
// from the run so the plan it produces can be measured on the very same
// statement the endpoint uses.
export async function buildAuditEventSql(
  institutionId: number | null,
  courseIds: number[] | null,
  query: AuditEventQuery,
): Promise<{ text: string; params: any[]; limit: number }> {
  const limit = parseLimit(query.limit);
  const entityType = parseText(query.entity_type);
  const eventType = parseText(query.event_type);
  const entityId = parsePositiveInt(query.entity_id);
  const actorUserId = parsePositiveInt(query.actor_user_id);
  const username = parseSearch(query.username);
  const ip = parseSearch(query.ip);
  const beforeId = parsePositiveInt(query.before_id);
  const dateFrom = parseDate(query.date_from);
  const dateTo = parseDate(query.date_to);
  const enrollmentId = parsePositiveInt(query.enrollment_id);

  const params: any[] = [];
  const conditions: string[] = [];

  if (institutionId === null) {
    // The platform view: the rows that belong to no institution.
    conditions.push('e.institution_id IS NULL');
  } else {
    params.push(institutionId);
    conditions.push(`e.institution_id = $${params.length}`);
  }

  if (entityType !== undefined) { params.push(entityType); conditions.push(`e.entity_type = $${params.length}`); }
  if (eventType !== undefined) { params.push(eventType); conditions.push(`e.event_type = $${params.length}`); }
  if (entityId !== undefined) { params.push(entityId); conditions.push(`e.entity_id = $${params.length}`); }
  if (actorUserId !== undefined) { params.push(actorUserId); conditions.push(`e.actor_user_id = $${params.length}`); }
  if (username !== undefined) {
    params.push(likeContains(username));
    const param = `$${params.length}`;
    // The username of the event is the one the request tried to use (the
    // attempted username of a login) or the one of its actor: a login that
    // succeeded carries no attempted username, so the actor is the only name
    // the event has.
    conditions.push(`(e.payload->>'username' ILIKE ${param} ESCAPE '\\' OR e.actor_username ILIKE ${param} ESCAPE '\\')`);
  }
  if (ip !== undefined) {
    params.push(likeContains(ip));
    conditions.push(`e.payload->>'ip' ILIKE $${params.length} ESCAPE '\\'`);
  }
  if (dateFrom !== undefined) { params.push(dateFrom); conditions.push(`e.occurred_at >= (($${params.length}::date)::timestamp AT TIME ZONE '${LOCAL_TIME_ZONE}')`); }
  if (dateTo !== undefined) { params.push(dateTo); conditions.push(`e.occurred_at < (($${params.length}::date + 1)::timestamp AT TIME ZONE '${LOCAL_TIME_ZONE}')`); }
  if (beforeId !== undefined) {
    params.push(beforeId);
    // The anchor has to be a row of the same tenant: an institution's event is
    // never a paging anchor of the platform view.
    const anchor = institutionId === null ? 'institution_id IS NULL' : 'institution_id = $1';
    conditions.push(
      `(e.occurred_at, e.id) < (SELECT occurred_at, id FROM domain_events WHERE id = $${params.length} AND ${anchor})`,
    );
  }
  if (enrollmentId !== undefined) {
    // An enrollment always belongs to an institution, so the platform view
    // has no enrollment to filter by.
    if (institutionId === null) throw invalidQuery();
    // The enrollment has to be one the caller may see: an enrollment of
    // another institution, or of a course outside the caller's scope, is a
    // 404 and never an empty list.
    await assertEnrollmentInScope(institutionId, courseIds, enrollmentId);
    params.push(String(enrollmentId));
    const textParam = `$${params.length}`;
    params.push(enrollmentId);
    const idParam = `$${params.length}`;
    conditions.push(enrollmentCondition(textParam, idParam));
  }

  params.push(limit);

  const text =
    `SELECT e.id, e.event_type, e.entity_type, e.entity_id, e.actor_user_id,
            e.actor_username, e.actor_name, e.payload, e.occurred_at
       FROM domain_events e
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.occurred_at DESC, e.id DESC
      LIMIT $${params.length}`;

  return { text, params, limit };
}
