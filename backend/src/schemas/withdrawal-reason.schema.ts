import { z } from 'zod';
import { BODY_NOT_OBJECT, reasonName, optionalDescription } from './common.schema';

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

export type WithdrawalReasonCreate = z.infer<typeof withdrawalReasonCreate>;
export type WithdrawalReasonUpdate = z.infer<typeof withdrawalReasonUpdate>;
