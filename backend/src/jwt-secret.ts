export const JWT_SECRET_MIN_LENGTH = 32;

const WEAK_SECRETS = ['secret', 'change_me_to_a_long_random_secret'];

// The reason is written to the startup log, so it never carries the value.
export function jwtSecretProblem(value: string | undefined): string | null {
  if (value === undefined) return 'JWT_SECRET no está definida';
  if (value.trim() === '') return 'JWT_SECRET está vacía';
  if (WEAK_SECRETS.includes(value.trim().toLowerCase())) return 'JWT_SECRET usa un valor inseguro conocido';
  if (value.length < JWT_SECRET_MIN_LENGTH) {
    return `JWT_SECRET debe tener al menos ${JWT_SECRET_MIN_LENGTH} caracteres`;
  }
  return null;
}

// Read on every call: the env is loaded after this module is imported, and a
// test may change it between calls.
export function getJwtSecret(): string {
  const value = process.env.JWT_SECRET;
  const problem = jwtSecretProblem(value);
  if (problem) throw new Error(problem);
  return value as string;
}
