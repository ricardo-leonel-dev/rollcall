import pino from 'pino';

const SENSITIVE_KEYS = [
  'password',
  'passwordHash',
  'currentPassword',
  'newPassword',
  'confirmPassword',
  'token',
  'accessToken',
  'refreshToken',
  'authorization',
  'Authorization',
  'cookie',
  'Cookie',
];

// Redaction paths are not recursive: a key is matched at the depths listed
// here, so the depth has to cover the deepest shape the app logs.
const REDACTION_DEPTH = 3;

function redactionPaths(): string[] {
  const paths = SENSITIVE_KEYS.flatMap((key) =>
    Array.from({ length: REDACTION_DEPTH + 1 }, (_unused, depth) =>
      [...Array<string>(depth).fill('*'), key].join('.'),
    ),
  );
  return [...paths, 'res.headers["set-cookie"]'];
}

function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function createLogger(destination?: pino.DestinationStream): pino.Logger {
  const options: pino.LoggerOptions = {
    level: process.env.LOG_LEVEL ?? (isProduction() ? 'info' : 'debug'),
    redact: { paths: redactionPaths(), censor: '[REDACTED]' },
  };
  if (destination) return pino(options, destination);
  // The production image installs with --prod and the development container
  // runs that same image, so the pretty transport ships as a runtime
  // dependency and is only wired outside production.
  if (isProduction()) return pino(options);
  return pino({ ...options, transport: { target: 'pino-pretty', options: { colorize: true } } });
}

export const logger = createLogger();
