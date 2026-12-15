import { Request, Response, NextFunction, RequestHandler } from 'express';
import multer from 'multer';
import { RequestValidationError } from './validate.middleware';

export interface UploadOptions {
  maxBytes: number;
  // Omitted on the endpoints that take a single file (multer's `.single()`).
  maxFiles?: number;
  storage?: multer.StorageEngine;
  fileFilter?: multer.Options['fileFilter'];
}

type UploadHandler = (req: Request, res: Response, next: NextFunction) => void;

// A multer instance that tells errorMiddleware which limits it enforces, so the
// answer names this endpoint's real maximum instead of a hard-coded one.
export function createUpload(options: UploadOptions) {
  const { maxBytes, maxFiles = 1, storage, fileFilter } = options;

  const instance = multer({
    storage: storage ?? multer.memoryStorage(),
    limits: { fileSize: maxBytes, ...(options.maxFiles !== undefined ? { files: options.maxFiles } : {}) },
    ...(fileFilter ? { fileFilter } : {}),
  });

  const withLimits = (handler: UploadHandler): UploadHandler => (req, res, next) => {
    handler(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError) {
        Object.assign(err, { limitBytes: maxBytes, limitFiles: maxFiles });
      }
      next(err);
    });
  };

  return {
    single: (field: string): UploadHandler => withLimits(instance.single(field)),
    array: (field: string, maxCount?: number): UploadHandler => withLimits(instance.array(field, maxCount)),
    fields: (fields: multer.Field[]): UploadHandler => withLimits(instance.fields(fields)),
    any: (): UploadHandler => withLimits(instance.any()),
    none: (): UploadHandler => withLimits(instance.none()),
  };
}

export function requireFiles(field: string, message: string): RequestHandler {
  return (req, _res, next) => {
    const files = req.files;
    if (!Array.isArray(files) || files.length === 0) {
      next(new RequestValidationError([{ location: 'body', path: field, message }]));
      return;
    }
    next();
  };
}

export function requireFile(field: string, message: string): RequestHandler {
  return (req, _res, next) => {
    if (!req.file) {
      next(new RequestValidationError([{ location: 'body', path: field, message }]));
      return;
    }
    next();
  };
}
