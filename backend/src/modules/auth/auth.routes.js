import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { validate } from '../../middleware/validate.js';
import { authenticate, optionalAuthenticate } from '../../middleware/auth.js';
import * as authController from './auth.controller.js';
import { loginSchema, refreshSchema, logoutSchema, changePasswordSchema } from './auth.validation.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'TOO_MANY_REQUESTS',
    message: 'Too many authentication attempts. Please try again shortly.',
  },
});

const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: 'TOO_MANY_REQUESTS',
    message: 'Too many password change attempts. Please try again shortly.',
  },
});

router.post('/login', authLimiter, validate({ body: loginSchema }), authController.login);
router.post('/refresh', authLimiter, validate({ body: refreshSchema }), authController.refresh);
router.post('/logout', authLimiter, optionalAuthenticate, validate({ body: logoutSchema }), authController.logout);
router.get('/me', authenticate, authController.me);
router.post(
  '/change-password',
  passwordChangeLimiter,
  authenticate,
  validate({ body: changePasswordSchema }),
  authController.changePassword
);

export default router;
