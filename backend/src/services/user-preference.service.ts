import { AppDataSource } from '../data-source';
import type { PreferencesUpdateBody } from '../schemas/user-preference.schema';

export interface UserPreferences {
  absenceRegisterMode: 'search' | 'roster';
  absenceRegisterCourseId: number | null;
}

export interface PreferenceContext {
  // undefined for a superadmin that did not choose an institution.
  institutionId: number | undefined;
  // null = every course of the institution; an array = the caller's scope.
  courseIds: number[] | null;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  absenceRegisterMode: 'search',
  absenceRegisterCourseId: null,
};

const COURSE_NOT_FOUND = 'Curso no encontrado';
const INSTITUTION_REQUIRED = 'Selecciona una institución';

// The rules of course.service.findById, as a boolean: the GET needs to know
// whether the stored course is still usable without refusing the whole read.
async function isUsableCourse(ctx: PreferenceContext, courseId: number): Promise<boolean> {
  if (ctx.institutionId === undefined) return false;
  if (ctx.courseIds !== null && !ctx.courseIds.includes(courseId)) return false;
  const rows = await AppDataSource.query(
    `SELECT 1 FROM courses WHERE id = $1 AND institution_id = $2 AND deleted_at IS NULL`,
    [courseId, ctx.institutionId],
  );
  return rows.length > 0;
}

export async function getPreferences(userId: number, ctx: PreferenceContext): Promise<UserPreferences> {
  const [row] = await AppDataSource.query(
    `SELECT absence_register_mode, absence_register_course_id FROM user_preferences WHERE user_id = $1`,
    [userId],
  );
  // A user that never saved a preference reads the defaults; the read writes nothing.
  if (!row) return { ...DEFAULT_PREFERENCES };

  const storedCourse = row.absence_register_course_id === null ? null : Number(row.absence_register_course_id);
  return {
    absenceRegisterMode: row.absence_register_mode === 'roster' ? 'roster' : 'search',
    // The stored course is returned only while it is still valid for the
    // caller; the row is never rewritten by a read.
    absenceRegisterCourseId:
      storedCourse !== null && (await isUsableCourse(ctx, storedCourse)) ? storedCourse : null,
  };
}

export async function updatePreferences(
  userId: number,
  ctx: PreferenceContext,
  data: PreferencesUpdateBody,
): Promise<UserPreferences> {
  const courseId = data.absenceRegisterCourseId;

  // Both checks run before any write, so a refused request stores nothing.
  if (typeof courseId === 'number') {
    if (ctx.institutionId === undefined) {
      throw Object.assign(new Error(INSTITUTION_REQUIRED), { status: 400 });
    }
    if (!(await isUsableCourse(ctx, courseId))) {
      throw Object.assign(new Error(COURSE_NOT_FOUND), { status: 404 });
    }
  }

  // Only the keys that were sent are written. The column names come from this
  // fixed map, never from the request.
  const columns: string[] = [];
  const values: unknown[] = [];
  if (data.absenceRegisterMode !== undefined) {
    columns.push('absence_register_mode');
    values.push(data.absenceRegisterMode);
  }
  if (courseId !== undefined) {
    columns.push('absence_register_course_id');
    values.push(courseId);
  }

  const params: unknown[] = [userId, ...values];
  const placeholders = columns.map((_, index) => `$${index + 2}`);
  const updates = columns.map((column) => `${column} = EXCLUDED.${column}`);
  await AppDataSource.query(
    `INSERT INTO user_preferences (user_id${columns.length ? `, ${columns.join(', ')}` : ''})
     VALUES ($1${placeholders.length ? `, ${placeholders.join(', ')}` : ''})
     ON CONFLICT (user_id) DO UPDATE SET ${updates.length ? `${updates.join(', ')}, ` : ''}updated_at = NOW()`,
    params,
  );

  return getPreferences(userId, ctx);
}
