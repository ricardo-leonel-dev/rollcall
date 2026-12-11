import bcrypt from 'bcrypt';
import { EntityManager, FindOptionsWhere, In, IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { User } from '../entities/User';
import { Role } from '../entities/Role';
import { Institution } from '../entities/Institution';
import { Course } from '../entities/Course';
import { UserCourse } from '../entities/UserCourse';
import { UserModule } from '../entities/UserModule';
import { AcademicYear } from '../entities/AcademicYear';
import { lockOwner } from './enrollment.service';
import { recordEvents } from './domain-event.service';

const repo = () => AppDataSource.getRepository(User);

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
  'student-report',
  'citations',
];

async function assertRoleAssignable(roleId: number | undefined, isActorSuperAdmin: boolean) {
  if (!roleId) return;
  const role = await AppDataSource.getRepository(Role).findOne({ where: { id: roleId } });
  if (role?.name === 'superadmin' && !isActorSuperAdmin) {
    throw Object.assign(new Error('Solo un superadmin puede asignar el rol superadmin'), { status: 403 });
  }
}

// The audit snapshot carries the business fields only: the technical ones
// (createdAt/updatedAt/deletedAt) and the avatar would change the meaning
// of the record on every later read. The fields are listed one by one, so a
// column added to the user table later cannot leak into the trail.
export function userSnapshot(u: User, roleName: string | null) {
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName ?? null,
    email: u.email ?? null,
    roleId: u.roleId ?? null,
    roleName: roleName ?? null,
    institutionId: u.institutionId ?? null,
    isActive: u.isActive,
    title: u.title ?? null,
    signatureLabel: u.signatureLabel ?? null,
  };
}

export type UserSnapshot = ReturnType<typeof userSnapshot>;

// The name of the role at the moment of the change: it is read inside the
// transaction, so the trail keeps the name the role had then.
export async function roleNameOf(em: EntityManager, roleId: number | null): Promise<string | null> {
  if (roleId === null) return null;
  const [row] = await em.query(`SELECT name FROM roles WHERE id = $1`, [roleId]);
  return row?.name ?? null;
}

// Only the fields the snapshot carries count as a change: the audit trail
// says what the edit touched, so a request that repeats the same values
// leaves the user exactly as it was for the trail.
export function snapshotsDiffer(a: UserSnapshot, b: UserSnapshot): boolean {
  return a.id !== b.id
    || a.username !== b.username
    || a.fullName !== b.fullName
    || a.email !== b.email
    || a.roleId !== b.roleId
    || a.roleName !== b.roleName
    || a.institutionId !== b.institutionId
    || a.isActive !== b.isActive
    || a.title !== b.title
    || a.signatureLabel !== b.signatureLabel;
}

// The user's row, locked and read in its latest version: the lock
// serializes concurrent edits, so each one reads the "before" the previous
// one left. With an institution the row has to belong to it and be live —
// a deleted user is gone for the admin endpoints. Without it the row is
// found as it is, the way the self-service endpoints have always found it.
export async function lockLiveUser(em: EntityManager, id: number, institutionId?: number): Promise<User> {
  const where: FindOptionsWhere<User> = { id };
  if (institutionId !== undefined) {
    where.institutionId = institutionId;
    where.deletedAt = IsNull();
  }
  const user = await em.findOne(User, { where, lock: { mode: 'pessimistic_write' } });
  if (!user) throw Object.assign(new Error('Usuario no encontrado'), { status: 404 });
  return user;
}

