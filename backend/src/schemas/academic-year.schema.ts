import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  END_DATE_INVALID,
  IS_ACTIVE_INVALID,
  START_DATE_INVALID,
  nullableCalendarDate,
  optionalBoolean,
  requiredName,
} from './common.schema';

const NAME_REQUIRED = 'El nombre del año lectivo es obligatorio';

export const academicYearCreate = z.object(
  {
    name: requiredName(NAME_REQUIRED),
    startDate: nullableCalendarDate(START_DATE_INVALID).optional(),
    endDate: nullableCalendarDate(END_DATE_INVALID).optional(),
  },
  { error: BODY_NOT_OBJECT },
);

export const academicYearUpdate = z.object(
  {
    name: requiredName(NAME_REQUIRED).optional(),
    startDate: nullableCalendarDate(START_DATE_INVALID).optional(),
    endDate: nullableCalendarDate(END_DATE_INVALID).optional(),
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type AcademicYearCreate = z.infer<typeof academicYearCreate>;
export type AcademicYearUpdate = z.infer<typeof academicYearUpdate>;
