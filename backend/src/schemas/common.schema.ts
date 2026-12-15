import { z } from 'zod';

export const BODY_NOT_OBJECT = 'El cuerpo de la solicitud debe ser un objeto JSON';
export const NAME_REQUIRED = 'El nombre del motivo no puede estar vacío';
export const MAX_NAME_LENGTH = 150;

export const reasonName = () =>
  z
    .string({ error: NAME_REQUIRED })
    .trim()
    .min(1, { error: NAME_REQUIRED })
    .max(MAX_NAME_LENGTH, { error: `El nombre no puede superar ${MAX_NAME_LENGTH} caracteres` });

export const optionalDescription = () =>
  z
    .string({ error: 'La descripción debe ser texto' })
    .nullable()
    .optional()
    .transform((v) => (v?.trim() ? v.trim() : null));

export const ID_PARAM_INVALID = 'El id debe ser un entero positivo';
export const ATTACHMENT_ID_INVALID = 'El id del adjunto debe ser un entero positivo';
export const ENROLLMENT_REQUIRED = 'La matrícula es obligatoria';
export const START_DATE_INVALID = 'La fecha de inicio debe ser una fecha válida (YYYY-MM-DD)';
export const END_DATE_INVALID = 'La fecha de fin debe ser una fecha válida (YYYY-MM-DD)';
export const IS_ACTIVE_INVALID = 'isActive debe ser true o false';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// A YYYY-MM-DD string that also names a real calendar day (no 2026-02-30).
export const isCalendarDate = (value: string): boolean => {
  if (!DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

export const calendarDate = (message: string) =>
  z.string({ error: message }).refine(isCalendarDate, { error: message });

// Path params arrive as strings: '/12' becomes the number 12.
export const idParam = (message: string = ID_PARAM_INVALID) =>
  z
    .string({ error: message })
    .regex(/^[1-9]\d*$/, { error: message })
    .transform(Number)
    .refine((value) => Number.isSafeInteger(value), { error: message });

export const idParams = z.object({ id: idParam() });
export const attachmentParams = z.object({
  id: idParam(),
  attachmentId: idParam(ATTACHMENT_ID_INVALID),
});

export type IdParams = z.infer<typeof idParams>;
export type AttachmentParams = z.infer<typeof attachmentParams>;

// A repeated query parameter arrives as an array; the first value is the one
// the request means, and an empty one counts as not sent.
export const firstValue = (value: unknown) => (Array.isArray(value) ? value[0] : value);

export const emptyAsMissing = (value: unknown) => {
  const first = firstValue(value);
  return first === '' ? undefined : first;
};

export const optionalQueryId = (name: string) =>
  z.preprocess(emptyAsMissing, idParam(`${name} debe ser un entero positivo`).optional());

export const optionalQueryDate = (name: string) =>
  z.preprocess(emptyAsMissing, calendarDate(`${name} debe tener formato YYYY-MM-DD`).optional());

export const positiveId = (message: string) =>
  z.number({ error: message }).int({ error: message }).min(1, { error: message });

export const idList = (emptyMessage: string, itemMessage: string) =>
  z.array(positiveId(itemMessage), { error: emptyMessage }).min(1, { error: emptyMessage });

export const optionalText = (message: string) =>
  z.string({ error: message }).nullable().optional();

export const optionalBoolean = (message: string) => z.boolean({ error: message }).optional();

// Missing, non-string, empty and whitespace-only all give the same message; the value is not trimmed.
export const requiredName = (message: string, max?: { length: number; message: string }) => {
  const base = z.string({ error: message }).refine((v) => v.trim().length > 0, { error: message });
  return max ? base.refine((v) => v.length <= max.length, { error: max.message }) : base;
};

// A date that may be cleared: null passes, anything else must be a real YYYY-MM-DD day.
export const nullableCalendarDate = (message: string) => calendarDate(message).nullable();