export async function findAll(institutionId: number, academicYearId?: number) {
  const users = await repo().find({ where: { institutionId, deletedAt: IsNull() }, order: { username: 'ASC' } });
  const userIds = users.map(u => u.id);
  const roleIds = [...new Set(users.map(u => u.roleId).filter((id): id is number => id != null))];
  const [assignments, moduleAssignments, roles] = await Promise.all([
    userIds.length && academicYearId
      ? AppDataSource.getRepository(UserCourse).find({ where: { userId: In(userIds), academicYearId } })
      : [],
    userIds.length ? AppDataSource.getRepository(UserModule).find({ where: { userId: In(userIds) } }) : [],
    roleIds.length ? AppDataSource.getRepository(Role).find({ where: { id: In(roleIds) } }) : [],
  ]);
  const roleNameById = new Map(roles.map(r => [r.id, r.name]));
  const courseIdsByUser = new Map<number, number[]>();
  for (const a of assignments) {
    if (!courseIdsByUser.has(a.userId)) courseIdsByUser.set(a.userId, []);
    courseIdsByUser.get(a.userId)!.push(a.courseId);
  }
  const moduleKeysByUser = new Map<number, string[]>();
  for (const m of moduleAssignments) {
    if (!moduleKeysByUser.has(m.userId)) moduleKeysByUser.set(m.userId, []);
    moduleKeysByUser.get(m.userId)!.push(m.moduleKey);
  }
  return users.map(u => {
    const { passwordHash, ...rest } = u;
    return {
      ...rest,
      roleName: u.roleId ? roleNameById.get(u.roleId) ?? null : null,
      courseIds: courseIdsByUser.get(u.id) ?? [],
      moduleKeys: moduleKeysByUser.get(u.id) ?? [],
    };
  });
}

export async function findById(institutionId: number, id: number) {
  const u = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!u) throw Object.assign(new Error('Usuario no encontrado'), { status: 404 });
  return u;
}

// targetInstitutionId is null only for a brand-new superadmin account (not
// bound to any institution) — enforced below, never trusted blindly.
export async function create(isActorSuperAdmin: boolean, targetInstitutionId: number | null, data: {
  username: string; password: string; fullName?: string;
  email?: string; roleId?: number; title?: string; signatureLabel?: string;
}, actorUserId: number | null = null) {
  await assertRoleAssignable(data.roleId, isActorSuperAdmin);

  if (targetInstitutionId === null) {
    const role = data.roleId ? await AppDataSource.getRepository(Role).findOne({ where: { id: data.roleId } }) : null;
    if (role?.name !== 'superadmin') {
      throw Object.assign(new Error('institutionId es requerido para este rol'), { status: 400 });
    }
  } else {
    const institution = await AppDataSource.getRepository(Institution).findOne({ where: { id: targetInstitutionId } });
    if (!institution) throw Object.assign(new Error('Institution not found'), { status: 404 });
  }

  // The hash is CPU work: it is computed before the transaction so it does
  // not hold it open.
  const passwordHash = await bcrypt.hash(data.password, 10);

  // The user and the audit event that describes it are written on the same
  // transaction: the event exists if and only if the user was created, and
  // a failing event insert rolls the user back. A superadmin account has
  // no institution to file the event under, so it records none.
  const saved = await AppDataSource.transaction(async (em) => {
    const u = em.create(User, {
      username: data.username,
      passwordHash,
      fullName: data.fullName ?? null,
      email: data.email ?? null,
      roleId: data.roleId ?? null,
      institutionId: targetInstitutionId,
      title: data.title ?? null,
      signatureLabel: data.signatureLabel ?? null,
      isActive: true,
    });
    const savedUser = await em.save(u);
    if (targetInstitutionId !== null) {
      await recordEvents(em, [{
        institutionId: targetInstitutionId,
        eventType: 'UserCreated',
        entityType: 'user',
        entityId: savedUser.id,
        actorUserId,
        payload: { before: null, after: userSnapshot(savedUser, await roleNameOf(em, savedUser.roleId)) },
      }]);
    }
    return savedUser;
  });
  const { passwordHash: _, ...rest } = saved;
  return rest;
}

