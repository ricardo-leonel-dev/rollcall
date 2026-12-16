import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import * as authService from '../services/auth.service';
import { authMiddleware } from '../middleware/auth.middleware';
import { createUpload, requireFile } from '../middleware/upload.middleware';
import { clientInfo } from '../middleware/client-info';
import { validate } from '../middleware/validate.middleware';
import {
  avatarPresetBody,
  loginBody,
  passwordChangeBody,
  profileUpdateBody,
  AvatarPresetBody,
  LoginBody,
  PasswordChangeBody,
  ProfileUpdateBody,
} from '../schemas/auth.schema';

const router = Router();

const avatarsDir = path.join(process.cwd(), 'uploads', 'avatars');
const avatarStorage = multer.diskStorage({
  destination: avatarsDir,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${req.user!.id}-${Date.now()}${ext}`);
  },
});
const uploadAvatar = createUpload({
  storage: avatarStorage,
  maxBytes: 2 * 1024 * 1024,
  fileFilter: (_req, file, cb) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.mimetype)) {
      cb(Object.assign(new Error('Solo se permiten imágenes JPG, PNG o WEBP'), { status: 400 }));
      return;
    }
    cb(null, true);
  },
});

// The validation runs before the handler, and the handler is the only caller
// of the login service: a malformed body never reaches the limiter or the
// audit trail.
router.post('/login', validate({ body: loginBody }), async (req, res) => {
  const { username, password } = req.body as LoginBody;
  const result = await authService.login(username, password, clientInfo(req));
  res.json(result);
});

router.post('/logout', authMiddleware, (_req, res) => {
  res.json({ message: 'Sesión cerrada' });
});

router.get('/me', authMiddleware, async (req, res) => {
  const user = await authService.getMe(req.user!.id);
  res.json(user);
});

router.put('/me', authMiddleware, validate({ body: profileUpdateBody }), async (req, res) => {
  const user = await authService.updateMe(req.user!.id, req.body as ProfileUpdateBody);
  res.json(user);
});

router.put('/me/password', authMiddleware, validate({ body: passwordChangeBody }), async (req, res) => {
  const { currentPassword, newPassword } = req.body as PasswordChangeBody;
  await authService.changePassword(req.user!.id, currentPassword, newPassword);
  res.json({ message: 'Contraseña actualizada' });
});

router.put('/me/avatar', authMiddleware, validate({ body: avatarPresetBody }), async (req, res) => {
  const { preset } = req.body as AvatarPresetBody;
  const user = await authService.updateAvatar(req.user!.id, `preset:${preset}`);
  res.json(user);
});

router.post('/me/avatar/upload', authMiddleware, uploadAvatar.single('photo'), requireFile('photo', 'Foto requerida'), async (req, res) => {
  const avatarUrl = `/api/uploads/avatars/${req.file!.filename}`;
  const user = await authService.updateAvatar(req.user!.id, avatarUrl);
  res.json(user);
});

export default router;
