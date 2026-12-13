import { Request, RequestHandler } from 'express';
import { z } from 'zod';

export type ValidationLocation = 'params' | 'query' | 'body';

export interface ValidationIssue {
  location: ValidationLocation;
  path: string;
  message: string;
}

export class RequestValidationError extends Error {
  readonly status = 400;
  constructor(readonly issues: ValidationIssue[]) {
    super(issues[0].message);
  }
}

const LOCATIONS: readonly ValidationLocation[] = ['params', 'query', 'body'];

export function validate(schemas: Partial<Record<ValidationLocation, z.ZodType>>): RequestHandler {
  return (req, _res, next) => {
    const parsed: Partial<Record<ValidationLocation, unknown>> = {};
    const issues: ValidationIssue[] = [];

    for (const location of LOCATIONS) {
      const schema = schemas[location];
      if (!schema) continue;
      const result = schema.safeParse(req[location]);
      if (result.success) {
        parsed[location] = result.data;
        continue;
      }
      for (const issue of result.error.issues) {
        issues.push({ location, path: issue.path.join('.'), message: issue.message });
      }
    }

    if (issues.length > 0) {
      next(new RequestValidationError(issues));
      return;
    }

    if (parsed.body !== undefined) req.body = parsed.body;
    if (parsed.params !== undefined) req.params = parsed.params as Request['params'];
    // req.query is a getter on Express 5's request prototype, so a plain assignment throws in strict mode.
    if (parsed.query !== undefined) {
      Object.defineProperty(req, 'query', {
        value: parsed.query,
        writable: true,
        configurable: true,
        enumerable: true,
      });
    }

    next();
  };
}
