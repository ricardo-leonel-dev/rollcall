import { z } from 'zod';
import { BODY_NOT_OBJECT, requiredEmail } from './common.schema';
import { passwordStrength } from './password-policy';
import { userTextFields } from './user.schema';

export const LOGIN_REQUIRED = 'username y password requeridos';
const PASSWORD_CHANGE_REQUIRED = 'currentPassword y newPassword requeridos';
const PRESET_REQUIRED = 'preset requerido';

// Login values are never trimmed or cut: a whitespace-only or a very long
// username is still an attempt the limiter and the audit trail count.
const requiredText = (message: string) => z.string({ error: message }).min(1, { error: message });

export const loginBody = z.object(
  {
    username: requiredText(LOGIN_REQUIRED),
    password: requiredText(LOGIN_REQUIRED),
  },
  { error: BODY_NOT_OBJECT },
);

// The profile has two callers: one sends the email, the other (the signature
// save) omits it, and an omitted email means "unchanged".
export const profileUpdateBody = z.object(
  {
    ...userTextFields,
    email: requiredEmail.optional(),
  },
  { error: BODY_NOT_OBJECT },
);

export const passwordChangeBody = z.object(
  {
    currentPassword: requiredText(PASSWORD_CHANGE_REQUIRED),
    newPassword: passwordStrength(PASSWORD_CHANGE_REQUIRED),
  },
  { error: BODY_NOT_OBJECT },
);

export const avatarPresetBody = z.object(
  {
    preset: requiredText(PRESET_REQUIRED).max(493, { error: 'preset no puede superar 493 caracteres' }),
  },
  { error: BODY_NOT_OBJECT },
);

export type LoginBody = z.infer<typeof loginBody>;
export type ProfileUpdateBody = z.infer<typeof profileUpdateBody>;
export type PasswordChangeBody = z.infer<typeof passwordChangeBody>;
export type AvatarPresetBody = z.infer<typeof avatarPresetBody>;
