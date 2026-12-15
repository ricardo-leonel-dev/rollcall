import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  ENROLLMENT_REQUIRED,
  idList,
  optionalQueryDate,
  optionalQueryId,
  optionalText,
  positiveId,
} from './common.schema';

const REASON_REQUIRED = 'El motivo de la justificación es obligatorio';
const REASON_TEXT = 'El motivo debe ser texto';
const NOTIFIED_BY_TEXT = 'notifiedBy debe ser texto';
const ABSENCES_REQUIRED = 'Debe seleccionar al menos una falta';
const ABSENCE_IDS_INVALID = 'absenceIds debe contener ids enteros positivos';

export const justificationListQuery = z
  .object({
    enrollment_id: optionalQueryId('enrollment_id'),
    course_id: optionalQueryId('course_id'),
    academic_year_id: optionalQueryId('academic_year_id'),
    date_from: optionalQueryDate('date_from'),
    date_to: optionalQueryDate('date_to'),
  })
  .refine((query) => !query.date_from || !query.date_to || query.date_from <= query.date_to, {
    error: 'date_from debe ser menor o igual a date_to',
    path: ['date_from'],
  });

export const justificationCreate = z.object(
  {
    enrollmentId: positiveId(ENROLLMENT_REQUIRED),
    reason: z
      .string({ error: REASON_REQUIRED })
      .refine((value) => value.trim().length > 0, { error: REASON_REQUIRED }),
    notifiedBy: optionalText(NOTIFIED_BY_TEXT),
    absenceIds: idList(ABSENCES_REQUIRED, ABSENCE_IDS_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export const justificationUpdate = z.object(
  {
    reason: z.string({ error: REASON_TEXT }).optional(),
    notifiedBy: optionalText(NOTIFIED_BY_TEXT),
    absenceIds: idList(ABSENCES_REQUIRED, ABSENCE_IDS_INVALID).optional(),
  },
  { error: BODY_NOT_OBJECT },
);

export type JustificationListQuery = z.infer<typeof justificationListQuery>;
export type JustificationCreate = z.infer<typeof justificationCreate>;
export type JustificationUpdate = z.infer<typeof justificationUpdate>;
