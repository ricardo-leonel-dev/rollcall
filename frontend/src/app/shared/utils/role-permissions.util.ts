// Editing roles and the permissions of a role is reserved to the superadmin:
// the backend answers 403 to anybody else. Reading roles and permissions
// stays open to everybody, so the screens that only read them keep working
// as they are.
//
// The superadmin role is protected: it cannot be renamed nor deactivated,
// and the name "superadmin" is reserved for it. Its name is stored trimmed
// and lowercase, so the check runs on the normalized value.

export const SUPERADMIN_ROLE_NAME = 'superadmin';

export const PROTECTED_ROLE_NAME_HINT = 'El rol superadmin no se puede renombrar';

export const GENERIC_ROLE_ERROR = 'Error al guardar';

export function isProtectedRoleName(name: string | null | undefined): boolean {
  return (name ?? '').trim().toLowerCase() === SUPERADMIN_ROLE_NAME;
}

// The payload of a role save. A protected role is never renamed: the request
// carries only its description, which the backend does allow to change.
export interface RolePayload {
  name?: string;
  description: string | null;
}

export function rolePayload(
  name: string,
  description: string | null,
  isProtected: boolean,
): RolePayload {
  return isProtected ? { description } : { name, description };
}

// The reason the backend gives is the one the user needs to read: why the
// write was refused (403), why the name is reserved (409) or why the role
// cannot be modified (409). Every failure that carries no reason falls back
// to a generic message.
export function roleFailureMessage(error: unknown, fallback: string = GENERIC_ROLE_ERROR): string {
  return backendMessageOf(error) ?? fallback;
}

function backendMessageOf(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const body = (error as { error?: unknown }).error;
  if (typeof body === 'string') return body.trim() || null;
  if (!body || typeof body !== 'object') return null;
  const message = (body as { error?: unknown }).error;
  if (typeof message !== 'string') return null;
  return message.trim() || null;
}
