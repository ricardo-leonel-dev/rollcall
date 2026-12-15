import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  END_DATE_INVALID,
  START_DATE_INVALID,
  isCalendarDate,
  optionalQueryId,
  optionalText,
  positiveId,
} from './common.schema';

const PERIOD_DATES_REQUIRED = 'El período debe tener fecha de inicio y fecha de fin.';
const NAME_EMPTY = 'El nombre del período no puede estar vacío';
const NAME_TOO_LONG = 'El nombre del período no puede superar 60 caracteres';
const SEQUENCE_INVALID = 'sequenceNumber debe ser un entero positivo';
const DESCRIPTION_INVALID = 'La descripción debe ser texto';

export const quarterListQuery = z.object({
  academic_year_id: optionalQueryId('academic_year_id'),
});

const quarterName = () =>
  z.string({ error: NAME_EMPTY }).trim().min(1, { error: NAME_EMPTY }).max(60, { error: NAME_TOO_LONG });

// Missing or null dates give the period message; any other value gives the format message.
const quarterDate = (message: string) =>
  z.string({ error: (iss) => (iss.input == null ? PERIOD_DATES_REQUIRED : message) }).refine(isCalendarDate, { error: message });

export const quarterCreate = z.object(
  {
    startDate: quarterDate(START_DATE_INVALID),
    endDate: quarterDate(END_DATE_INVALID),
    name: quarterName(),
    sequenceNumber: positiveId(SEQUENCE_INVALID).optional(),
    description: optionalText(DESCRIPTION_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export const quarterUpdate = z.object(
  {
    startDate: quarterDate(START_DATE_INVALID).optional(),
    endDate: quarterDate(END_DATE_INVALID).optional(),
    name: quarterName().optional(),
    sequenceNumber: positiveId(SEQUENCE_INVALID).optional(),
    description: optionalText(DESCRIPTION_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type QuarterListQuery = z.infer<typeof quarterListQuery>;
export type QuarterCreate = z.infer<typeof quarterCreate>;
export type QuarterUpdate = z.infer<typeof quarterUpdate>;
