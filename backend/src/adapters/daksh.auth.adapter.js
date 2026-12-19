/**
 * DEV ADAPTER — Owner: Daksh (Super Admin, Owner, Accountant)
 *
 * Replace this module with Daksh's production JWT authentication and staff
 * account service once merged into the shared repository.
 */
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../shared/apiResponse.js';

export const ROLES = {
  SUPER_ADMIN: 'SUPER_ADMIN',
  OWNER: 'OWNER',
  ACCOUNTANT: 'ACCOUNTANT',
  BOOKING_MANAGER: 'BOOKING_MANAGER',
  FLEET_MANAGER: 'FLEET_MANAGER',
  OPERATOR: 'OPERATOR',
  INVENTORY_MANAGER: 'INVENTORY_MANAGER',
  MECHANIC: 'MECHANIC',
};

export const DEV_USERS = [
  {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Udit Patel (Dev Session)',
    email: 'udit.dev@dhartiagri.local',
    roles: [ROLES.BOOKING_MANAGER, ROLES.FLEET_MANAGER],
  },
  {
    id: '00000000-0000-4000-8000-000000000002',
    name: 'Daksh Admin (Dev Session)',
    email: 'daksh.dev@dhartiagri.local',
    roles: [ROLES.SUPER_ADMIN, ROLES.OWNER, ROLES.ACCOUNTANT],
  },
  {
    id: '00000000-0000-4000-8000-000000000003',
    name: 'Booking Manager (Dev Session)',
    email: 'booking.dev@dhartiagri.local',
    roles: [ROLES.BOOKING_MANAGER],
  },
  {
    id: '00000000-0000-4000-8000-000000000004',
    name: 'Fleet Manager (Dev Session)',
    email: 'fleet.dev@dhartiagri.local',
    roles: [ROLES.FLEET_MANAGER],
  },
];

export function issueDevToken(userId) {
  if (!env.enableDevAdapters) {
    throw new AppError(403, 'DEV_ADAPTER_DISABLED', 'Dev auth adapter is disabled in this environment.');
  }
  const user = DEV_USERS.find((u) => u.id === userId) || DEV_USERS[0];
  const accessToken = jwt.sign(
    { sub: user.id, name: user.name, email: user.email, roles: user.roles, adapter: 'DAKSH_DEV_ADAPTER' },
    env.jwtAccessSecret,
    { expiresIn: '12h' }
  );
  return { accessToken, user, adapterWarning: 'SIMULATED_DEV_AUTH_ADAPTER' };
}

export function verifyAccessToken(token) {
  const payload = jwt.verify(token, env.jwtAccessSecret);
  return {
    id: payload.sub,
    name: payload.name,
    email: payload.email,
    roles: Array.isArray(payload.roles) ? payload.roles : [],
    adapter: payload.adapter || 'JWT',
  };
}

