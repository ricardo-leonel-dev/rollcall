import { IsNull } from 'typeorm';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import { AppDataSource } from '../data-source';
import { User } from '../entities/User';
import { Role } from '../entities/Role';
import { Institution } from '../entities/Institution';
import { UserModule } from '../entities/UserModule';
import { getJwtSecret } from '../jwt-secret';
import { recordEvents } from './domain-event.service';
import { lockLiveUser, roleNameOf, snapshotsDiffer, userSnapshot } from './user.service';

const JWT_EXPIRES_IN = () => process.env.JWT_EXPIRES_IN || '7d';

async function getInstitutionBranding(institutionId: number | null) {
  if (institutionId === null) return null;
  const inst = await AppDataSource.getRepository(Institution).findOne({ where: { id: institutionId } });
  if (!inst) return null;
  return {
    id: inst.id,
    name: inst.name,
    logoUrl: inst.logoUrl,
    primaryColor: inst.primaryColor,
    secondaryColor: inst.secondaryColor,
  };
}

// null = unrestricted (can navigate to every module) — true for superadmin
// always, and for any other user with zero rows in user_modules.
async function getModuleKeys(userId: number, roleName: string | null): Promise<string[] | null> {
  if (roleName === 'superadmin') return null;
  const rows = await AppDataSource.getRepository(UserModule).find({ where: { userId } });
  return rows.length ? rows.map(r => r.moduleKey) : null;
}

export async function login(username: string, password: string) {
  const userRepo = AppDataSource.getRepository(User);
  const user = await userRepo.findOne({ where: { username, isActive: true, deletedAt: IsNull() } });

  if (!user) throw Object.assign(new Error('Credenciales inválidas'), { status: 401 });

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) throw Object.assign(new Error('Credenciales inválidas'), { status: 401 });

  const roleRepo = AppDataSource.getRepository(Role);
  const role = user.roleId ? await roleRepo.findOne({ where: { id: user.roleId } }) : null;

  const payload = {
    id: user.id,
    username: user.username,
    roleId: user.roleId ?? 0,
    roleName: role?.name ?? '',
    institutionId: user.institutionId,
  };

  const token = jwt.sign(payload, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN() } as any);

  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      email: user.email,
      roleName: role?.name ?? null,
      roleId: user.roleId,
      institutionId: user.institutionId,
      avatarUrl: user.avatarUrl,
      title: user.title,
      signatureLabel: user.signatureLabel,
      institution: await getInstitutionBranding(user.institutionId),
      moduleKeys: await getModuleKeys(user.id, role?.name ?? null),
    },
  };
}

export async function getMe(userId: number) {
  const userRepo = AppDataSource.getRepository(User);
  const user = await userRepo.findOne({ where: { id: userId } });
  if (!user) throw Object.assign(new Error('Usuario no encontrado'), { status: 404 });

  const roleRepo = AppDataSource.getRepository(Role);
  const role = user.roleId ? await roleRepo.findOne({ where: { id: user.roleId } }) : null;

  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    email: user.email,
    roleName: role?.name ?? null,
    roleId: user.roleId,
    institutionId: user.institutionId,
    isActive: user.isActive,
    avatarUrl: user.avatarUrl,
    title: user.title,
    signatureLabel: user.signatureLabel,
    institution: await getInstitutionBranding(user.institutionId),
    moduleKeys: await getModuleKeys(user.id, role?.name ?? null),
  };
}

export async function updateMe(userId: number, data: Partial<{ fullName: string; email: string; title: string; signatureLabel: string }>) {
  // The row is read and written through the transaction's manager, so the
  // edit and its audit event share one fate: a failing event insert rolls
  // the edit back. The row lock serializes concurrent edits: each one
  // reads the "before" the previous one left.
  await AppDataSource.transaction(async (em) => {
    const user = await lockLiveUser(em, userId);
    const before = userSnapshot(user, await roleNameOf(em, user.roleId));

    if (data.fullName !== undefined)           user.fullName           = data.fullName;
    if (data.email !== undefined)              user.email              = data.email;
    if (data.title !== undefined)              user.title              = data.title;
    if (data.signatureLabel !== undefined)     user.signatureLabel     = data.signatureLabel;

    const after = userSnapshot(user, await roleNameOf(em, user.roleId));

    // The event is written before the row is saved, so an actor that
    // renames themself is recorded with the name they had when they made
    // the request. A superadmin account has no institution to file the
    // event under, so it records none.
    if (user.institutionId !== null && snapshotsDiffer(before, after)) {
      await recordEvents(em, [{
        institutionId: user.institutionId,
        eventType: 'UserUpdated',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
        payload: { before, after, passwordChanged: false },
      }]);
    }

    await em.save(user);
  });

  return getMe(userId);
}

export async function changePassword(userId: number, currentPassword: string, newPassword: string): Promise<void> {
  const userRepo = AppDataSource.getRepository(User);
  const user = await userRepo.findOne({ where: { id: userId } });
  if (!user) throw Object.assign(new Error('Usuario no encontrado'), { status: 404 });

  const valid = await bcrypt.compare(currentPassword, user.passwordHash);
  if (!valid) throw Object.assign(new Error('Contraseña actual incorrecta'), { status: 400 });

  // The hash is CPU work: it is computed before the transaction so it does
  // not hold the row lock open.
  const passwordHash = await bcrypt.hash(newPassword, 10);

  await AppDataSource.transaction(async (em) => {
    const locked = await lockLiveUser(em, userId);
    // The password changed between the read above and the lock: the old
    // password is checked again, so the answer stays the same.
    if (locked.passwordHash !== user.passwordHash) {
      const stillValid = await bcrypt.compare(currentPassword, locked.passwordHash);
      if (!stillValid) throw Object.assign(new Error('Contraseña actual incorrecta'), { status: 400 });
    }

    const before = userSnapshot(locked, await roleNameOf(em, locked.roleId));
    locked.passwordHash = passwordHash;
    const after = userSnapshot(locked, await roleNameOf(em, locked.roleId));

    // The snapshot carries no password data, so both sides are the same:
    // the flag says the password was the thing that changed.
    if (locked.institutionId !== null) {
      await recordEvents(em, [{
        institutionId: locked.institutionId,
        eventType: 'UserUpdated',
        entityType: 'user',
        entityId: userId,
        actorUserId: userId,
        payload: { before, after, passwordChanged: true },
      }]);
    }

    await em.save(locked);
  });
}

export async function updateAvatar(userId: number, avatarUrl: string) {
  const userRepo = AppDataSource.getRepository(User);
  const user = await userRepo.findOne({ where: { id: userId } });
  if (!user) throw Object.assign(new Error('Usuario no encontrado'), { status: 404 });

  // Clean up the previous uploaded file (not a preset) so they don't pile up on disk.
  if (user.avatarUrl?.startsWith('/api/uploads/avatars/')) {
    const oldPath = path.join(process.cwd(), 'uploads', 'avatars', path.basename(user.avatarUrl));
    fs.unlink(oldPath, () => {});
  }

  user.avatarUrl = avatarUrl;
  await userRepo.save(user);

  return getMe(userId);
}
