import { z } from 'zod';
import { BODY_NOT_OBJECT } from './common.schema';

export const ABSENCE_REGISTER_MODES = ['search', 'roster'] as const;
export const REGISTER_MODE_INVALID = "El modo de registro debe ser 'search' o 'roster'";
export const REGISTER_COURSE_INVALID = 'absenceRegisterCourseId debe ser un entero positivo o null';
export const PREFERENCES_EMPTY = 'Indica absenceRegisterMode o absenceRegisterCourseId';

// The PUT is partial: either key may be sent alone, a key that is not sent
// keeps its stored value, and an explicit null course clears it. An absent
// key stays undefined, so it is told apart from an explicit null.
export const preferencesUpdateBody = z
  .object(
    {
      absenceRegisterMode: z.enum(ABSENCE_REGISTER_MODES, { error: REGISTER_MODE_INVALID }).optional(),
      absenceRegisterCourseId: z
        .number({ error: REGISTER_COURSE_INVALID })
        .int({ error: REGISTER_COURSE_INVALID })
        .positive({ error: REGISTER_COURSE_INVALID })
        .refine(Number.isSafeInteger, { error: REGISTER_COURSE_INVALID })
        .nullable()
        .optional(),
    },
    { error: BODY_NOT_OBJECT },
  )
  .refine(
    (body) => body.absenceRegisterMode !== undefined || body.absenceRegisterCourseId !== undefined,
    { error: PREFERENCES_EMPTY },
  );

export type PreferencesUpdateBody = z.infer<typeof preferencesUpdateBody>;
