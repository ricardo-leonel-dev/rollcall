import { EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { Enrollment } from '../entities/Enrollment';

// The enrollment a caller may see: it belongs to the caller's institution
// and, when the caller is scoped to a few courses, to one of them. An
// enrollment outside the caller's reach is a 404 and never an empty answer,
// so a caller never learns that an enrollment it may not see exists.
export async function assertEnrollmentInScope(
  institutionId: number,
  courseIds: number[] | null,
  enrollmentId: number,
  em: EntityManager = AppDataSource.manager,
): Promise<Enrollment> {
  const enrollment = await em.getRepository(Enrollment).findOne({ where: { id: enrollmentId, institutionId } });
  if (!enrollment || (courseIds !== null && !courseIds.includes(enrollment.courseId))) {
    throw Object.assign(new Error('Matrícula no encontrada'), { status: 404 });
  }
  return enrollment;
}
