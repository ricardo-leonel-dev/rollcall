import { z } from 'zod';
import { optionalQueryDate, optionalQueryId } from './common.schema';

export const dashboardSummaryQuery = z.object({
  course_id: optionalQueryId('course_id'),
  academic_year_id: optionalQueryId('academic_year_id'),
  date_from: optionalQueryDate('date_from'),
  date_to: optionalQueryDate('date_to'),
});

export type DashboardSummaryQuery = z.output<typeof dashboardSummaryQuery>;
