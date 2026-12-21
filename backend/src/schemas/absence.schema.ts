import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  END_DATE_INVALID,
  ENROLLMENT_REQUIRED,
  START_DATE_INVALID,
  calendarDate,
  emptyAsMissing,
  optionalQueryDate,
  optionalQueryId,
  optionalText,
  positiveId,
} from './common.schema';

const TYPE_INVALID = 'El tipo debe ser F (falta) o AT (atraso)';
const TYPE_QUERY_INVALID = "type debe ser 'F' o 'AT'";
const IS_JUSTIFIED_INVALID = "is_justified debe ser 'true' o 'false'";
const RANGE_INVALID = 'La fecha de inicio debe ser anterior o igual a la fecha de fin';
const DATE_INVALID = 'La fecha debe ser una fecha válida (YYYY-MM-DD)';

const upperCased = (value: unknown) => {
  const first = emptyAsMissing(value);
  return typeof first === 'string' ? first.toUpperCase() : first;
};

export const absenceListQuery = z.object({
  enrollment_id: optionalQueryId('enrollment_id'),
  course_id: optionalQueryId('course_id'),
  academic_year_id: optionalQueryId('academic_year_id'),
  date_from: optionalQueryDate('date_from'),
  date_to: optionalQueryDate('date_to'),
  type: z.preprocess(upperCased, z.enum(['F', 'AT'], { error: TYPE_QUERY_INVALID }).optional()),
  is_justified: z.preprocess(emptyAsMissing, z.enum(['true', 'false'], { error: IS_JUSTIFIED_INVALID }).optional()),
});

export const absenceCreate = z
  .object(
    {
      enrollmentId: positiveId(ENROLLMENT_REQUIRED),
      type: z.enum(['F', 'AT'], { error: TYPE_INVALID }),
      dateFrom: calendarDate(START_DATE_INVALID),
      dateTo: calendarDate(END_DATE_INVALID),
      notes: optionalText('Las notas deben ser texto'),
    },
    { error: BODY_NOT_OBJECT },
  )
  .refine((data) => !data.dateFrom || !data.dateTo || data.dateFrom <= data.dateTo, {
    error: RANGE_INVALID,
    path: ['dateTo'],
  });

export const absenceUpdate = z.object(
  {
    date: calendarDate(DATE_INVALID).optional(),
    type: z.enum(['F', 'AT'], { error: TYPE_INVALID }).optional(),
    notes: optionalText('Las notas deben ser texto'),
    photoSource: optionalText('photoSource debe ser texto'),
  },
  { error: BODY_NOT_OBJECT },
);

const NOTIFIED_INVALID = 'notified debe ser true o false';

// The toggle sends the state it wants, so a double click is harmless.
export const absenceNotifiedBody = z.object(
  { notified: z.boolean({ error: NOTIFIED_INVALID }) },
  { error: BODY_NOT_OBJECT },
);

export type AbsenceListQuery = z.infer<typeof absenceListQuery>;
export type AbsenceNotifiedBody = z.infer<typeof absenceNotifiedBody>;
export type AbsenceCreate = z.infer<typeof absenceCreate>;
export type AbsenceUpdate = z.infer<typeof absenceUpdate>;
