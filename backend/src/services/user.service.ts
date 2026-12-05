import bcrypt from 'bcrypt';
import { In, IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { User } from '../entities/User';
import { Role } from '../entities/Role';
import { Institution } from '../entities/Institution';
import { Course } from '../entities/Course';
import { UserCourse } from '../entities/UserCourse';
import { UserModule } from '../entities/UserModule';
import { AcademicYear } from '../entities/AcademicYear';
import { lockOwner } from './enrollment.service';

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
}) {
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

  const passwordHash = await bcrypt.hash(data.password, 10);
  const u = repo().create({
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
  const saved = await repo().save(u);
  const { passwordHash: _, ...rest } = saved;
  return rest;
}

export async function update(institutionId: number, isActorSuperAdmin: boolean, id: number, data: Partial<{
  password: string; fullName: string; email: string; roleId: number; isActive: boolean;
  title: string; signatureLabel: string;
}>) {
  await assertRoleAssignable(data.roleId, isActorSuperAdmin);

  const u = await findById(institutionId, id);
  if (data.password) u.passwordHash = await bcrypt.hash(data.password, 10);
  if (data.fullName !== undefined)        u.fullName       = data.fullName;
  if (data.email !== undefined)           u.email          = data.email;
  if (data.roleId !== undefined)          u.roleId         = data.roleId;
  if (data.isActive !== undefined)        u.isActive       = data.isActive;
  if (data.title !== undefined)           u.title          = data.title;
  if (data.signatureLabel !== undefined)  u.signatureLabel = data.signatureLabel;
  const saved = await repo().save(u);
  const { passwordHash: _, ...rest } = saved;
  return rest;
}

export async function remove(institutionId: number, id: number) {
  const u = await findById(institutionId, id);
  u.deletedAt = new Date();
  u.isActive = false;
  await repo().save(u);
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

// Replaces a user's course assignments for one academic year. Empty array =
// unrestricted for that year (sees every course in the institution).
// Assignments of other years are untouched — cada año lectivo arranca vacío
// y se asigna por separado, no se copia del año anterior.
export async function setCourses(institutionId: number, userId: number, academicYearId: number, courseIds: number[]) {
  await findById(institutionId, userId);

  const year = await AppDataSource.getRepository(AcademicYear).findOne({ where: { id: academicYearId, institutionId } });
  if (!year) throw Object.assign(new Error('Academic year not found'), { status: 404 });

  if (courseIds.length) {
    const validCourses = await AppDataSource.getRepository(Course).find({ where: { id: In(courseIds), institutionId } });
    if (validCourses.length !== courseIds.length) {
      throw Object.assign(new Error('One or more courses not found'), { status: 404 });
    }
  }

  await AppDataSource.transaction(async (em) => {
    // The owners are read again under a shared lock: an academic year or a
    // course deleted meanwhile is a 404, and a delete of one of them started
    // now waits for these assignments to be written.
    await lockOwner(em, 'academicYear', academicYearId, institutionId, 'SHARE');
    const wanted = [...new Set(courseIds)];
    if (wanted.length) {
      const locked: Array<{ id: number }> = await em.query(
        `SELECT id FROM courses WHERE id = ANY($1) AND institution_id = $2 AND deleted_at IS NULL ORDER BY id FOR SHARE`,
        [wanted, institutionId],
      );
      if (locked.length !== wanted.length) {
        throw Object.assign(new Error('One or more courses not found'), { status: 404 });
      }
    }
    await em.delete(UserCourse, { userId, academicYearId });
    for (const courseId of wanted) {
      await em.save(em.create(UserCourse, { userId, courseId, academicYearId }));
    }
  });
}

// Replaces all of a user's module assignments. Empty array = unrestricted
// (can navigate to every module). This only gates UI navigation — it is
// not a data-authorization mechanism (role_permissions/institution/course
// scope still control what rows can be read or written).
export async function setModules(institutionId: number, userId: number, moduleKeys: string[]) {
  await findById(institutionId, userId);

  const invalid = moduleKeys.filter(k => !MODULE_KEYS.includes(k));
  if (invalid.length) {
    throw Object.assign(new Error(`Módulo(s) inválido(s): ${invalid.join(', ')}`), { status: 400 });
  }

  await AppDataSource.transaction(async (em) => {
    await em.delete(UserModule, { userId });
    for (const moduleKey of moduleKeys) {
      await em.save(em.create(UserModule, { userId, moduleKey }));
    }
  });
}
