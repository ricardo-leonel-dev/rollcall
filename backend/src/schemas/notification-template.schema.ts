import { z } from 'zod';
import { BODY_NOT_OBJECT } from './common.schema';

const TEMPLATE_REQUIRED = 'template es requerido';

export const templateUpsertBody = z.object(
  {
    actionKey: z.string({ error: (iss) => `Acción inválida: ${String(iss.input)}` }),
    template: z.string({ error: TEMPLATE_REQUIRED }).refine((value) => value.trim().length > 0, { error: TEMPLATE_REQUIRED }),
  },
  { error: BODY_NOT_OBJECT },
);

export type TemplateUpsertBody = z.infer<typeof templateUpsertBody>;
