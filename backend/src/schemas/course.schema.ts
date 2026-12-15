import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  optionalBoolean,
  optionalText,
  requiredName,
} from './common.schema';

export const SHIFTS = ['MATUTINA', 'VESPERTINA', 'NOCTURNA'] as const;
export type Shift = typeof SHIFTS[number];

const NAME_REQUIRED = 'El nombre del curso es obligatorio';
const SHIFT_INVALID = 'Jornada inválida';
const SECTION_TOO_LONG = 'La sección no puede superar 10 caracteres';

const shift = z
  .string({ error: SHIFT_INVALID })
  .refine((v) => (SHIFTS as readonly string[]).includes(v.toUpperCase()), { error: SHIFT_INVALID });

const name = () => requiredName(NAME_REQUIRED);
const fullName = () => optionalText('El nombre completo debe ser texto');
const section = () =>
  optionalText('La sección debe ser texto').refine(
    (v) => v == null || v.length <= 10,
    { error: SECTION_TOO_LONG },
  );

export const courseCreate = z.object(
  {
    name: name(),
    fullName: fullName(),
    section: section(),
    shift: shift.optional(),
  },
  { error: BODY_NOT_OBJECT },
);

export const courseUpdate = z.object(
  {
    name: name().optional(),
    fullName: fullName(),
    section: section(),
    shift: shift.optional(),
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
  },
  { error: BODY_NOT_OBJECT },
);

export type CourseCreate = z.infer<typeof courseCreate>;
export type CourseUpdate = z.infer<typeof courseUpdate>;
