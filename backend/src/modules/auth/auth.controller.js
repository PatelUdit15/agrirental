import { env } from '../../config/env.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { asyncHandler } from '../../shared/codeGen.js';
import * as authService from './auth.service.js';

const REFRESH_COOKIE_NAME = 'dharti_refresh_token';

function setRefreshCookie(res, token) {
  res.cookie(REFRESH_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: env.isProd ? 'strict' : 'lax',
    secure: env.isProd,
    path: '/api/v1/auth',
    maxAge: authService.parseDurationToMs(env.JWT_REFRESH_EXPIRES_IN),
  });
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: env.isProd ? 'strict' : 'lax',
    secure: env.isProd,
    path: '/api/v1/auth',
  });
}

export const login = asyncHandler(async (req, res) => {
  const result = await authService.login({
    email: req.body.email,
    password: req.body.password,
    req,
  });
  setRefreshCookie(res, result.refreshToken);
  return sendSuccess(res, result, 'Signed in successfully');
});

export const refresh = asyncHandler(async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
  const result = await authService.refreshSession({ rawRefreshToken, req });
  setRefreshCookie(res, result.refreshToken);
  return sendSuccess(res, result, 'Session refreshed successfully');
});

export const logout = asyncHandler(async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] || req.body?.refreshToken;
  await authService.logout({ rawRefreshToken, req });
  clearRefreshCookie(res);
  return sendSuccess(res, null, 'Signed out successfully');
});

export const me = asyncHandler(async (req, res) => {
  return sendSuccess(res, { user: req.user }, 'Authenticated user loaded');
});

export const changePassword = asyncHandler(async (req, res) => {
  await authService.changePassword({
    userId: req.user.id,
    currentPassword: req.body.currentPassword,
    newPassword: req.body.newPassword,
    req,
  });
  clearRefreshCookie(res);
  return sendSuccess(res, null, 'Password updated successfully. Please sign in again.');
});
