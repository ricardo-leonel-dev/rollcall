import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  emptyAsMissing,
  firstValue,
  idParam,
  nullableCalendarDate,
  nullableText,
  optionalBoolean,
} from './common.schema';
import { ID_NUMBER_FIELD, upperName } from './guardian.schema';

const NAME_REQUIRED = 'El nombre del estudiante es obligatorio';
const NAME_TOO_LONG = 'El nombre del estudiante no puede superar 200 caracteres';
const ACADEMIC_YEAR_QUERY_INVALID = 'academic_year_id inválido';

export const studentListQuery = z.object({
  academic_year_id: z.preprocess(emptyAsMissing, idParam(ACADEMIC_YEAR_QUERY_INVALID).optional()),
  search: z.preprocess(firstValue, z.string().optional()),
});

const studentFields = {
  idNumber: ID_NUMBER_FIELD,
  gender: nullableText('El sexo debe ser texto', { length: 1, message: 'El sexo debe tener un solo carácter' }),
  birthDate: nullableCalendarDate('La fecha de nacimiento debe tener formato YYYY-MM-DD').optional(),
};

export const studentCreateBody = z.object(
  { name: upperName(NAME_REQUIRED, NAME_TOO_LONG), ...studentFields },
  { error: BODY_NOT_OBJECT },
);

export const studentUpdateBody = z.object(
  {
    name: upperName(NAME_REQUIRED, NAME_TOO_LONG).optional(),
    ...studentFields,
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type StudentListQuery = z.infer<typeof studentListQuery>;
export type StudentCreateBody = z.infer<typeof studentCreateBody>;
export type StudentUpdateBody = z.infer<typeof studentUpdateBody>;