export async function update(institutionId: number, isActorSuperAdmin: boolean, id: number, data: Partial<{
  password: string; fullName: string; email: string; roleId: number; isActive: boolean;
  title: string; signatureLabel: string;
}>, actorUserId: number | null = null) {
  await assertRoleAssignable(data.roleId, isActorSuperAdmin);

  // The hash is CPU work: it is computed before the transaction so it does
  // not hold the row lock open.
  const passwordHash = data.password ? await bcrypt.hash(data.password, 10) : null;

  // The row is read and written through the transaction's manager, so the
  // edit and its audit event share one fate: a failing event insert rolls
  // the edit back. The row lock serializes concurrent edits: each one
  // reads the "before" the previous one left.
  const saved = await AppDataSource.transaction(async (em) => {
    const current = await lockLiveUser(em, id, institutionId);
    const before = userSnapshot(current, await roleNameOf(em, current.roleId));

    if (passwordHash) current.passwordHash = passwordHash;
    if (data.fullName !== undefined)        current.fullName       = data.fullName;
    if (data.email !== undefined)           current.email          = data.email;
    if (data.roleId !== undefined)          current.roleId         = data.roleId;
    if (data.isActive !== undefined)        current.isActive       = data.isActive;
    if (data.title !== undefined)           current.title          = data.title;
    if (data.signatureLabel !== undefined)  current.signatureLabel = data.signatureLabel;

    const after = userSnapshot(current, await roleNameOf(em, current.roleId));

    // The event is written before the row is saved: the actor's name is
    // read in the same statement, so an actor that renames themself is
    // recorded with the name they had when they made the request.
    if (snapshotsDiffer(before, after) || passwordHash) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'UserUpdated',
        entityType: 'user',
        entityId: id,
        actorUserId,
        payload: { before, after, passwordChanged: passwordHash !== null },
      }]);
    }

    await em.save(current);
    return current;
  });
  const { passwordHash: _, ...rest } = saved;
  return rest;
}

export async function remove(institutionId: number, id: number, actorUserId: number | null = null) {
  // The row is read and written through the transaction's manager, so the
  // delete and its audit event share one fate: a failing event insert rolls
  // the delete back.
  await AppDataSource.transaction(async (em) => {
    const current = await lockLiveUser(em, id, institutionId);
    const before = userSnapshot(current, await roleNameOf(em, current.roleId));
    current.deletedAt = new Date();
    current.isActive = false;
    await em.save(current);
    await recordEvents(em, [{
      institutionId,
      eventType: 'UserDeleted',
      entityType: 'user',
      entityId: id,
      actorUserId,
      payload: { before, after: null },
    }]);
  });
}

// Returns users with signature data for use in Excel export.
export async function getSigners(institutionId: number): Promise<{ name: string; title: string; label: string }[]> {
  const users = await repo().find({
    where: { institutionId, isActive: true, deletedAt: IsNull() },
  });
  return users
    .filter(u => u.signatureLabel)
    .map(u => ({
      name: u.fullName ?? u.username,
      title: u.title ?? '',
      label: u.signatureLabel!,
    }));
}

// The course ids a user has for one academic year, sorted and without
// duplicates: the shape the audit trail carries on both sides.
async function courseIdsOf(em: EntityManager, userId: number, academicYearId: number): Promise<number[]> {
  const rows = await em.query(
    `SELECT course_id FROM user_courses WHERE user_id = $1 AND academic_year_id = $2 ORDER BY course_id`,
    [userId, academicYearId],
  );
  return rows.map((r: { course_id: number }) => Number(r.course_id));
}

// The module keys a user has, sorted and without duplicates: the shape the
// audit trail carries on both sides. The order is the one of JavaScript, not
// the one of the collation of the database: the "wanted" side is sorted the
// same way, so both sides of the comparison (and of the payload) speak the
// same language even when a key carries punctuation.
async function moduleKeysOf(em: EntityManager, userId: number): Promise<string[]> {
  const rows = await em.query(
    `SELECT module_key FROM user_modules WHERE user_id = $1 ORDER BY module_key`,
    [userId],
  );
  return rows.map((r: { module_key: string }) => String(r.module_key)).sort();
}

