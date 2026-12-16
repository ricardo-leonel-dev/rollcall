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
import { assertLoginAllowed, recordLoginFailure, recordLoginSuccess } from './login-rate-limit.service';
import { NO_CLIENT, ClientInfo } from '../middleware/client-info';
import { lockLiveUser, roleNameOf, snapshotsDiffer, userSnapshot } from './user.service';
import { PASSWORD_HAS_USERNAME, passwordContainsUsername } from '../schemas/password-policy';
import { ProfileUpdateBody } from '../schemas/auth.schema';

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

// The payload of a login event carries no password: neither the submitted
// one, nor the stored hash, nor a key that could hold them. Only the
// attempted username, the reason and what the request says about the client.
//
// A failed attempt has no actor: nobody authenticated. The user the attempt
// targeted is the entity, and there is none when the username matches no row.
function loginEvent(
  eventType: 'LoginSucceeded' | 'LoginFailed',
  target: { institutionId: number | null; entityId: number | null; actorUserId: number | null },
  client: ClientInfo,
  extra: Record<string, unknown> = {},
) {
  return {
    institutionId: target.institutionId,
    eventType,
    entityType: 'access' as const,
    entityId: target.entityId,
    actorUserId: target.actorUserId,
    payload: { before: null, after: null, ...extra, ip: client.ip, userAgent: client.userAgent },
  };
}

// The attempted username is cut to the size of the column: a client can send
// anything, and the trail must not grow with it.
function attemptedUsername(username: string): string {
  return String(username).slice(0, 100);
}

export async function login(username: string, password: string, client: ClientInfo = NO_CLIENT) {
  // The limit is checked before the password is compared: a blocked attempt
  // answers 429 even with the right password, so the right password cannot
  // be used to keep probing past the limit.
  await assertLoginAllowed(username, client);

  let result;
  try {
    result = await authenticate(username, password, client);
  } catch (err) {
    // Only a rejected credential is counted: a request without a field never
    // reaches the service, and a failure of the server is not the client's
    // fault.
    if ((err as { status?: number }).status === 401) await recordLoginFailure(username, client);
    throw err;
  }

  // A successful login clears the counter of the pair of address and
  // username; the counter of the address alone keeps the failures of the
  // other usernames.
  await recordLoginSuccess(username, client);

  return result;
}

async function authenticate(username: string, password: string, client: ClientInfo) {
  const userRepo = AppDataSource.getRepository(User);
  // The lookup is not filtered by the account's state: an inactive or
  // soft-deleted account has to be found too, so one query decides the case
  // the event records. `username` is unique across every row, so the row
  // found is the account the attempt named.
  const user = await userRepo.findOne({ where: { username } });

  if (!user) {
    // Nobody authenticated, so there is no actor: the event points at the
    // user the attempt meant to reach, which does not exist.
    await recordEvents(AppDataSource.manager, [
      loginEvent('LoginFailed', { institutionId: null, entityId: null, actorUserId: null }, client, {
        username: attemptedUsername(username),
        reason: 'unknown_user',
      }),
    ]);
    throw Object.assign(new Error('Credenciales inválidas'), { status: 401 });
  }

  if (!user.isActive || user.deletedAt) {
    // The account is disabled: the password is not compared, as before.
    await recordEvents(AppDataSource.manager, [
      loginEvent('LoginFailed', { institutionId: user.institutionId, entityId: user.id, actorUserId: null }, client, {
        username: attemptedUsername(username),
        reason: 'inactive_user',
      }),
    ]);
    throw Object.assign(new Error('Credenciales inválidas'), { status: 401 });
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    await recordEvents(AppDataSource.manager, [
      loginEvent('LoginFailed', { institutionId: user.institutionId, entityId: user.id, actorUserId: null }, client, {
        username: attemptedUsername(username),
        reason: 'wrong_password',
      }),
    ]);
    throw Object.assign(new Error('Credenciales inválidas'), { status: 401 });
  }

  const roleRepo = AppDataSource.getRepository(Role);
  const role = user.roleId ? await roleRepo.findOne({ where: { id: user.roleId } }) : null;

  const payload = {
    id: user.id,
    username: user.username,
    roleId: user.roleId ?? 0,
    roleName: role?.name ?? '',
    institutionId: user.institutionId,
  };

  // The event is written before the token is signed: if the write fails the
  // request fails and no session is issued, so every login that answered 200
  // is in the trail. A superadmin has no institution, so its event is filed
  // without a tenant and only the platform view reads it.
  await recordEvents(AppDataSource.manager, [
    loginEvent('LoginSucceeded', { institutionId: user.institutionId, entityId: user.id, actorUserId: user.id }, client),
  ]);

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

export async function updateMe(userId: number, data: ProfileUpdateBody) {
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

  if (passwordContainsUsername(newPassword, user.username)) {
    throw Object.assign(new Error(PASSWORD_HAS_USERNAME), { status: 400 });
  }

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
