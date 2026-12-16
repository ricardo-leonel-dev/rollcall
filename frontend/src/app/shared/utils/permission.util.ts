import type { EffectivePermission } from '../../core/models/index';

export interface ResourceFlags {
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

export const NO_FLAGS: ResourceFlags = { canCreate: false, canUpdate: false, canDelete: false };

export function resolveResourcePermissions(
  rows: readonly EffectivePermission[] | null,
  resource: string,
  isSuperAdmin: boolean,
): ResourceFlags {
  if (isSuperAdmin) return { canCreate: true, canUpdate: true, canDelete: true };
  const row = rows?.find((r) => r.resource === resource);
  if (!row) return { ...NO_FLAGS };
  return {
    canCreate: !!row.canCreate,
    canUpdate: !!row.canUpdate,
    canDelete: !!row.canDelete,
  };
}

// Reading a resource the role was not given is the same as not having the
// resource at all: the rows that never arrived (a failed request) leave the
// door closed.
export function canReadResource(
  rows: readonly EffectivePermission[] | null,
  resource: string,
  isSuperAdmin: boolean,
): boolean {
  if (isSuperAdmin) return true;
  const row = rows?.find((r) => r.resource === resource);
  return !!row?.canRead;
}

// Whether the caller may register absences: the module has to be reachable and
// the role has to be allowed to create them. The superadmin may do everything
// without asking, so it does not need the module nor the rows.
export function canRegisterAbsences(
  rows: readonly EffectivePermission[] | null,
  isSuperAdmin: boolean,
  canAccessAbsencesModule: boolean,
): boolean {
  if (!isSuperAdmin && !canAccessAbsencesModule) return false;
  return resolveResourcePermissions(rows, 'absences', isSuperAdmin).canCreate;
}

// The caller's own permissions: the backend answers from the session, so
// reading them does not need the permission to read roles.
export const OWN_PERMISSIONS_URL = '/api/permissions/me';

// Whether the caller may read a resource. The superadmin reads every resource,
// so its permissions are not asked for; a request that fails leaves the door
// closed. The request is given by the caller so the decision can be tested
// without Angular.
export async function loadOwnReadPermission(
  get: (url: string) => Promise<readonly EffectivePermission[]>,
  resource: string,
  isSuperAdmin: boolean,
): Promise<boolean> {
  const rows = isSuperAdmin ? null : await get(OWN_PERMISSIONS_URL).catch(() => null);
  return canReadResource(rows, resource, isSuperAdmin);
}

// What the caller may do with a resource. Same rules as the read gate: the
// superadmin may do everything without asking, and a request that fails gives
// no action at all.
export async function loadOwnResourceFlags(
  get: (url: string) => Promise<readonly EffectivePermission[]>,
  resource: string,
  isSuperAdmin: boolean,
): Promise<ResourceFlags> {
  const rows = isSuperAdmin ? null : await get(OWN_PERMISSIONS_URL).catch(() => null);
  return resolveResourcePermissions(rows, resource, isSuperAdmin);
}
