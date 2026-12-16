import { z } from 'zod';
import { BODY_NOT_OBJECT, calendarDate, digitsId, emptyAsMissing } from './common.schema';

const VOICE_COURSE_REQUIRED = 'Debes seleccionar un curso antes de registrar una inasistencia por voz';
const PHOTO_COURSE_REQUIRED = 'Debes seleccionar un curso antes de procesar una foto';
const DATE_INVALID = 'date debe tener formato YYYY-MM-DD';

// The text fields of a multipart request arrive as strings.
const id = (message: string) => digitsId(message).transform(Number);

export const voiceAbsenceBody = z.object(
  {
    course_id: id(VOICE_COURSE_REQUIRED),
    academic_year_id: id(VOICE_COURSE_REQUIRED),
  },
  { error: BODY_NOT_OBJECT },
);

export const photoAbsenceBody = z.object(
  {
    course_id: id(PHOTO_COURSE_REQUIRED),
    academic_year_id: id(PHOTO_COURSE_REQUIRED),
    date: z.preprocess(emptyAsMissing, calendarDate(DATE_INVALID).optional()),
  },
  { error: BODY_NOT_OBJECT },
);

export type VoiceAbsenceBody = z.output<typeof voiceAbsenceBody>;
export type PhotoAbsenceBody = z.output<typeof photoAbsenceBody>;
