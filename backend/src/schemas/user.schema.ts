import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  IS_ACTIVE_INVALID,
  nullableText,
  optionalBoolean,
  optionalQueryId,
  positiveId,
  requiredEmail,
  requiredName,
} from './common.schema';
import { passwordPolicyProblem, passwordStrength } from './password-policy';

// Fixed set of navigable modules — not a DB-driven resource, so validated
// against this whitelist rather than a foreign key.
export const MODULE_KEYS = [
  'dashboard',
  'absences', 'absences:manual', 'absences:voice', 'absences:photo',
  'calendar',
  'justifications',
  'students',
  'admin', 'admin:users', 'admin:courses', 'admin:years', 'admin:permissions', 'admin:roster',
  'admin:withdrawal-reasons',
  'admin:citation-reasons',
  'admin:non-school-days',
  'student-report',
  'citations',
];

const USERNAME_REQUIRED = 'El nombre de usuario es obligatorio';
const USERNAME_TOO_LONG = 'El nombre de usuario no puede superar 100 caracteres';
const PASSWORD_REQUIRED = 'La contraseña es obligatoria';
const PASSWORD_NOT_TEXT = 'La contraseña debe ser texto';
const ROLE_ID_INVALID = 'roleId debe ser un entero positivo';
const INSTITUTION_ID_INVALID = 'institutionId debe ser un entero positivo';
const ACADEMIC_YEAR_ID_INVALID = 'academicYearId debe ser un entero positivo';
const COURSE_IDS_INVALID = 'courseIds debe ser una lista de enteros positivos';
const MODULE_KEYS_INVALID = 'moduleKeys debe ser una lista de módulos';

export const userTextFields = {
  fullName: nullableText('El nombre completo debe ser texto'),
  title: nullableText('El título debe ser texto', { length: 50, message: 'El título no puede superar 50 caracteres' }),
  signatureLabel: nullableText('La firma debe ser texto', { length: 150, message: 'La firma no puede superar 150 caracteres' }),
};

export const userListQuery = z.object({ academic_year_id: optionalQueryId('academic_year_id') });

const roleId = () => positiveId(ROLE_ID_INVALID).nullable().optional();

export const userCreateBody = z.object(
  {
    username: requiredName(USERNAME_REQUIRED, { length: 100, message: USERNAME_TOO_LONG }),
    password: passwordStrength(PASSWORD_REQUIRED),
    fullName: userTextFields.fullName,
    email: requiredEmail,
    roleId: roleId(),
    institutionId: positiveId(INSTITUTION_ID_INVALID).nullable().optional(),
    title: userTextFields.title,
    signatureLabel: userTextFields.signatureLabel,
  },
  { error: BODY_NOT_OBJECT },
);

// `''` and `null` keep meaning "no change": the dialog omits the password when it is empty.
const updatePassword = z
  .string({ error: PASSWORD_NOT_TEXT })
  .superRefine((value, ctx) => {
    if (value === '') return;
    const problem = passwordPolicyProblem(value);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  })
  .nullable()
  .optional();

export const userUpdateBody = z.object(
  {
    password: updatePassword,
    fullName: userTextFields.fullName,
    email: requiredEmail,
    roleId: roleId(),
    isActive: optionalBoolean(IS_ACTIVE_INVALID),
    title: userTextFields.title,
    signatureLabel: userTextFields.signatureLabel,
  },
  { error: BODY_NOT_OBJECT },
);

export const userCoursesBody = z.object(
  {
    academicYearId: positiveId(ACADEMIC_YEAR_ID_INVALID),
    courseIds: z.array(positiveId(COURSE_IDS_INVALID), { error: COURSE_IDS_INVALID }),
  },
  { error: BODY_NOT_OBJECT },
);

export const userModulesBody = z.object(
  {
    moduleKeys: z
      .array(z.unknown(), { error: MODULE_KEYS_INVALID })
      .superRefine((keys, ctx) => {
        const invalid = keys.filter((key) => typeof key !== 'string' || !MODULE_KEYS.includes(key as string));
        if (invalid.length) {
          ctx.addIssue({ code: 'custom', message: `Módulo(s) inválido(s): ${invalid.map(String).join(', ')}` });
        }
      })
      .transform((keys) => keys as string[]),
  },
  { error: BODY_NOT_OBJECT },
);

export type UserListQuery = z.infer<typeof userListQuery>;
export type UserCreateBody = z.infer<typeof userCreateBody>;
export type UserUpdateBody = z.infer<typeof userUpdateBody>;
export type UserCoursesBody = z.infer<typeof userCoursesBody>;
export type UserModulesBody = z.infer<typeof userModulesBody>;
