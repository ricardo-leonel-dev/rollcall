import { z } from 'zod';
import {
  BODY_NOT_OBJECT,
  END_DATE_INVALID,
  START_DATE_INVALID,
  calendarDate,
  requiredQueryDate,
} from './common.schema';

const REASON_REQUIRED = 'El motivo es obligatorio';
const REASON_TOO_LONG = 'El motivo no puede superar 150 caracteres';
const RANGE_INVALID = 'La fecha de inicio debe ser anterior o igual a la fecha de fin';
const QUERY_ORDER_INVALID = 'date_from debe ser anterior o igual a date_to';
const QUERY_SPAN_INVALID = 'El rango de consulta no puede superar 366 días';

const reason = z
  .string({ error: REASON_REQUIRED })
  .trim()
  .min(1, { error: REASON_REQUIRED })
  .max(150, { error: REASON_TOO_LONG });

// Calendar days between the two ends, counted in UTC so the server's time
// zone never shifts a day.
function daysBetween(dateFrom: string, dateTo: string): number {
  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

export const nonSchoolDayListQuery = z
  .object({
    date_from: requiredQueryDate('date_from', 'date_from es obligatorio'),
    date_to: requiredQueryDate('date_to', 'date_to es obligatorio'),
  })
  .superRefine((data, ctx) => {
    if (data.date_from > data.date_to) {
      ctx.addIssue({ code: 'custom', message: QUERY_ORDER_INVALID, path: ['date_from'] });
      return;
    }
    if (daysBetween(data.date_from, data.date_to) + 1 > 366) {
      ctx.addIssue({ code: 'custom', message: QUERY_SPAN_INVALID, path: ['date_to'] });
    }
  });

export const nonSchoolDayCreate = z
  .object(
    {
      dateFrom: calendarDate(START_DATE_INVALID),
      dateTo: calendarDate(END_DATE_INVALID).optional(),
      reason,
    },
    { error: BODY_NOT_OBJECT },
  )
  .transform((data) => ({ ...data, dateTo: data.dateTo ?? data.dateFrom }))
  .superRefine((data, ctx) => {
    if (data.dateFrom > data.dateTo) {
      ctx.addIssue({ code: 'custom', message: RANGE_INVALID, path: ['dateTo'] });
    }
  });

export type NonSchoolDayListQuery = z.infer<typeof nonSchoolDayListQuery>;
export type NonSchoolDayCreate = z.infer<typeof nonSchoolDayCreate>;
