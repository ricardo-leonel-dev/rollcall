import { IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { CourseAcademicYear } from '../entities/CourseAcademicYear';
import { lockOwner } from './enrollment.service';
import type { CourseAcademicYearCreate, CourseAcademicYearUpdate } from '../schemas/course-academic-year.schema';

const repo = () => AppDataSource.getRepository(CourseAcademicYear);

export async function findAll(institutionId: number, courseIds: number[] | null, courseId?: number, academicYearId?: number) {
  const qb = repo().createQueryBuilder('ca')
    .where('ca.deleted_at IS NULL')
    .andWhere('ca.institution_id = :institutionId', { institutionId });
  if (courseIds !== null) qb.andWhere('ca.course_id IN (:...courseIds)', { courseIds });
  if (courseId)       qb.andWhere('ca.course_id = :courseId', { courseId });
  if (academicYearId) qb.andWhere('ca.academic_year_id = :academicYearId', { academicYearId });
  return qb.getMany();
}

export async function findById(institutionId: number, courseIds: number[] | null, id: number) {
  const ca = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!ca || (courseIds !== null && !courseIds.includes(ca.courseId))) {
    throw Object.assign(new Error('Asignación no encontrada'), { status: 404 });
  }
  return ca;
}

export async function create(institutionId: number, courseIds: number[] | null, data: CourseAcademicYearCreate) {
  if (courseIds !== null && !courseIds.includes(data.courseId)) {
    throw Object.assign(new Error('Curso no encontrado'), { status: 404 });
  }
  return AppDataSource.transaction(async (em) => {
    // The owners are locked (academic year first, then course) and read again
    // under the lock: one of them deleted meanwhile is a 404, and a delete of
    // one of them started now waits for this link to be written.
    await lockOwner(em, 'academicYear', data.academicYearId, institutionId, 'SHARE');
    await lockOwner(em, 'course', data.courseId, institutionId, 'SHARE');

    const ca = em.create(CourseAcademicYear, {
      institutionId,
      courseId: data.courseId,
      academicYearId: data.academicYearId,
      teacher: data.teacher ?? null,
    });
    return em.save(ca);
  });
}

export async function update(institutionId: number, courseIds: number[] | null, id: number, data: CourseAcademicYearUpdate) {
  const ca = await findById(institutionId, courseIds, id);
  Object.assign(ca, data);
  return repo().save(ca);
}
