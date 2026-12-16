import { z } from 'zod';
import { emptyAsMissing, idListParam, requiredQueryDate, requiredQueryId } from './common.schema';

const REQUIRED = 'Se requieren course_ids, academic_year_id, date_from y date_to';

export const studentSummaryQuery = z.object({
  course_ids: z.preprocess(
    emptyAsMissing,
    z
      .string({ error: (iss) => (iss.input === undefined ? REQUIRED : 'course_ids inválidos') })
      .pipe(idListParam('course_ids inválidos')),
  ),
  academic_year_id: requiredQueryId('academic_year_id', REQUIRED, 'academic_year_id inválido'),
  date_from: requiredQueryDate('date_from', REQUIRED),
  date_to: requiredQueryDate('date_to', REQUIRED),
});

export type StudentSummaryQuery = z.output<typeof studentSummaryQuery>;
