import 'reflect-metadata';
import dotenv from 'dotenv';
dotenv.config();

import fs from 'fs';
import path from 'path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { AppDataSource } from './data-source';
import { seedSuperAdmin } from './seed';
import routes from './routes/index';
import { errorMiddleware } from './middleware/error.middleware';
import { startVoiceAbsenceWorker } from './workers/voice-absence.worker';
import { startPhotoAbsenceWorker } from './workers/photo-absence.worker';
import { authMiddleware } from './middleware/auth.middleware';
import { serverAdapter, bullBoardCookieAuth, createQueueSession } from './controllers/bull-board';
import { jwtSecretProblem, JWT_SECRET_MIN_LENGTH } from './jwt-secret';
import { logger } from './logger';
import { requestLogger } from './middleware/request-logger.middleware';

const app = express();

const avatarsDir = path.join(process.cwd(), 'uploads', 'avatars');
fs.mkdirSync(avatarsDir, { recursive: true });
const logosDir = path.join(process.cwd(), 'uploads', 'logos');
fs.mkdirSync(logosDir, { recursive: true });
const justificationsDir = path.join(process.cwd(), 'uploads', 'justifications');
fs.mkdirSync(justificationsDir, { recursive: true });
const citationsDir = path.join(process.cwd(), 'uploads', 'citaciones');
fs.mkdirSync(citationsDir, { recursive: true });

app.use(requestLogger());
app.use(helmet());
app.use(cors({ origin: '*', credentials: false }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

app.use('/api/uploads', express.static(path.join(process.cwd(), 'uploads')));
app.post('/api/admin/queues-session', authMiddleware, createQueueSession);
app.use('/api/admin/queues', bullBoardCookieAuth, serverAdapter.getRouter());
app.use('/api', routes);

app.use(errorMiddleware);

const PORT = process.env.PORT || 3000;

async function bootstrap() {
  const jwtProblem = jwtSecretProblem(process.env.JWT_SECRET);
  if (jwtProblem) {
    logger.error(
      `[config] ${jwtProblem}. Defínela en .env con al menos ${JWT_SECRET_MIN_LENGTH} caracteres aleatorios (p. ej. openssl rand -hex 32).`,
    );
    process.exit(1);
  }

  try {
    await AppDataSource.initialize();
    logger.info('[db] Conexión establecida');

    await seedSuperAdmin();
    startVoiceAbsenceWorker();
    startPhotoAbsenceWorker();

    app.listen(PORT, () => {
      logger.info(`[server] Backend escuchando en http://0.0.0.0:${PORT}`);
    });
  } catch (err) {
    logger.error({ err }, '[bootstrap] Error fatal');
    process.exit(1);
  }
}

bootstrap();
