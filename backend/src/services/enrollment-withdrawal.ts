import { EntityManager, EntityTarget, FindOptionsWhere } from 'typeorm';

export const STATS_VISIBILITY_VALUES = ['until_withdrawal', 'until_quarter_start', 'whole_year'] as const;

export type StatsVisibility = typeof STATS_VISIBILITY_VALUES[number];

export function isStatsVisibility(value: unknown): value is StatsVisibility {
  return typeof value === 'string' && (STATS_VISIBILITY_VALUES as readonly string[]).includes(value);
}

export const ENROLLMENT_WITHDRAWN_MESSAGE = 'La matrícula está retirada';

// A withdrawn enrollment leaves the rosters entirely: its records are only
// visible inside the window its withdrawal defines.
export function notWithdrawnSql(alias: string, idColumn = 'id'): string {
  return `NOT EXISTS (SELECT 1 FROM student_withdrawals w_ WHERE w_.enrollment_id = ${alias}.${idColumn} AND w_.reverted_at IS NULL)`;
}

// True when the record dated `dateExpr` is inside the window of its
// enrollment: the enrollment is not withdrawn, or the record is dated on or
// before the last visible day of its withdrawal.
export function visibleRecordSql(enrollmentIdExpr: string, dateExpr: string): string {
  return `NOT EXISTS (
  SELECT 1 FROM student_withdrawals w_
  JOIN enrollments e_ ON e_.id = w_.enrollment_id
  WHERE w_.enrollment_id = ${enrollmentIdExpr} AND w_.reverted_at IS NULL
    AND (w_.stats_visibility = 'whole_year'
         OR COALESCE(${dateExpr} > CASE w_.stats_visibility
              WHEN 'until_quarter_start' THEN COALESCE((
                SELECT q_.start_date - 1 FROM quarters q_
                 WHERE q_.academic_year_id = e_.academic_year_id AND q_.deleted_at IS NULL
                   AND q_.start_date <= w_.withdrawal_date AND q_.end_date >= w_.withdrawal_date
                 ORDER BY q_.start_date ASC LIMIT 1), w_.withdrawal_date)
              ELSE w_.withdrawal_date END, TRUE)))`;
}

// Locking the record being changed (a citation, an absence) does not keep a
// withdrawal out: the withdrawal only inserts into student_withdrawals. Its
// foreign key to enrollments takes FOR KEY SHARE on the enrollment row, which
// conflicts only with FOR UPDATE, so that is the lock taken here. A withdrawal
// committed before it is seen by the lookup below; one started after it waits
// until the caller's transaction ends.
export async function assertEnrollmentNotWithdrawn(enrollmentId: number, em: EntityManager): Promise<void> {
  await em.query(`SELECT 1 FROM enrollments WHERE id = $1 FOR UPDATE`, [enrollmentId]);
  const rows = await em.query(
    `SELECT 1 FROM student_withdrawals WHERE enrollment_id = $1 AND reverted_at IS NULL LIMIT 1`,
    [enrollmentId],
  );
  if (rows.length) {
    throw Object.assign(new Error(ENROLLMENT_WITHDRAWN_MESSAGE), { status: 409 });
  }
}

// Locks a record of an enrollment (an absence, a citation, a justification)
// for a mutation, enrollment first: the enrollment delete and its cascades
// lock the enrollment and then its records, so taking the record first here
// would let the two wait on each other. The record is read without a lock
// only to learn its enrollment (enrollment_id never changes), then read again
// under its lock: null when it is gone by then. `checkScope` runs on the
// first read, before any lock and before the withdrawal check, so a caller
// outside the record's courses gets its 404 without learning whether the
// enrollment is withdrawn and without locking an enrollment it cannot see.
export async function lockRecordOfEnrollment<T extends { enrollmentId: number }>(
  em: EntityManager,
  entity: EntityTarget<T>,
  where: FindOptionsWhere<T>,
  checkScope?: (enrollmentId: number) => Promise<unknown>,
): Promise<T | null> {
  const found = await em.findOne(entity, { where });
  if (!found) return null;
  if (checkScope) await checkScope(found.enrollmentId);
  await assertEnrollmentNotWithdrawn(found.enrollmentId, em);
  return em.findOne(entity, { where, lock: { mode: 'pessimistic_write' } });
}

// Locks the enrollment a new record (an absence, a citation, a
// justification) is about to be written on, and rejects it when the
// enrollment is gone or withdrawn. An enrollment is deleted only while it has
// no records, under this same lock: a delete committed before the lock is
// seen here (the locked row is read in its latest version), and one started
// after it waits and then finds the new record.
export async function lockEnrollmentForNewRecord(enrollmentId: number, em: EntityManager): Promise<void> {
  const [row] = await em.query(
    `SELECT deleted_at FROM enrollments WHERE id = $1 FOR UPDATE`,
    [enrollmentId],
  );
  if (!row || row.deleted_at !== null) {
    throw Object.assign(new Error('Matrícula no encontrada'), { status: 404 });
  }
  await assertEnrollmentNotWithdrawn(enrollmentId, em);
}
