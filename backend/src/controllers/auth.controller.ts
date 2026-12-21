import { Router } from 'express';
import multer from 'multer';
import path from 'path';
import * as authService from '../services/auth.service';
import * as userPreferenceService from '../services/user-preference.service';
import { authMiddleware } from '../middleware/auth.middleware';
import { createUpload, requireFile } from '../middleware/upload.middleware';
import { clientInfo } from '../middleware/client-info';
import { validate } from '../middleware/validate.middleware';
import {
  preferencesUpdateBody,
  PreferencesUpdateBody,
} from '../schemas/user-preference.schema';
import { institutionMiddleware } from '../middleware/institution.middleware';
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

// The UI preferences of the logged-in user: read and written by that user
// only, so the id always comes from the verified JWT. /auth is mounted before
// institutionMiddleware, so these routes run it themselves; there is no
// requireInstitution, because a superadmin without a chosen institution may
// still read and save the register mode.
const preferenceContext = (req: Parameters<typeof authMiddleware>[0]) => ({
  institutionId: req.institutionId,
  courseIds: req.courseIds ?? null,
});

router.get('/me/preferences', authMiddleware, institutionMiddleware, async (req, res) => {
  res.json(await userPreferenceService.getPreferences(req.user!.id, preferenceContext(req)));
});

router.put(
  '/me/preferences',
  authMiddleware,
  institutionMiddleware,
  validate({ body: preferencesUpdateBody }),
  async (req, res) => {
    res.json(
      await userPreferenceService.updatePreferences(
        req.user!.id,
        preferenceContext(req),
        req.body as PreferencesUpdateBody,
      ),
    );
  },
);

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
