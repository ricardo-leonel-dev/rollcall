import { z } from 'zod';
import { BODY_NOT_OBJECT, reasonName, optionalDescription } from './common.schema';

const SEVERITY_ERROR = 'severity debe ser uno de: low, medium, high';

export const citationReasonCreate = z.object(
  {
    name: reasonName(),
    severity: z.enum(['low', 'medium', 'high'], { error: SEVERITY_ERROR }),
    description: optionalDescription(),
  },
  { error: BODY_NOT_OBJECT },
);

export const citationReasonUpdate = z.object(
  {
    name: reasonName().optional(),
    severity: z.enum(['low', 'medium', 'high'], { error: SEVERITY_ERROR }).optional(),
    description: z
      .string({ error: 'La descripción debe ser texto' })
      .nullable()
      .optional()
      .transform((v) => (v === undefined ? undefined : v?.trim() ? v.trim() : null)),
  },
  { error: BODY_NOT_OBJECT },
);

export type CitationReasonCreate = z.infer<typeof citationReasonCreate>;
export type CitationReasonUpdate = z.infer<typeof citationReasonUpdate>;
