import { IsNull } from 'typeorm';
import { AppDataSource } from '../data-source';
import { AcademicYear } from '../entities/AcademicYear';
import { lockOwner } from './enrollment.service';
import { assertQuartersFitAcademicYearRange, lockYearQuarters, seedQuarters, softDeleteUntouchedQuarters } from './quarter.service';
import { assertOwnerHasNoRelatedData } from './owner-related-data';
import { softDeleteDaysOutsideSchoolPeriods } from './non-school-day.service';
import type { AcademicYearCreate, AcademicYearUpdate } from '../schemas/academic-year.schema';

const repo = () => AppDataSource.getRepository(AcademicYear);

export async function findAll(institutionId: number) {
  return repo().find({
    where: { institutionId, deletedAt: IsNull() },
    order: { name: 'DESC' },
  });
}

export async function findById(institutionId: number, id: number) {
  const ay = await repo().findOne({ where: { id, institutionId, deletedAt: IsNull() } });
  if (!ay) throw Object.assign(new Error('Año lectivo no encontrado'), { status: 404 });
  return ay;
}

// Solo un año lectivo puede estar activo por institución a la vez (también
// forzado por un índice único parcial en BD) — activar uno desactiva
// automáticamente cualquier otro que lo estuviera.
export async function create(institutionId: number, data: AcademicYearCreate) {
  return AppDataSource.transaction(async (em) => {
    await em.update(AcademicYear, { institutionId, isActive: true }, { isActive: false });
    const ay = em.create(AcademicYear, {
      institutionId,
      name: data.name,
      startDate: data.startDate ?? null,
      endDate: data.endDate ?? null,
      isActive: true,
    });
    const saved = await em.save(ay);
    await seedQuarters(em, saved.id);
    return saved;
  });
}

export async function update(institutionId: number, id: number, data: AcademicYearUpdate) {
  const ay = await findById(institutionId, id);
  const changesDates =
    (data.startDate !== undefined && data.startDate !== ay.startDate) ||
    (data.endDate !== undefined && data.endDate !== ay.endDate);

  if (data.isActive === true && !ay.isActive) {
    return AppDataSource.transaction(async (em) => {
      if (changesDates) await assertQuartersFitAcademicYearRange(em, id, data.startDate ?? ay.startDate, data.endDate ?? ay.endDate);
      await em.update(AcademicYear, { institutionId, isActive: true }, { isActive: false });
      Object.assign(ay, data);
      return em.save(ay);
    });
  }
  if (changesDates) {
    return AppDataSource.transaction(async (em) => {
      await assertQuartersFitAcademicYearRange(em, id, data.startDate ?? ay.startDate, data.endDate ?? ay.endDate);
      Object.assign(ay, data);
      return em.save(ay);
    });
  }
  Object.assign(ay, data);
  return repo().save(ay);
}

// The year is locked first and its live quarters next, so a writer of
// related data (an enrollment, a link, a course assignment) or of a quarter
// either lands before those locks — and is seen by the check — or waits for
// the delete to end. A year with related data is not deleted at all; a year
// without it takes its untouched quarters with it.
export async function remove(institutionId: number, id: number, userId: number) {
  await findById(institutionId, id);
  await AppDataSource.transaction(async (em) => {
    await lockOwner(em, 'academicYear', id, institutionId, 'UPDATE');
    await lockYearQuarters(em, id);
    await assertOwnerHasNoRelatedData(em, 'academicYear', id);
    await softDeleteUntouchedQuarters(em, id);
    await em.update(AcademicYear, { id }, { deletedAt: new Date(), isActive: false });
    await softDeleteDaysOutsideSchoolPeriods(em, institutionId, userId);
  });
}
