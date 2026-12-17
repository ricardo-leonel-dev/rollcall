import { z } from 'zod';
import { idParam, optionalQueryDate } from './common.schema';

export const enrollmentIdParams = z.object({ enrollmentId: idParam() });

export const historyRangeQuery = z.object({
  date_from: optionalQueryDate('date_from'),
  date_to: optionalQueryDate('date_to'),
});

export type EnrollmentIdParams = z.infer<typeof enrollmentIdParams>;
export type HistoryRangeQuery = z.infer<typeof historyRangeQuery>;
