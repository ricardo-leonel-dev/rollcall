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
