import { AppDataSource } from '../data-source';
import { Course } from '../entities/Course';
import { In, IsNull } from 'typeorm';
import { lockOwner } from './enrollment.service';
import { assertOwnerHasNoRelatedData } from './owner-related-data';
import type { CourseCreate, CourseUpdate } from '../schemas/course.schema';

const repo = () => AppDataSource.getRepository(Course);

export async function findAll(institutionId: number, courseIds: number[] | null) {
  const where: any = { institutionId, deletedAt: IsNull() };
  if (courseIds !== null) where.id = In(courseIds);
  return repo().find({ where, order: { name: 'ASC' } });
}

export async function findById(institutionId: number, courseIds: number[] | null, id: number) {
  if (courseIds !== null && !courseIds.includes(id)) {
    throw Object.assign(new Error('Curso no encontrado'), { status: 404 });
  }
  const c = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!c) throw Object.assign(new Error('Curso no encontrado'), { status: 404 });
  return c;
}

export async function create(institutionId: number, data: CourseCreate) {
  const shift = (data.shift ?? 'MATUTINA').toUpperCase();
  const c = repo().create({
    institutionId,
    name: data.name.toUpperCase(),
    fullName: data.fullName?.toUpperCase() ?? null,
    section: data.section?.toUpperCase() ?? null,
    shift,
  });
  return repo().save(c);
}

export async function update(institutionId: number, courseIds: number[] | null, id: number, data: CourseUpdate) {
  const c = await findById(institutionId, courseIds, id);
  if (data.name) data.name = data.name.toUpperCase();
  if (data.fullName) data.fullName = data.fullName.toUpperCase();
  if (data.section) data.section = data.section.toUpperCase();
  if (data.shift) data.shift = data.shift.toUpperCase();
  Object.assign(c, data);
  return repo().save(c);
}

// The course is locked first, so a writer of related data (an enrollment, a
// link, a course assignment) either lands before the lock — and is seen by
// the check — or waits for the delete to end. A course with related data is
// not deleted at all.
export async function remove(institutionId: number, courseIds: number[] | null, id: number) {
  await findById(institutionId, courseIds, id);
  await AppDataSource.transaction(async (em) => {
    await lockOwner(em, 'course', id, institutionId, 'UPDATE');
    await assertOwnerHasNoRelatedData(em, 'course', id);
    await em.update(Course, { id }, { deletedAt: new Date(), isActive: false });
  });
}