function sameIds(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function sameKeys(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((key, i) => key === b[i]);
}

// Replaces a user's course assignments for one academic year. Empty array =
// unrestricted for that year (sees every course in the institution).
// Assignments of other years are untouched — cada año lectivo arranca vacío
// y se asigna por separado, no se copia del año anterior.
export async function setCourses(institutionId: number, userId: number, academicYearId: number, courseIds: number[], actorUserId: number | null = null) {
  await findById(institutionId, userId);

  const year = await AppDataSource.getRepository(AcademicYear).findOne({ where: { id: academicYearId, institutionId } });
  if (!year) throw Object.assign(new Error('Academic year not found'), { status: 404 });

  // The request may repeat a course: the set is what the endpoint stores, so
  // the repeated id is collapsed before the courses are looked up (a course
  // that is repeated is not a course that is missing).
  const uniqueCourseIds = [...new Set(courseIds)];
  if (uniqueCourseIds.length) {
    const validCourses = await AppDataSource.getRepository(Course).find({ where: { id: In(uniqueCourseIds), institutionId } });
    if (validCourses.length !== uniqueCourseIds.length) {
      throw Object.assign(new Error('One or more courses not found'), { status: 404 });
    }
  }

  await AppDataSource.transaction(async (em) => {
    // The user is locked first: two replacements of the same user wait for
    // each other, and each one reads the "before" the previous one left.
    await lockLiveUser(em, userId, institutionId);
    // The owners are read again under a shared lock: an academic year or a
    // course deleted meanwhile is a 404, and a delete of one of them started
    // now waits for these assignments to be written.
    await lockOwner(em, 'academicYear', academicYearId, institutionId, 'SHARE');
    const wanted = [...uniqueCourseIds].sort((a, b) => a - b);
    if (wanted.length) {
      const locked: Array<{ id: number }> = await em.query(
        `SELECT id FROM courses WHERE id = ANY($1) AND institution_id = $2 AND deleted_at IS NULL ORDER BY id FOR SHARE`,
        [wanted, institutionId],
      );
      if (locked.length !== wanted.length) {
        throw Object.assign(new Error('One or more courses not found'), { status: 404 });
      }
    }
    const before = await courseIdsOf(em, userId, academicYearId);
    await em.delete(UserCourse, { userId, academicYearId });
    for (const courseId of wanted) {
      await em.save(em.create(UserCourse, { userId, courseId, academicYearId }));
    }
    // The event is recorded only when the assigned set really changes: the
    // order and the duplicates of the request do not count as a change.
    if (!sameIds(before, wanted)) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'UserCoursesChanged',
        entityType: 'user',
        entityId: userId,
        actorUserId,
        payload: {
          before: { academicYearId, courseIds: before },
          after: { academicYearId, courseIds: wanted },
        },
      }]);
    }
  });
}

// Replaces all of a user's module assignments. Empty array = unrestricted
// (can navigate to every module). This only gates UI navigation — it is
// not a data-authorization mechanism (role_permissions/institution/course
// scope still control what rows can be read or written).
export async function setModules(institutionId: number, userId: number, moduleKeys: string[], actorUserId: number | null = null) {
  await findById(institutionId, userId);

  const invalid = moduleKeys.filter(k => !MODULE_KEYS.includes(k));
  if (invalid.length) {
    throw Object.assign(new Error(`Módulo(s) inválido(s): ${invalid.join(', ')}`), { status: 400 });
  }

  const wanted = [...new Set(moduleKeys)].sort();

  await AppDataSource.transaction(async (em) => {
    // The user is locked first: two replacements of the same user wait for
    // each other, and each one reads the "before" the previous one left.
    await lockLiveUser(em, userId, institutionId);
    const before = await moduleKeysOf(em, userId);
    await em.delete(UserModule, { userId });
    for (const moduleKey of wanted) {
      await em.save(em.create(UserModule, { userId, moduleKey }));
    }
    // The event is recorded only when the assigned set really changes.
    if (!sameKeys(before, wanted)) {
      await recordEvents(em, [{
        institutionId,
        eventType: 'UserModulesChanged',
        entityType: 'user',
        entityId: userId,
        actorUserId,
        payload: {
          before: { moduleKeys: before },
          after: { moduleKeys: wanted },
        },
      }]);
    }
  });
}
