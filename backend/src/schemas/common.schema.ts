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

// Calendar days between the two ends, counted in UTC so the server's time
// zone never shifts a day.
export function daysBetween(dateFrom: string, dateTo: string): number {
  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86400000);
}

export const optionalQueryDate = (name: string) =>
  z.preprocess(emptyAsMissing, calendarDate(`${name} debe tener formato YYYY-MM-DD`).optional());

// A required query id: missing or empty gives `missingMessage`, any other value
// that is not a positive integer gives `invalidMessage`.
export const requiredQueryId = (name: string, missingMessage?: string, invalidMessage?: string) => {
  const invalid = invalidMessage ?? `${name} debe ser un entero positivo`;
  const missing = missingMessage ?? invalid;
  return z.preprocess(
    emptyAsMissing,
    z
      .string({ error: (iss) => (iss.input === undefined ? missing : invalid) })
      .regex(/^[1-9]\d*$/, { error: invalid })
      .transform(Number)
      .refine((value) => Number.isSafeInteger(value), { error: invalid }),
  );
};

// A required YYYY-MM-DD query date: missing or empty gives `missingMessage`.
export const requiredQueryDate = (name: string, missingMessage: string) => {
  const invalid = `${name} debe tener formato YYYY-MM-DD`;
  return z.preprocess(
    emptyAsMissing,
    z
      .string({ error: (iss) => (iss.input === undefined ? missingMessage : invalid) })
      .refine(isCalendarDate, { error: invalid }),
  );
};

// A comma-separated list of ids >= 1: items are trimmed, duplicates and order
// are kept. `1,,2`, `12abc`, `0`, `-1` and `1.5` all give `message`.
export const idListParam = (message: string) =>
  z
    .string({ error: message })
    .transform((value) => value.split(',').map((item) => item.trim()))
    .refine(
      (items) => items.length > 0 && items.every((item) => /^[1-9]\d*$/.test(item) && Number.isSafeInteger(Number(item))),
      { error: message },
    )
    .transform((items) => items.map(Number));

// An id written as digits, kept as the string it arrived as.
export const digitsId = (message: string) =>
  z.string({ error: message }).regex(/^[1-9]\d*$/, { error: message });

export const positiveId = (message: string) =>
  z.number({ error: message }).int({ error: message }).min(1, { error: message });

export const idList = (emptyMessage: string, itemMessage: string) =>
  z.array(positiveId(itemMessage), { error: emptyMessage }).min(1, { error: emptyMessage });

export const optionalText = (message: string) =>
  z.string({ error: message }).nullable().optional();

// A text field that may be cleared: string (including '') or null, stored as sent; optional.
export const nullableText = (message: string, max?: { length: number; message: string }) => {
  const base = z.string({ error: message });
  return (max ? base.max(max.length, { error: max.message }) : base).nullable().optional();
};

export const EMAIL_REQUIRED = 'El correo es obligatorio';
export const EMAIL_INVALID = 'El correo no tiene un formato válido';
export const EMAIL_NOT_TEXT = 'El correo debe ser texto';
const emailFormat = z.email();

// Missing, null and blank give EMAIL_REQUIRED, another non-string EMAIL_NOT_TEXT
// and any other string that is not an address EMAIL_INVALID. Not trimmed, not
// lower-cased, one issue per value.
export const requiredEmail = z
  .string({
    error: (iss) => (iss.input === undefined || iss.input === null ? EMAIL_REQUIRED : EMAIL_NOT_TEXT),
  })
  .superRefine((value, ctx) => {
    if (value.trim() === '') ctx.addIssue({ code: 'custom', message: EMAIL_REQUIRED });
    else if (!emailFormat.safeParse(value).success) ctx.addIssue({ code: 'custom', message: EMAIL_INVALID });
  });

export const optionalBoolean = (message: string) => z.boolean({ error: message }).optional();

// Missing, non-string, empty and whitespace-only all give the same message; the value is not trimmed.
export const requiredName = (message: string, max?: { length: number; message: string }) => {
  const base = z.string({ error: message }).refine((v) => v.trim().length > 0, { error: message });
  return max ? base.refine((v) => v.length <= max.length, { error: max.message }) : base;
};

// A date that may be cleared: null passes, anything else must be a real YYYY-MM-DD day.
export const nullableCalendarDate = (message: string) => calendarDate(message).nullable();
