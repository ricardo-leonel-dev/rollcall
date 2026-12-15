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

const ACADEMIC_YEAR_ID_REQUIRED = 'El año lectivo es obligatorio';
const ACADEMIC_YEAR_ID_INVALID = 'academic_year_id debe ser un entero positivo';

// A repeated query parameter arrives as an array; the first value is the one the request means.
const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);

export const citationReasonUsageQuery = z.object({
  academic_year_id: z.preprocess(firstValue, z
    .string({ error: ACADEMIC_YEAR_ID_REQUIRED })
    .regex(/^[1-9]\d*$/, { error: ACADEMIC_YEAR_ID_INVALID })
    .transform(Number)
    .refine((value) => Number.isSafeInteger(value), { error: ACADEMIC_YEAR_ID_INVALID })),
});

export type CitationReasonUsageQuery = z.infer<typeof citationReasonUsageQuery>;

export type CitationReasonCreate = z.infer<typeof citationReasonCreate>;
export type CitationReasonUpdate = z.infer<typeof citationReasonUpdate>;
