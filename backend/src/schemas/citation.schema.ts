import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  ENROLLMENT_REQUIRED,
  calendarDate,
  daysBetween,
  emptyAsMissing,
  requiredQueryDate,
  idList,
  optionalQueryId,
  optionalText,
  positiveId,
} from './common.schema';
import { SLOT_MINUTES } from '../services/citation-slot';

const TIME_REQUIRED = 'El campo time es obligatorio';
const TIME_FORMAT = 'El campo time debe tener formato HH:MM';
const TIME_EMPTY = 'El campo time no puede estar vacío';
const DATE_REQUIRED = 'El campo date es obligatorio';
const DATE_FORMAT = 'El campo date debe tener formato YYYY-MM-DD';
const REASONS_REQUIRED = 'Debe seleccionar al menos un motivo';
const REASON_IDS_INVALID = 'reasonIds debe contener ids enteros positivos';
const OBSERVATIONS_TEXT = 'Las observaciones deben ser texto';
const STATUS_INVALID = "status debe ser 'pending' o 'closed'";
const ACADEMIC_YEAR_REQUIRED = 'academic_year_id es requerido junto con course_id';
const FILTERS_REQUIRED = 'Debe especificar course_id y academic_year_id, o enrollment_id';

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export const citationListQuery = z
  .object({
    course_id: optionalQueryId('course_id'),
    academic_year_id: optionalQueryId('academic_year_id'),
    enrollment_id: optionalQueryId('enrollment_id'),
    status: z.preprocess(emptyAsMissing, z.enum(['pending', 'closed'], { error: STATUS_INVALID }).optional()),
  })
  .superRefine((query, ctx) => {
    if (query.course_id !== undefined && query.academic_year_id === undefined) {
      ctx.addIssue({ code: 'custom', message: ACADEMIC_YEAR_REQUIRED, path: ['academic_year_id'] });
    }
    if (query.course_id === undefined && query.enrollment_id === undefined) {
      ctx.addIssue({ code: 'custom', message: FILTERS_REQUIRED, path: [] });
    }
  });

export const citationCreate = z.object(
  {
    time: z
      .string({ error: TIME_REQUIRED })
      .min(1, { error: TIME_REQUIRED })
      .regex(TIME_RE, { error: TIME_FORMAT }),
    date: z
      .string({ error: DATE_REQUIRED })
      .min(1, { error: DATE_REQUIRED })
      .pipe(calendarDate(DATE_FORMAT)),
    enrollmentId: positiveId(ENROLLMENT_REQUIRED),
    reasonIds: idList(REASONS_REQUIRED, REASON_IDS_INVALID),
    observations: optionalText(OBSERVATIONS_TEXT),
  },
  { error: BODY_NOT_OBJECT },
);

export const citationUpdate = z.object(
  {
    time: z
      .string({ error: TIME_EMPTY })
      .min(1, { error: TIME_EMPTY })
      .regex(TIME_RE, { error: TIME_FORMAT })
      .optional(),
    date: calendarDate(DATE_FORMAT).optional(),
    reasonIds: idList(REASONS_REQUIRED, REASON_IDS_INVALID).optional(),
    observations: optionalText(OBSERVATIONS_TEXT),
  },
  { error: BODY_NOT_OBJECT },
);

export const citationReschedule = z.object(
  {
    date: citationCreate.shape.date,
    time: citationCreate.shape.time,
  },
  { error: BODY_NOT_OBJECT },
);

const AGENDA_ORDER_INVALID = 'date_from debe ser anterior o igual a date_to';
const AGENDA_SPAN_INVALID = 'El rango de consulta no puede superar 31 días';

export const citationAgendaQuery = z
  .object({
    date_from: requiredQueryDate('date_from', 'date_from es obligatorio'),
    date_to: requiredQueryDate('date_to', 'date_to es obligatorio'),
    enrollment_id: optionalQueryId('enrollment_id'),
  })
  .superRefine((data, ctx) => {
    if (data.date_from > data.date_to) {
      ctx.addIssue({ code: 'custom', message: AGENDA_ORDER_INVALID, path: ['date_from'] });
      return;
    }
    if (daysBetween(data.date_from, data.date_to) + 1 > 31) {
      ctx.addIssue({ code: 'custom', message: AGENDA_SPAN_INVALID, path: ['date_to'] });
    }
  });

const OUTCOME_INVALID = 'outcome debe ser uno de: attended, no_show';

export const citationOutcomeBody = z.object(
  { outcome: z.enum(['attended', 'no_show'], { error: OUTCOME_INVALID }) },
  { error: BODY_NOT_OBJECT },
);

const SLOT_MINUTES_INVALID = 'slotMinutes debe ser uno de: 10, 15, 20, 30, 45, 60';

export const citationSettingsUpdate = z.object(
  {
    slotMinutes: z
      .number({ error: SLOT_MINUTES_INVALID })
      .refine((value) => (SLOT_MINUTES as readonly number[]).includes(value), { error: SLOT_MINUTES_INVALID }),
  },
  { error: BODY_NOT_OBJECT },
);

export type CitationListQuery = z.infer<typeof citationListQuery>;
export type CitationSettingsUpdate = z.infer<typeof citationSettingsUpdate>;
export type CitationAgendaQuery = z.infer<typeof citationAgendaQuery>;
export type CitationCreate = z.infer<typeof citationCreate>;
export type CitationUpdate = z.infer<typeof citationUpdate>;
export type CitationReschedule = z.infer<typeof citationReschedule>;
export type ManualOutcome = z.infer<typeof citationOutcomeBody>['outcome'];
