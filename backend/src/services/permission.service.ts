import { AppDataSource } from '../data-source';
import { RolePermission } from '../entities/RolePermission';

const SUPERADMIN = 'superadmin';

export interface EffectivePermission {
  resource: string;
  canRead: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canDelete: boolean;
}

// Effective permissions of the caller only: the rows of the caller's own role.
// Superadmin bypasses every grant, exactly like role.middleware.ts does, so it
// gets every known resource with all flags on — the resource list comes from
// the whole role_permissions table because the superadmin's own rows need not
// be seeded.
export async function getEffectivePermissions(roleId: number, roleName: string): Promise<EffectivePermission[]> {
  if (roleName === SUPERADMIN) {
    const rows = await AppDataSource.query(
      `SELECT DISTINCT resource FROM role_permissions ORDER BY resource ASC`,
    ) as Array<{ resource: string }>;

    return rows.map((row) => ({
      resource: row.resource,
      canRead: true,
      canCreate: true,
      canUpdate: true,
      canDelete: true,
    }));
  }

  const perms = await AppDataSource.getRepository(RolePermission).find({
    where: { roleId },
    order: { resource: 'ASC' },
  });

  return perms.map((perm) => ({
    resource: perm.resource,
    canRead: perm.canRead,
    canCreate: perm.canCreate,
    canUpdate: perm.canUpdate,
    canDelete: perm.canDelete,
  }));
}
