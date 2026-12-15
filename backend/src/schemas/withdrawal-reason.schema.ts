import { z } from 'zod';
import { BODY_NOT_OBJECT, reasonName, optionalDescription, emptyAsMissing } from './common.schema';

const INCLUDE_INACTIVE_INVALID = "include_inactive debe ser 'true', 'false', '1' o '0'";

export const withdrawalReasonCreate = z.object(
  {
    name: reasonName(),
    description: optionalDescription(),
  },
  { error: BODY_NOT_OBJECT },
);

export const withdrawalReasonUpdate = z.object(
  {
    name: reasonName().optional(),
    description: z
      .string({ error: 'La descripción debe ser texto' })
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v?.trim() ? v.trim() : null)),
  },
  { error: BODY_NOT_OBJECT },
);

export const withdrawalReasonListQuery = z.object({
  include_inactive: z
    .preprocess(
      (value) => {
        const first = emptyAsMissing(value);
        return typeof first === 'string' ? first.toLowerCase() : first;
      },
      z.enum(['1', 'true', '0', 'false'], { error: INCLUDE_INACTIVE_INVALID }).optional(),
    )
    .transform((value) => value === '1' || value === 'true'),
});

export type WithdrawalReasonListQuery = z.infer<typeof withdrawalReasonListQuery>;

export type WithdrawalReasonCreate = z.infer<typeof withdrawalReasonCreate>;
export type WithdrawalReasonUpdate = z.infer<typeof withdrawalReasonUpdate>;
