import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  ENROLLMENT_REQUIRED,
  calendarDate,
  firstValue,
  idParam,
  positiveId,
} from './common.schema';
import { STATS_VISIBILITY_VALUES } from '../services/enrollment-withdrawal';

const QUERY_INVALID = 'Parámetros de consulta inválidos';
const REASON_REQUIRED = 'El motivo del retiro es obligatorio';
const WITHDRAWAL_DATE_INVALID = 'withdrawalDate debe tener formato YYYY-MM-DD';
const NOTES_TOO_LONG = 'Las observaciones no pueden superar 1000 caracteres';
const STATS_VISIBILITY_INVALID = 'statsVisibility inválido';
const MAX_NOTES_LENGTH = 1000;

// Unlike every other list, an empty withdrawal filter stays invalid.
const queryId = () => z.preprocess(firstValue, idParam(QUERY_INVALID).optional());
const queryDate = () => z.preprocess(firstValue, calendarDate(QUERY_INVALID).optional());
const statusParam = z.preprocess(
  firstValue,
  z.enum(['active', 'reverted', 'all'], { error: QUERY_INVALID }).default('active'),
);

export const withdrawalListQuery = z.object({
  status: statusParam,
  academic_year_id: queryId(),
  course_id: queryId(),
  reason_id: queryId(),
  student_id: queryId(),
  date_from: queryDate(),
  date_to: queryDate(),
});

export const withdrawalStatsQuery = z.object({
  academic_year_id: queryId(),
  course_id: queryId(),
  reason_id: queryId(),
  date_from: queryDate(),
  date_to: queryDate(),
});

// The same text for a value that is not text: today's answer.
const notes = z
  .string({ error: NOTES_TOO_LONG })
  .nullable()
  .optional()
  .transform((value) => {
    if (value === undefined || value === null) return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  })
  .refine((value) => value === null || value.length <= MAX_NOTES_LENGTH, { error: NOTES_TOO_LONG });

export const withdrawalCreateBody = z.object(
  {
    enrollmentId: positiveId(ENROLLMENT_REQUIRED),
    reasonId: positiveId(REASON_REQUIRED),
    withdrawalDate: calendarDate(WITHDRAWAL_DATE_INVALID).nullable().optional(),
    notes,
    statsVisibility: z.enum(STATS_VISIBILITY_VALUES, { error: STATS_VISIBILITY_INVALID }).optional(),
  },
  { error: BODY_NOT_OBJECT },
);

export const withdrawalVisibilityBody = z.object(
  { statsVisibility: z.enum(STATS_VISIBILITY_VALUES, { error: STATS_VISIBILITY_INVALID }) },
  { error: BODY_NOT_OBJECT },
);

export const studentIdParams = z.object({ studentId: idParam() });

export type WithdrawalListQuery = z.infer<typeof withdrawalListQuery>;
export type WithdrawalStatsQuery = z.infer<typeof withdrawalStatsQuery>;
export type WithdrawalCreateBody = z.infer<typeof withdrawalCreateBody>;
export type WithdrawalVisibilityBody = z.infer<typeof withdrawalVisibilityBody>;
export type StudentIdParams = z.infer<typeof studentIdParams>;
