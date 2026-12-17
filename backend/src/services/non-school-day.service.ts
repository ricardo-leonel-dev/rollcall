import { EntityManager } from 'typeorm';
import { AppDataSource } from '../data-source';
import { businessDaysInRange } from './business-days';
import type { NonSchoolDayCreate, NonSchoolDayListQuery } from '../schemas/non-school-day.schema';

export interface NonSchoolDayRow {
  id: number;
  date: string;
  reason: string;
  createdBy: number | null;
  createdByName: string | null;
  createdAt: Date;
}

const PERIOD_INVALID = 'Las fechas deben estar dentro del período escolar de un mismo año lectivo (del inicio del primer trimestre al fin del último)';
const NO_BUSINESS_DAYS = 'El rango no contiene días hábiles';
const ALL_REGISTERED = 'Todas las fechas ya están registradas como días sin clases';
const NOT_FOUND = 'Día sin clases no encontrado';

// A year's school period runs from the first start date to the last end date
// of its live quarters, so the breaks between them are inside it; a
// soft-deleted year, or one without dated quarters, gives no period.
async function assertInsideSchoolPeriod(
  em: EntityManager,
  institutionId: number,
  dateFrom: string,
  dateTo: string,
): Promise<void> {
  const rows = await em.query(
    `SELECT 1
       FROM academic_years ay
       JOIN quarters q ON q.academic_year_id = ay.id AND q.deleted_at IS NULL
      WHERE ay.institution_id = $1 AND ay.deleted_at IS NULL
      GROUP BY ay.id
     HAVING MIN(q.start_date) <= $2::date AND MAX(q.end_date) >= $3::date
      LIMIT 1`,
    [institutionId, dateFrom, dateTo],
  );
  if (!rows.length) throw Object.assign(new Error(PERIOD_INVALID), { status: 400 });
}

export async function findAll(institutionId: number, query: NonSchoolDayListQuery): Promise<NonSchoolDayRow[]> {
  return AppDataSource.query(
    `SELECT n.id, n.date::text AS date, n.reason, n.created_by AS "createdBy",
            u.full_name AS "createdByName", n.created_at AS "createdAt"
       FROM non_school_days n
       LEFT JOIN users u ON u.id = n.created_by
      WHERE n.institution_id = $1 AND n.deleted_at IS NULL AND n.date BETWEEN $2 AND $3
      ORDER BY n.date ASC`,
    [institutionId, query.date_from, query.date_to],
  );
}

export async function create(
  institutionId: number,
  data: NonSchoolDayCreate,
  userId: number,
): Promise<{ created: number; skipped: number; skippedDates: string[] }> {
  return AppDataSource.transaction(async (em) => {
    // The live quarters of the institution are locked in id order, so a
    // delete of a quarter or of a year running at the same time either
    // finishes before the periods are read or waits for this request.
    await em.query(
      `SELECT q.id
         FROM quarters q
         JOIN academic_years ay ON ay.id = q.academic_year_id
        WHERE ay.institution_id = $1 AND ay.deleted_at IS NULL AND q.deleted_at IS NULL
        ORDER BY q.id FOR SHARE OF q`,
      [institutionId],
    );
    await assertInsideSchoolPeriod(em, institutionId, data.dateFrom, data.dateTo);

    const days = businessDaysInRange(data.dateFrom, data.dateTo);
    if (!days.length) throw Object.assign(new Error(NO_BUSINESS_DAYS), { status: 400 });

    // One statement against the partial unique index: a date another request
    // has just created is skipped instead of failing the whole range.
    const inserted: Array<{ date: string }> = await em.query(
      `INSERT INTO non_school_days (institution_id, date, reason, created_by)
       SELECT $1, d::date, $3, $4 FROM unnest($2::text[]) AS d
       ON CONFLICT (institution_id, date) WHERE deleted_at IS NULL DO NOTHING
       RETURNING date::text AS date`,
      [institutionId, days, data.reason, userId],
    );

    const createdDates = new Set(inserted.map((row) => row.date));
    const skippedDates = days.filter((date) => !createdDates.has(date));
    if (!inserted.length) throw Object.assign(new Error(ALL_REGISTERED), { status: 409 });

    return { created: inserted.length, skipped: skippedDates.length, skippedDates };
  });
}

export async function remove(institutionId: number, id: number, userId: number): Promise<void> {
  const [rows] = await AppDataSource.query(
    `UPDATE non_school_days
        SET deleted_at = NOW(), is_active = FALSE, deleted_by = $3, updated_at = NOW()
      WHERE id = $1 AND institution_id = $2 AND deleted_at IS NULL
      RETURNING id`,
    [id, institutionId, userId],
  );
  if (!rows.length) throw Object.assign(new Error(NOT_FOUND), { status: 404 });
}

// Soft-deletes the live days of the institution that no longer sit inside the
// school period of any of its years. It runs on the caller's manager, so it
// sees the quarter or the year the delete has just taken away.
export async function softDeleteDaysOutsideSchoolPeriods(
  em: EntityManager,
  institutionId: number,
  userId: number,
): Promise<number> {
  const [, affected] = await em.query(
    `UPDATE non_school_days n
        SET deleted_at = NOW(), is_active = FALSE, deleted_by = $2, updated_at = NOW()
      WHERE n.institution_id = $1 AND n.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1
            FROM academic_years ay
            JOIN quarters q ON q.academic_year_id = ay.id AND q.deleted_at IS NULL
           WHERE ay.institution_id = $1 AND ay.deleted_at IS NULL
           GROUP BY ay.id
          HAVING n.date BETWEEN MIN(q.start_date) AND MAX(q.end_date))`,
    [institutionId, userId],
  );
  return Number(affected ?? 0);
}
