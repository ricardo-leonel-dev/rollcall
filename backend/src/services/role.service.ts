import { IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Role } from '../entities/Role';
import { RolePermission } from '../entities/RolePermission';

const repo = () => AppDataSource.getRepository(Role);
const permRepo = () => AppDataSource.getRepository(RolePermission);

const SUPERADMIN = 'superadmin';
const PROTECTED_MSG = 'El rol superadmin no se puede modificar ni eliminar';
const RESERVED_MSG = 'El nombre superadmin está reservado';
const NAME_REQUIRED_MSG = 'El nombre del rol es obligatorio';

const conflict = (message: string) => Object.assign(new Error(message), { status: 409 });

// Role names are stored trimmed and lowercase; every check runs on the normalized value.
function normalizeName(name: unknown): string {
  const normalized = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!normalized) throw Object.assign(new Error(NAME_REQUIRED_MSG), { status: 400 });
  return normalized;
}

export async function findAll() {
  return repo().find({ where: { deletedAt: IsNull() }, order: { name: 'ASC' } });
}

export async function findById(id: number) {
  const r = await repo().findOne({ where: { id, deletedAt: IsNull() } });
  if (!r) throw Object.assign(new Error('Rol no encontrado'), { status: 404 });
  return r;
}

export async function create(data: { name: string; description?: string }) {
  const name = normalizeName(data.name);
  if (name === SUPERADMIN) throw conflict(RESERVED_MSG);
  const r = repo().create({ name, description: data.description ?? null });
  return repo().save(r);
}

export async function update(id: number, data: Partial<{ name: string; description: string; isActive: boolean }>) {
  const r = await findById(id);
  const changes = { ...data };
  if (changes.name !== undefined) changes.name = normalizeName(changes.name);
  if (r.name === SUPERADMIN) {
    const renames = changes.name !== undefined && changes.name !== SUPERADMIN;
    const deactivates = changes.isActive === false;
    if (renames || deactivates) throw conflict(PROTECTED_MSG);
  } else if (changes.name === SUPERADMIN) {
    throw conflict(RESERVED_MSG);
  }
  Object.assign(r, changes);
  return repo().save(r);
}

export async function remove(id: number) {
  const r = await findById(id);
  if (r.name === SUPERADMIN) throw conflict(PROTECTED_MSG);
  r.deletedAt = new Date();
  r.isActive = false;
  await repo().save(r);
}

export async function getPermissions(roleId: number) {
  return permRepo().find({ where: { roleId }, order: { resource: 'ASC' } });
}

export async function updatePermissions(roleId: number, perms: Array<{
  resource: string; canRead: boolean; canCreate: boolean; canUpdate: boolean; canDelete: boolean;
}>) {
  return AppDataSource.transaction(async (em) => {
    for (const p of perms) {
      await em.upsert(RolePermission, {
        roleId,
        resource: p.resource,
        canRead: p.canRead,
        canCreate: p.canCreate,
        canUpdate: p.canUpdate,
        canDelete: p.canDelete,
      }, ['roleId', 'resource']);
    }
    return em.find(RolePermission, { where: { roleId }, order: { resource: 'ASC' } });
  });
}
