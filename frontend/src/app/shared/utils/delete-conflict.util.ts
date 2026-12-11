// The backend refuses to delete a record that still holds records: an
// enrollment with absences, justifications, citations or a withdrawal, and
// every owner of such an enrollment (student, course, academic year). It
// answers 409 with the reason in `{ "error": "..." }`, and that message is
// the one the user needs, so it is shown as it comes. Every other failure
// falls back to a generic message.
//
// The same helper carries the flow of a delete: the delete itself and the
// reload of the list that follows it are two different things. The record is
// already gone when the reload starts, so a failure there says nothing about
// the delete and never wears the message of a failed delete.

export const DELETE_CONFLICT_STATUS = 409;

export const GENERIC_DELETE_ERROR = 'Error al eliminar';

export type DeleteTarget = 'enrollment' | 'student' | 'course' | 'academicYear';

export const DELETE_TARGET_PATHS: Record<DeleteTarget, string> = {
  enrollment: '/api/enrollments',
  student: '/api/students',
  course: '/api/courses',
  academicYear: '/api/academic-years',
};

export interface DeleteFailure {
  /** The backend refused the delete because the record holds records. */
  isConflict: boolean;
  /** The message to show to the user. */
  message: string;
}

export function deleteTargetUrl(target: DeleteTarget, id: number): string {
  return `${DELETE_TARGET_PATHS[target]}/${id}`;
}

export function isDeleteConflict(error: unknown): boolean {
  return httpStatusOf(error) === DELETE_CONFLICT_STATUS;
}

export function deleteFailureMessage(
  error: unknown,
  fallback: string = GENERIC_DELETE_ERROR,
): string {
  if (!isDeleteConflict(error)) return fallback;
  return backendMessageOf(error) ?? fallback;
}

export function deleteFailure(
  error: unknown,
  fallback: string = GENERIC_DELETE_ERROR,
): DeleteFailure {
  return {
    isConflict: isDeleteConflict(error),
    message: deleteFailureMessage(error, fallback),
  };
}

// The delete of an academic year and the delete of a course are reserved to
// the superadmin: the backend answers 403 to anybody else, and 409 when the
// record still holds records (matrículas, trimestres, asignaciones). Both
// answers carry the reason in `{ "error": "..." }`, so the reason is shown as
// it comes. Any other failure (5xx, no answer at all) falls back to the
// generic message.
export const SUPERADMIN_DELETE_REFUSAL_STATUSES: readonly number[] = [403, 409];

/**
 * Message for a failed delete of an academic year or a course: the backend's
 * `error` on 403 or 409, otherwise `fallback`.
 */
export function superadminDeleteFailureMessage(
  error: unknown,
  fallback: string = GENERIC_DELETE_ERROR,
): string {
  const status = httpStatusOf(error);
  if (status === null || !SUPERADMIN_DELETE_REFUSAL_STATUSES.includes(status)) return fallback;
  return backendMessageOf(error) ?? fallback;
}

// The message of a reload that failed after the record was really deleted:
// it names what happened, so nobody reads it as a failed delete.
export const RELOAD_AFTER_DELETE_ERROR = 'El borrado se hizo, pero no se pudo recargar la lista';

export interface DeleteNotifier {
  success(message: string): void;
  error(message: string): void;
}

export interface DeleteWithReloadOptions {
  /** The request that removes the record. */
  remove: () => Promise<unknown>;
  /** The reload of the list that shows the record, once it is gone. */
  reload: () => Promise<unknown>;
  /** Where the success and the failure of the flow are reported. */
  notify: DeleteNotifier;
  /** Shown when the record was really removed. */
  successMessage?: string;
  /** Handles the failure of the delete itself (a refusal may offer a way out). */
  onDeleteFailure: (error: unknown) => void;
}

/**
 * Removes the record and reloads the list that shows it.
 *
 * The delete and the reload are kept apart on purpose: the failure of the
 * delete is the failure of the delete, and the failure of the reload is
 * reported with its own message, because by then the record is already gone.
 */
export async function deleteThenReload(options: DeleteWithReloadOptions): Promise<void> {
  try {
    await options.remove();
  } catch (error) {
    options.onDeleteFailure(error);
    return;
  }
  if (options.successMessage) options.notify.success(options.successMessage);
  try {
    await options.reload();
  } catch {
    options.notify.error(RELOAD_AFTER_DELETE_ERROR);
  }
}

function httpStatusOf(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === 'number' ? status : null;
}

function backendMessageOf(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const body = (error as { error?: unknown }).error;
  if (typeof body === 'string') return body.trim() || null;
  if (!body || typeof body !== 'object') return null;
  const message = (body as { error?: unknown }).error;
  if (typeof message !== 'string') return null;
  return message.trim() || null;
}

// The confirmation of a delete states the rule the backend applies: a record
// that still holds records is not deleted.
export const STUDENT_DELETE_CONFIRM_MESSAGE =
  '¿Eliminar este estudiante? Solo se elimina si sus matrículas no tienen faltas, atrasos, justificaciones, citaciones o un retiro registrado. Si tienen registros, usa Retirar. Esta acción no se puede deshacer.';

export const COURSE_DELETE_CONFIRM_MESSAGE =
  '¿Eliminar este curso? Solo se elimina si no tiene matrículas, años lectivos asignados ni usuarios asignados. Si tiene alguno, no se podrá eliminar. Esta acción no se puede deshacer.';

export const ACADEMIC_YEAR_DELETE_CONFIRM_MESSAGE =
  '¿Eliminar este año lectivo? Solo se elimina si no tiene matrículas, trimestres con fechas o descripción, cursos asignados ni usuarios asignados. Si tiene alguno, no se podrá eliminar. Esta acción no se puede deshacer.';
