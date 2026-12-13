import { randomUUID } from 'crypto';
import { IncomingMessage, ServerResponse } from 'http';
import pinoHttp from 'pino-http';
import { logger } from '../logger';

const REQUEST_ID_HEADER = 'x-request-id';
const REQUEST_ID_RESPONSE_HEADER = 'X-Request-Id';

// Express rewrites req.url to the path relative to the mounted router and
// does not restore it once the response is sent, so the logged route has to
// come from originalUrl.
function requestPath(req: IncomingMessage): string {
  const url = (req as IncomingMessage & { originalUrl?: string }).originalUrl ?? req.url ?? '/';
  return url.split('?')[0];
}

function requestRecord(req: IncomingMessage, res: ServerResponse, responseTime: unknown): object {
  return {
    requestId: req.id,
    method: req.method,
    path: requestPath(req),
    status: res.statusCode,
    durationMs: responseTime,
  };
}

export function requestLogger(instance = logger) {
  return pinoHttp({
    logger: instance,
    genReqId(req, res) {
      const incoming = req.headers[REQUEST_ID_HEADER];
      const id = typeof incoming === 'string' && incoming.trim() !== '' ? incoming.trim() : randomUUID();
      res.setHeader(REQUEST_ID_RESPONSE_HEADER, id);
      return id;
    },
    customLogLevel(_req, res, err) {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
    customSuccessObject(req, res, loggable) {
      return { ...loggable, ...requestRecord(req, res, loggable.responseTime) };
    },
    customErrorObject(req, res, _err, loggable) {
      return { ...loggable, ...requestRecord(req, res, loggable.responseTime) };
    },
  });
}
