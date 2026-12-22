import { z } from 'zod';
import { calendarDate, firstValue, idParam } from './common.schema';

export const INVALID_QUERY = 'Parámetros de consulta inválidos';

// The longest term a search accepts: the width of the column the term is
// compared against, so a longer one could never match a whole name.
const SEARCH_MAX = 255;
const TYPE_MAX = 64;

const optionalFirst = <T extends z.ZodType>(schema: T) => z.preprocess(firstValue, schema.optional());

const limit = () =>
  z
    .string({ error: INVALID_QUERY })
    .regex(/^\d+$/, { error: INVALID_QUERY })
    .transform(Number)
    .refine((value) => Number.isSafeInteger(value) && value >= 1 && value <= 200, { error: INVALID_QUERY });

const type = () =>
  z
    .string({ error: INVALID_QUERY })
    .min(1, { error: INVALID_QUERY })
    .max(TYPE_MAX, { error: INVALID_QUERY });

// A search term: trimmed, and never longer than SEARCH_MAX. A term that is
// empty after the trim is a bad query value, not 'no filter'.
const search = () =>
  z
    .string({ error: INVALID_QUERY })
    .trim()
    .min(1, { error: INVALID_QUERY })
    .max(SEARCH_MAX, { error: INVALID_QUERY });

export const auditEventQuery = z.object({
  limit: optionalFirst(limit()),
  entity_type: optionalFirst(type()),
  event_type: optionalFirst(type()),
  entity_id: optionalFirst(idParam(INVALID_QUERY)),
  actor_user_id: optionalFirst(idParam(INVALID_QUERY)),
  username: optionalFirst(search()),
  ip: optionalFirst(search()),
  before_id: optionalFirst(idParam(INVALID_QUERY)),
  date_from: optionalFirst(calendarDate(INVALID_QUERY)),
  date_to: optionalFirst(calendarDate(INVALID_QUERY)),
  enrollment_id: optionalFirst(idParam(INVALID_QUERY)),
});

// The platform view has no enrollment to filter by: an enrollment always
// belongs to an institution.
export const platformAuditEventQuery = auditEventQuery.extend({
  enrollment_id: z.preprocess(firstValue, z.unknown().refine((value) => value === undefined, { error: INVALID_QUERY })),
});

// The summary of the platform view: the filters of the platform listing
// without the two that only page it, and with the scope the summary counts.
// There is no other view to summarize, so the scope is not optional here.
export const platformAuditEventSummaryQuery = auditEventQuery
  .omit({ limit: true, before_id: true })
  .extend({
    // Unlike the filters, a repeated scope is refused, as in the listing.
    scope: z.string({ error: INVALID_QUERY }).refine((value) => value === 'platform', { error: INVALID_QUERY }),
    enrollment_id: z.preprocess(firstValue, z.unknown().refine((value) => value === undefined, { error: INVALID_QUERY })),
  });

export type AuditEventQuery = z.output<typeof auditEventQuery>;
export type PlatformAuditEventSummaryQuery = z.output<typeof platformAuditEventSummaryQuery>;
