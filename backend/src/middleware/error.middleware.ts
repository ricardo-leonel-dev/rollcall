import { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import type { Logger } from 'pino';
import { logger } from '../logger';
import { RequestValidationError } from './validate.middleware';

export const MALFORMED_JSON = 'El cuerpo de la solicitud no es un JSON válido';

interface HttpError extends Error {
  status?: number;
  conflict?: unknown;
}

function megabytes(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const mb = value / (1024 * 1024);
  return String(Number.isInteger(mb) ? mb : Math.round(mb * 100) / 100);
}

function wholeNumber(value: unknown): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return String(value);
}

export function errorMiddleware(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (res.headersSent) return;

  if (err instanceof RequestValidationError) {
    res.status(400).json({ error: err.message, issues: err.issues });
    return;
  }

  // A body the JSON parser cannot read never reaches a router: no field was
  // parsed, so the answer names the body and carries no issues.
  if (err instanceof SyntaxError && (err as { type?: unknown }).type === 'entity.parse.failed') {
    res.status(400).json({ error: MALFORMED_JSON });
    return;
  }

  // Client dropped the connection mid-upload (network drop, user navigated away, proxy timeout)
  if (err instanceof Error && err.message === 'Unexpected end of form' && 'storageErrors' in err) {
    res.status(400).json({ error: 'La solicitud fue interrumpida. Intenta nuevamente.' });
    return;
  }

  // Multer-thrown errors (LIMIT_FILE_SIZE, LIMIT_FILE_COUNT, LIMIT_UNEXPECTED_FILE, etc.)
  // — surface as 4xx, not 500. The client did something the server can name.
  // The limit itself comes from the upload that refused the request
  // (createUpload attaches limitBytes/limitFiles); an error without one — a
  // plain multer instance — answers without a number.
  if (err instanceof multer.MulterError) {
    const detail = err.message;
    const { limitBytes, limitFiles } = err as multer.MulterError & { limitBytes?: unknown; limitFiles?: unknown };
    if (err.code === 'LIMIT_FILE_SIZE') {
      const mb = megabytes(limitBytes);
      res.status(400).json({
        error: mb === null
          ? 'El archivo excede el tamaño máximo permitido'
          : `El archivo excede el tamaño máximo permitido (${mb} MB)`,
        detail,
      });
      return;
    }
    if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
      const max = wholeNumber(limitFiles);
      res.status(400).json({
        error: max === null
          ? 'Se excedió el número máximo de archivos permitidos'
          : `Se excedió el número máximo de archivos permitidos (${max})`,
        detail,
      });
      return;
    }
    res.status(400).json({ error: 'Solicitud de archivo inválida', detail });
    return;
  }

  const log = (req as Request & { log?: Logger }).log ?? logger;
  log.error({ err }, '[error]');

  if (err instanceof Error) {
    if (err.message.includes('duplicate key') || err.message.includes('unique')) {
      res.status(409).json({ error: 'Registro duplicado', detail: err.message });
      return;
    }
    if (err.message.includes('violates foreign key')) {
      res.status(409).json({ error: 'Referencia inválida', detail: err.message });
      return;
    }
    const conflict = (err as HttpError & { conflict?: unknown }).conflict;
    // A blocked login answers how long the client has to wait.
    const retryAfter = (err as HttpError & { retryAfter?: unknown }).retryAfter;
    if (typeof retryAfter === 'number') res.set('Retry-After', String(retryAfter));
    res.status((err as HttpError).status ?? 500).json({
      error: err.message,
      ...(conflict !== undefined ? { conflict } : {}),
    });
    return;
  }

  res.status(500).json({ error: 'Error interno del servidor' });
}
