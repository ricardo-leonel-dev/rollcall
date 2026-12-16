import { z } from 'zod';
import {
  emptyAsMissing,
  firstValue,
  idListParam,
  optionalQueryDate,
  optionalQueryId,
  requiredQueryId,
} from './common.schema';

const REQUIRED = 'course_ids y academic_year_id son requeridos';
const COURSE_IDS_INVALID = 'course_ids debe ser una lista de enteros separados por coma';
const MODE_INVALID = 'mode debe ser quarter, full_year o custom';
const ENROLLMENT_IDS_INVALID = 'enrollment_ids debe ser una lista de enteros positivos';

// A list that is required: a missing or empty parameter gives `missingMessage`,
// a malformed one gives `message`.
const requiredIdList = (message: string, missingMessage: string) =>
  z.preprocess(
    emptyAsMissing,
    z
      .string({ error: (iss) => (iss.input === undefined ? missingMessage : message) })
      .pipe(idListParam(message)),
  );

const exportFields = z.object({
  course_ids: requiredIdList(COURSE_IDS_INVALID, REQUIRED),
  academic_year_id: requiredQueryId('academic_year_id', REQUIRED),
  mode: z.enum(['quarter', 'full_year', 'custom'], { error: MODE_INVALID }),
  quarter_id: optionalQueryId('quarter_id'),
  date_from: optionalQueryDate('date_from'),
  date_to: optionalQueryDate('date_to'),
  enrollment_ids: z.preprocess(firstValue, idListParam(ENROLLMENT_IDS_INVALID).optional()),
});

// The combinations of the mode are checked only once every field parsed, so a
// malformed field is reported on its own.
const exportRules = z
  .object({
    course_ids: z.array(z.number()),
    academic_year_id: z.number(),
    mode: z.enum(['quarter', 'full_year', 'custom']),
    quarter_id: z.number().optional(),
    date_from: z.string().optional(),
    date_to: z.string().optional(),
    enrollment_ids: z.array(z.number()).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === 'quarter') {
      if (value.quarter_id === undefined) {
        ctx.addIssue({ code: 'custom', path: ['quarter_id'], message: 'quarter_id es requerido con mode=quarter' });
        return;
      }
      if (value.date_from !== undefined || value.date_to !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [value.date_from !== undefined ? 'date_from' : 'date_to'],
          message: 'date_from y date_to no se pueden usar con mode=quarter',
        });
      }
      return;
    }

    if (value.mode === 'full_year') {
      if (value.quarter_id !== undefined || value.date_from !== undefined || value.date_to !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['quarter_id'],
          message: 'quarter_id, date_from y date_to no se pueden usar con mode=full_year',
        });
      }
      return;
    }

    if (value.date_from === undefined || value.date_to === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: [value.date_from === undefined ? 'date_from' : 'date_to'],
        message: 'date_from y date_to son requeridos con mode=custom',
      });
      return;
    }
    if (value.quarter_id !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['quarter_id'], message: 'quarter_id no se puede usar con mode=custom' });
    }
  })
  .transform((value) => ({
    courseIds: value.course_ids,
    academicYearId: value.academic_year_id,
    mode: value.mode,
    dateFrom: value.mode === 'custom' ? (value.date_from as string) : null,
    dateTo: value.mode === 'custom' ? (value.date_to as string) : null,
    quarterId: value.mode === 'quarter' ? (value.quarter_id as number) : null,
    enrollmentIds: value.enrollment_ids ?? null,
  }));

export const exportQuery = exportFields.pipe(exportRules);

export type ExportRequest = z.output<typeof exportQuery>;
export type ExportMode = ExportRequest['mode'];
