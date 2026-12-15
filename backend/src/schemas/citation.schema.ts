import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  ENROLLMENT_REQUIRED,
  calendarDate,
  emptyAsMissing,
  idList,
  optionalQueryId,
  optionalText,
  positiveId,
} from './common.schema';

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

export type CitationListQuery = z.infer<typeof citationListQuery>;
export type CitationCreate = z.infer<typeof citationCreate>;
export type CitationUpdate = z.infer<typeof citationUpdate>;
