import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  EMAIL_NOT_TEXT,
  IS_ACTIVE_INVALID,
  firstValue,
  nullableText,
  optionalBoolean,
  requiredName,
} from './common.schema';

export const ID_NUMBER_FIELD = nullableText('La cédula debe ser texto', {
  length: 20,
  message: 'La cédula no puede superar 20 caracteres',
});

const NAME_REQUIRED = 'El nombre del representante es obligatorio';
const NAME_TOO_LONG = 'El nombre del representante no puede superar 200 caracteres';

// A required name stored upper-cased: the limit is checked on what is stored.
export const upperName = (required: string, tooLong: string) =>
  requiredName(required).refine((value) => value.toUpperCase().length <= 200, { error: tooLong });

export const guardianListQuery = z.object({
  search: z.preprocess(firstValue, z.string().optional()),
});

const guardianFields = {
  idNumber: ID_NUMBER_FIELD,
  phone: nullableText('El teléfono debe ser texto', { length: 20, message: 'El teléfono no puede superar 20 caracteres' }),
  email: nullableText(EMAIL_NOT_TEXT, { length: 150, message: 'El correo no puede superar 150 caracteres' }),
};

export const guardianCreateBody = z.object(
  { name: upperName(NAME_REQUIRED, NAME_TOO_LONG), ...guardianFields },
  { error: BODY_NOT_OBJECT },
);

export const guardianUpdateBody = z.object(
  {
    name: upperName(NAME_REQUIRED, NAME_TOO_LONG).optional(),
    ...guardianFields,
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type GuardianListQuery = z.infer<typeof guardianListQuery>;
export type GuardianCreateBody = z.infer<typeof guardianCreateBody>;
export type GuardianUpdateBody = z.infer<typeof guardianUpdateBody>;
