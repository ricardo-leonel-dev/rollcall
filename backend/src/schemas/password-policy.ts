import { z } from 'zod';
import { COMMON_PASSWORDS } from './common-passwords';

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;
export const PASSWORD_TOO_SHORT = 'La contraseña debe tener al menos 12 caracteres';
export const PASSWORD_TOO_LONG = 'La contraseña no puede superar 128 caracteres';
export const PASSWORD_COMMON = 'La contraseña es demasiado común; elige otra';
export const PASSWORD_HAS_USERNAME = 'La contraseña no puede contener el nombre de usuario';

// zod counts UTF-16 units, the policy counts Unicode code points.
const codePoints = (value: string) => [...value].length;

// The first rule the value breaks, or null. The value is never transformed.
export function passwordPolicyProblem(value: string): string | null {
  const length = codePoints(value);
  if (length < PASSWORD_MIN) return PASSWORD_TOO_SHORT;
  if (length > PASSWORD_MAX) return PASSWORD_TOO_LONG;
  if (COMMON_PASSWORDS.has(value.toLowerCase())) return PASSWORD_COMMON;
  return null;
}

// `requiredMessage` is the text of a missing, non-string or empty value on each route.
export const passwordStrength = (requiredMessage: string) =>
  z
    .string({ error: requiredMessage })
    .min(1, { error: requiredMessage })
    .superRefine((value, ctx) => {
      const problem = passwordPolicyProblem(value);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    });

// A username of one or two characters would refuse almost any password.
export function passwordContainsUsername(password: string, username: string): boolean {
  return codePoints(username) >= 3 && password.toLowerCase().includes(username.toLowerCase());
}
