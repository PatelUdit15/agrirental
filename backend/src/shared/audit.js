/**
 * Writes operational audit entries directly into Daksh's shared `audit_logs` table
 * (`id`, `actorId`, `actorEmail`, `actorRole`, `action`, `entityType`, `entityId`,
 * `beforeData`, `afterData`, `createdAt`).
 *
 * Safely verifies actorId exists in public.users before linking the FK so
 * dev-adapter session IDs never abort a PostgreSQL transaction.
 */
import crypto from 'node:crypto';
import { prisma } from '../config/prisma.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function recordAuditLog(txOrClient, { user, action, entityType, entityId, reason, before, after }) {
  // Use standalone prisma client when possible so audit failures cannot abort the caller's tx
  const client = txOrClient || prisma;
  try {
    let safeActorId = null;
    if (user?.id && UUID_RE.test(user.id)) {
      const exists = await prisma.$queryRawUnsafe(
        `SELECT id FROM public.users WHERE id = $1::uuid LIMIT 1`,
        user.id
      );
      if (exists.length > 0) safeActorId = user.id;
    }

    const actorEmail = user?.email || null;
    const actorRole = user?.roles?.join(',') || null;
    const mergedAfter = reason
      ? { ...(after && typeof after === 'object' ? after : { value: after }), _reason: reason }
      : after || null;

    await client.$executeRawUnsafe(
      `INSERT INTO public.audit_logs
         (id, "actorId", "actorEmail", "actorRole", action, "entityType", "entityId", "beforeData", "afterData", "createdAt")
       VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, NOW())`,
      crypto.randomUUID(),
      safeActorId,
      actorEmail,
      actorRole,
      action,
      entityType,
      String(entityId),
      before ? JSON.stringify(before) : null,
      mergedAfter ? JSON.stringify(mergedAfter) : null
    );
  } catch (err) {
    console.warn('[AUDIT_LOG_WARNING]', err.message);
  }
}
