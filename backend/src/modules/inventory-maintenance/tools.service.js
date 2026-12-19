import { prisma } from '../../config/db.js';
import { env } from '../../config/env.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
function parsePagination(q = {}, allowed = ['createdAt']) { const p = _baseParsePagination(q, 20, 100); return { ...p, search: typeof q.search === 'string' ? q.search.trim() : '', sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0], sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc' }; }
import crypto from 'node:crypto';
import { generateBusinessCode } from '../../shared/codeGen.js';
const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;
import { ZERO, toDecimal, roundMoney, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { getIstDateParts, istMidnightToUtc } from '../../shared/dates.js';
import * as farmerAdapter from './adapters/farmerAdapter.js';
import * as notificationAdapter from './adapters/notificationAdapter.js';
import { recordAuditLog } from '../../middleware/audit.js';
const auditAdapter = { recordAudit: ({ user, action, entityType, entityId, beforeData, afterData, req, tx }) => recordAuditLog({ req, tx, actor: user, action, entityType, entityId, beforeData, afterData }).catch(() => {}) };

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function startOfIstDay(date) {
  const parts = getIstDateParts(new Date(date));
  return istMidnightToUtc(parts.year, parts.month, parts.day).getTime();
}

/**
 * Documented rental-day counting policy:
 * - Planned days = max(1, ceil((expectedReturnDay - checkoutDay) / 1 day))
 * - Late days = max(0, (actualReturnDay - expectedReturnDay) / 1 day)
 * - Planned rental charge = plannedDays * dailyRate
 * - Late rental charge = lateDays * lateDailyRate
 * - Deposit deduction = min(depositHeld, approvedDamageCharge)
 * - Deposit refund = depositHeld - depositDeduction
 * - Excess damage due beyond deposit = max(0, approvedDamageCharge - depositHeld)
 * - Total rental & late charges remain separately payable (deposit is a LIABILITY, NEVER revenue).
 */
function calculateSettlementAmounts({
  plannedDays,
  lateDays,
  dailyRate,
  lateDailyRate,
  securityDeposit,
  approvedDamageCharge = 0,
  previouslyPaidAmount = 0,
}) {
  const plannedRentalCharge = Number((plannedDays * dailyRate).toFixed(2));
  const lateRentalCharge = Number((lateDays * lateDailyRate).toFixed(2));
  const damageCharge = Number(Number(approvedDamageCharge || 0).toFixed(2));
  const depositHeld = Number(Number(securityDeposit || 0).toFixed(2));
  const alreadyPaid = Number(Number(previouslyPaidAmount || 0).toFixed(2));
  const depositDeduction = Number(Math.min(depositHeld, damageCharge).toFixed(2));
  const depositRefund = Number((depositHeld - depositDeduction).toFixed(2));
  const remainingDamageDue = Number(Math.max(0, damageCharge - depositHeld).toFixed(2));
  const totalRentalAndLate = Number((plannedRentalCharge + lateRentalCharge).toFixed(2));
  const remainingRentalPayable = Number(Math.max(0, totalRentalAndLate - alreadyPaid).toFixed(2));
  const totalPayableCharge = Number((totalRentalAndLate + damageCharge).toFixed(2));

  return {
    plannedRentalCharge,
    lateRentalCharge,
    approvedDamageCharge: damageCharge,
    depositDeduction,
    depositRefund,
    remainingDamageDue,
    previouslyPaidAmount: alreadyPaid,
    remainingRentalPayable,
    totalRentalAndLate,
    totalPayableCharge,
  };
}

// Equipment-specific inspection checklist templates (Phase 2 §7)
const DEFAULT_CHECKLISTS = {
  BATTERY_SPRAYER: {
    tankCondition: 'OK',
    batteryCondition: 'OK',
    sprayNozzle: 'OK',
    pipeCondition: 'OK',
    leakage: 'NONE',
    motorOperation: 'OK',
  },
  WATER_PUMP: {
    motorCondition: 'OK',
    pipeCondition: 'OK',
    leakage: 'NONE',
    physicalDamage: 'NONE',
    operationalFunctionality: 'OK',
  },
};

function getChecklistTemplateForType(typeCode) {
  return DEFAULT_CHECKLISTS[typeCode] || { physicalCondition: 'OK', operationalFunctionality: 'OK' };
}

async function listTools(query = {}) {
  const where = { category: 'PORTABLE_TOOL' };
  if (query.includeInactive !== 'true') where.isActive = true;
  if (query.condition) where.condition = query.condition;
  if (query.search) {
    where.OR = [
      { equipmentCode: { contains: query.search, mode: 'insensitive' } },
      { name: { contains: query.search, mode: 'insensitive' } },
    ];
  }

  const tools = await prisma.equipment.findMany({
    where,
    orderBy: { equipmentCode: 'asc' },
    include: {
      equipmentType: true,
      toolRentals: {
        where: { status: { in: ['CHECKED_OUT', 'OVERDUE'] } },
        take: 1,
        include: { deposit: true },
      },
    },
  });

  const now = new Date();
  return tools.map((t) => {
    const activeRental = t.toolRentals?.[0] || null;
    const isOverdue = activeRental && new Date(activeRental.expectedReturnAt) < now;
    let availability = 'AVAILABLE';
    if (t.condition !== 'ACTIVE') availability = t.condition;
    else if (activeRental) availability = isOverdue ? 'OVERDUE' : 'CHECKED_OUT';

    return {
      ...t,
      activeRental,
      isOverdue: Boolean(isOverdue),
      availability,
    };
  });
}

async function listToolRentals(query = {}) {
  const { page, limit, skip, search } = parsePagination(query, ['checkedOutAt', 'expectedReturnAt', 'createdAt']);
  const where = {};
  if (query.status) where.status = query.status;
  if (query.farmerId) where.farmerId = query.farmerId;
  if (search) {
    where.OR = [
      { rentalCode: { contains: search, mode: 'insensitive' } },
      { farmerNameSnapshot: { contains: search, mode: 'insensitive' } },
      { farmerId: { contains: search, mode: 'insensitive' } },
      { equipment: { equipmentCode: { contains: search, mode: 'insensitive' } } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.toolRental.findMany({
      where,
      skip,
      take: limit,
      orderBy: { checkedOutAt: 'desc' },
      include: {
        equipment: { include: { equipmentType: true } },
        deposit: { include: { settlements: true } },
        inspections: { orderBy: { inspectedAt: 'asc' } },
      },
    }),
    prisma.toolRental.count({ where }),
  ]);

  const nowMs = startOfIstDay(new Date());
  const enriched = items.map((r) => {
    const isLive = r.status === 'CHECKED_OUT' || r.status === 'OVERDUE';
    const currentLateDays = isLive
      ? Math.max(0, Math.ceil((nowMs - startOfIstDay(r.expectedReturnAt)) / MS_PER_DAY))
      : r.lateDays;
    return {
      ...r,
      computedLateDays: currentLateDays,
      estimatedLateCharge: isLive
        ? Number((currentLateDays * toMoneyNumber(r.lateDailyRateSnapshot)).toFixed(2))
        : toMoneyNumber(r.lateRentalCharge),
    };
  });

  return { items: enriched, meta: buildMeta(page, limit, total) };
}

async function getToolRentalById(id) {
  const rental = await prisma.toolRental.findUnique({
    where: { id },
    include: {
      equipment: { include: { equipmentType: true } },
      deposit: { include: { settlements: true } },
      inspections: { orderBy: { inspectedAt: 'asc' } },
    },
  });
  if (!rental) throw errors.notFound('Tool rental not found');
  return rental;
}

async function checkoutTool(payload, user, req) {
  const checkedOutAt = payload.checkedOutAt ? new Date(payload.checkedOutAt) : new Date();
  const expectedReturnAt = new Date(payload.expectedReturnAt);

  if (startOfIstDay(expectedReturnAt) < startOfIstDay(checkedOutAt)) {
    throw errors.badRequest('Expected return date cannot be before checkout date.');
  }

  // Phase 2 §6 Mandatory Rule: Block checkout without required security deposit confirmation
  if (payload.depositConfirmed === false) {
    throw errors.unprocessable(
      'Security deposit collection must be confirmed before checking out a portable tool.',
      'DEPOSIT_CONFIRMATION_REQUIRED'
    );
  }

  // Only SUPER_ADMIN or INVENTORY_MANAGER may override default daily rate / deposit
  const canOverridePricing = user?.role === 'SUPER_ADMIN' || user?.role === 'INVENTORY_MANAGER';
  if (
    !canOverridePricing &&
    (payload.dailyRate !== undefined || payload.lateDailyRate !== undefined || payload.securityDeposit !== undefined)
  ) {
    throw errors.forbidden(
      'Only SUPER_ADMIN or INVENTORY_MANAGER may override tool rental rates or security deposits.',
      'PRICING_OVERRIDE_FORBIDDEN'
    );
  }

  // Verify farmer exists in Udit's live farmers table
  const farmerInfo = await farmerAdapter.getFarmerById(payload.farmerId);
  if (!farmerInfo) {
    throw errors.notFound(
      `Farmer '${payload.farmerId}' was not found in the live farmers directory.`,
      'FARMER_NOT_FOUND'
    );
  }
  const farmerNameSnapshot = payload.farmerNameSnapshot || farmerInfo.name;

  const plannedDays = Math.max(
    1,
    Math.ceil((startOfIstDay(expectedReturnAt) - startOfIstDay(checkedOutAt)) / MS_PER_DAY)
  );

  const rental = await prisma.$transaction(async (tx) => {
    // Row-level lock prevents simultaneous checkout of the exact same physical tool
    const eqRows = await tx.$queryRaw`
      SELECT id, "equipmentCode", name, category, condition, "dailyRate", "securityDeposit", "isActive"
      FROM equipment WHERE id = ${payload.equipmentId}::uuid FOR UPDATE
    `;
    if (!eqRows.length) throw errors.notFound('Tool equipment record not found');
    const eq = eqRows[0];

    if (eq.category !== 'PORTABLE_TOOL') {
      throw errors.unprocessable('Only PORTABLE_TOOL assets can be checked out here.');
    }
    if (!eq.isActive || eq.condition !== 'ACTIVE') {
      throw errors.conflict(`Tool ${eq.equipmentCode} is currently ${eq.condition} and cannot be checked out.`
      );
    }

    const activeExisting = await tx.toolRental.findFirst({
      where: {
        equipmentId: eq.id,
        status: { in: ['CHECKED_OUT', 'OVERDUE'] },
      },
    });
    if (activeExisting) {
      throw errors.conflict(`Tool ${eq.equipmentCode} is already checked out under ${activeExisting.rentalCode} to ${activeExisting.farmerNameSnapshot}.`
      , 'TOOL_ALREADY_CHECKED_OUT');
    }

    const dailyRate =
      payload.dailyRate != null
        ? Number(payload.dailyRate)
        : eq.dailyRate != null
        ? Number(eq.dailyRate)
        : (Number(env.DEFAULT_TOOL_DAILY_RATE) || 300);
    const lateDailyRate = payload.lateDailyRate != null ? Number(payload.lateDailyRate) : dailyRate;
    const securityDeposit =
      payload.securityDeposit != null
        ? Number(payload.securityDeposit)
        : eq.securityDeposit != null
        ? Number(eq.securityDeposit)
        : (Number(env.DEFAULT_TOOL_DEPOSIT) || 1000);

    const plannedRentalCharge = Number((plannedDays * dailyRate).toFixed(2));
    const rentalCode = generateBusinessCode('TRN');

    const created = await tx.toolRental.create({
      data: {
        rentalCode,
        equipmentId: eq.id,
        farmerId: payload.farmerId,
        farmerNameSnapshot,
        farmerPhoneSnapshot: payload.farmerPhoneSnapshot || farmerInfo?.phone || null,
        farmerVillageSnapshot: payload.farmerVillageSnapshot || farmerInfo?.village || null,
        checkedOutAt,
        expectedReturnAt,
        plannedDays,
        dailyRateSnapshot: toDecimal(dailyRate),
        lateDailyRateSnapshot: toDecimal(lateDailyRate),
        securityDepositAmount: toDecimal(securityDeposit),
        plannedRentalCharge: toDecimal(plannedRentalCharge),
        totalPayableCharge: toDecimal(plannedRentalCharge),
        status: 'CHECKED_OUT',
        depositConfirmed: payload.depositConfirmed !== false,
        depositPaymentRef: payload.depositPaymentRef || null,
        farmerAcknowledged: Boolean(payload.farmerAcknowledged),
        checkedOutByUserId: user?.id || null,
        notes: payload.notes || null,
      },
    });

    await tx.toolInspection.create({
      data: {
        toolRentalId: created.id,
        stage: 'CHECKOUT',
        conditionGrade: payload.conditionGrade || 'GOOD',
        conditionNotes: payload.conditionNotes || 'Checked out in working condition',
        checklist: payload.checklist || {},
        preExistingDamage: payload.preExistingDamage || null,
        damageFound: Boolean(payload.preExistingDamage),
        damageAmount: toDecimal(0),
        photoUrls: payload.photoUrls || [],
        inspectedById: user?.id || null,
      },
    });

    // Deposit recorded strictly as a REFUNDABLE LIABILITY (NOT revenue)
    await tx.deposit.create({
      data: {
        depositCode: generateBusinessCode('DEP'),
        toolRentalId: created.id,
        farmerId: payload.farmerId,
        amountCollected: toDecimal(securityDeposit),
        amountDeducted: toDecimal(0),
        amountRefunded: toDecimal(0),
        balanceHeld: toDecimal(securityDeposit),
        status: 'HELD',
        collectedById: user?.id || null,
        notes: `Refundable security deposit held for ${rentalCode}. Not rental revenue.`,
      },
    });

    return tx.toolRental.findUnique({
      where: { id: created.id },
      include: { equipment: true, deposit: true, inspections: true },
    });
  });

  await auditAdapter.recordAudit({
    user,
    action: 'TOOL_CHECKED_OUT',
    entityType: 'ToolRental',
    entityId: rental.id,
    afterData: {
      rentalCode: rental.rentalCode,
      farmerId: rental.farmerId,
      equipmentCode: rental.equipment.equipmentCode,
      securityDeposit: toMoneyNumber(rental.securityDepositAmount),
    },
    req,
  });

  return rental;
}

async function returnTool(id, payload, user, req) {
  const actualReturnAt = payload.actualReturnAt ? new Date(payload.actualReturnAt) : new Date();
  const idempotencyKey = payload.idempotencyKey || generateIdempotencyKey('tool-return-settle', id);

  const result = await prisma.$transaction(async (tx) => {
    const rentalRows = await tx.$queryRaw`
      SELECT id, status FROM tool_rentals WHERE id = ${id}::uuid FOR UPDATE
    `;
    if (!rentalRows.length) throw errors.notFound('Tool rental not found');
    if (rentalRows[0].status === 'RETURNED') {
      throw errors.conflict('This tool rental has already been returned and settled.');
    }

    const rental = await tx.toolRental.findUnique({
      where: { id },
      include: { equipment: true, deposit: true, inspections: { where: { stage: 'CHECKOUT' }, take: 1 } },
    });
    const checkoutInsp = rental.inspections?.[0] || null;

    if (actualReturnAt < new Date(rental.checkedOutAt)) {
      throw errors.unprocessable(
        'Actual return date cannot be earlier than checkout date.',
        'INVALID_RETURN_DATE'
      );
    }

    if (payload.approveForReuse && ['DAMAGED', 'UNUSABLE'].includes(payload.conditionGrade)) {
      throw errors.unprocessable(
        `Tools graded ${payload.conditionGrade} cannot be approved for immediate reuse.`,
        'UNSAFE_TOOL_REUSE'
      );
    }

    // Do not accept unverified client previouslyPaidAmount unless caller is Finance/Admin
    if (
      Number(payload.previouslyPaidAmount || 0) > 0 &&
      user?.role !== 'SUPER_ADMIN' &&
      user?.role !== 'ACCOUNTANT'
    ) {
      throw errors.forbidden(
        'previouslyPaidAmount can only be recorded by ACCOUNTANT or SUPER_ADMIN after payment verification.',
        'UNVERIFIED_PRIOR_PAYMENT'
      );
    }

    // Phase 2 §7: Damage charges require authorized approval
    if (Number(payload.approvedDamageCharge || 0) > 0 && payload.damageApproved !== true) {
      throw errors.unprocessable(
        'Damage charges require authorized approval before settling the deposit.',
        'DAMAGE_APPROVAL_REQUIRED'
      );
    }

    const lateDays = Math.max(
      0,
      Math.ceil((startOfIstDay(actualReturnAt) - startOfIstDay(rental.expectedReturnAt)) / MS_PER_DAY)
    );

    const calc = calculateSettlementAmounts({
      plannedDays: rental.plannedDays,
      lateDays,
      dailyRate: toMoneyNumber(rental.dailyRateSnapshot),
      lateDailyRate: toMoneyNumber(rental.lateDailyRateSnapshot),
      securityDeposit: toMoneyNumber(rental.securityDepositAmount),
      approvedDamageCharge: payload.approvedDamageCharge || 0,
      previouslyPaidAmount: payload.previouslyPaidAmount || 0,
    });

    const isDamaged =
      payload.damageFound ||
      ['DAMAGED', 'NEEDS_REPAIR', 'UNUSABLE'].includes(payload.conditionGrade);

    // Damaged tool MUST NOT return to ACTIVE available inventory until approved
    const newCondition = isDamaged && !payload.approveForReuse ? 'UNDER_MAINTENANCE' : 'ACTIVE';

    await tx.toolInspection.create({
      data: {
        toolRentalId: rental.id,
        stage: 'RETURN',
        conditionGrade: payload.conditionGrade,
        conditionNotes: payload.conditionNotes || null,
        checklist: payload.checklist || {},
        preExistingDamage: checkoutInsp?.preExistingDamage || null,
        damageFound: isDamaged,
        damageAmount: toDecimal(calc.approvedDamageCharge),
        photoUrls: payload.photoUrls || [],
        inspectedById: user?.id || null,
        inspectedAt: actualReturnAt,
      },
    });

    // Refunds are NOT marked completed before Daksh Finance confirmation (Phase 2 §9)
    const refundStatus = calc.depositRefund > 0 ? 'PENDING_FINANCE' : 'NOT_REQUIRED';

    const updatedRental = await tx.toolRental.update({
      where: { id },
      data: {
        actualReturnAt,
        lateDays,
        lateRentalCharge: toDecimal(calc.lateRentalCharge),
        approvedDamageCharge: toDecimal(calc.approvedDamageCharge),
        totalPayableCharge: toDecimal(calc.totalPayableCharge),
        depositDeduction: toDecimal(calc.depositDeduction),
        depositRefund: toDecimal(calc.depositRefund),
        remainingDamageDue: toDecimal(calc.remainingDamageDue),
        previouslyPaidAmount: toDecimal(calc.previouslyPaidAmount),
        remainingRentalPayable: toDecimal(calc.remainingRentalPayable),
        refundStatus,
        damageApprovedById: calc.approvedDamageCharge > 0 ? user?.id || null : null,
        damageApprovedAt: calc.approvedDamageCharge > 0 ? new Date() : null,
        status: 'RETURNED',
        returnApprovedForUse: !isDamaged || Boolean(payload.approveForReuse),
        returnedByUserId: user?.id || null,
        notes: payload.notes ?? rental.notes,
      },
    });

    // Update physical tool condition
    await tx.equipment.update({
      where: { id: rental.equipmentId },
      data: { condition: newCondition },
    });

    // Keep deposit HELD with balanceHeld reflecting refundable amount until Finance confirms the refund!
    if (rental.deposit) {
      const heldBefore = roundMoney(rental.deposit.balanceHeld);
      const deductionDec = roundMoney(calc.depositDeduction);
      const refundDueDec = roundMoney(calc.depositRefund);

      let depositStatus = 'HELD';
      if (refundDueDec.eq(ZERO)) {
        depositStatus = deductionDec.gt(ZERO) ? 'FORFEITED' : heldBefore.eq(ZERO) ? 'REFUNDED' : 'HELD';
      }

      await tx.deposit.update({
        where: { id: rental.deposit.id },
        data: {
          amountDeducted: deductionDec,
          amountRefunded: ZERO, // Not refunded yet — Finance must confirm payout
          balanceHeld: refundDueDec,
          status: depositStatus,
        },
      });

      await tx.depositSettlement.create({
        data: {
          settlementCode: generateBusinessCode('DST'),
          depositId: rental.deposit.id,
          idempotencyKey,
          damageDeduction: deductionDec,
          refundAmount: ZERO,
          excessDamageBilled: roundMoney(calc.remainingDamageDue),
          settlementReference: payload.settlementReference || null,
          notes:
            payload.notes ||
            `Return settlement for ${rental.rentalCode}${refundDueDec.gt(ZERO) ? ` (refund ₹${refundDueDec.toFixed(2)} pending Finance confirmation)` : ''}`,
          settledById: user?.id || null,
        },
      });
    }

    return tx.toolRental.findUnique({
      where: { id: updatedRental.id },
      include: { equipment: true, deposit: { include: { settlements: true } }, inspections: true },
    });
  });

  await auditAdapter.recordAudit({
    user,
    action: 'TOOL_RETURNED_AND_SETTLED',
    entityType: 'ToolRental',
    entityId: id,
    afterData: {
      rentalCode: result.rentalCode,
      lateDays: result.lateDays,
      approvedDamageCharge: toMoneyNumber(result.approvedDamageCharge),
      depositRefund: toMoneyNumber(result.depositRefund),
      remainingDamageDue: toMoneyNumber(result.remainingDamageDue),
      equipmentCondition: result.equipment.condition,
    },
    req,
  });

  return result;
}

async function listOverdueRentals() {
  const now = new Date();
  const active = await prisma.toolRental.findMany({
    where: {
      status: { in: ['CHECKED_OUT', 'OVERDUE'] },
      expectedReturnAt: { lt: now },
    },
    include: { equipment: true, deposit: true },
    orderBy: { expectedReturnAt: 'asc' },
  });

  // Sync OVERDUE status in DB lazily so dashboards match accurately
  const idsToMark = active.filter((r) => r.status === 'CHECKED_OUT').map((r) => r.id);
  if (idsToMark.length) {
    await prisma.toolRental.updateMany({
      where: { id: { in: idsToMark } },
      data: { status: 'OVERDUE' },
    });
  }

  const nowDay = startOfIstDay(now);
  return active.map((r) => {
    const overdueDays = Math.max(1, Math.ceil((nowDay - startOfIstDay(r.expectedReturnAt)) / MS_PER_DAY));
    const estimatedLateCharges = Number((overdueDays * toMoneyNumber(r.lateDailyRateSnapshot)).toFixed(2));
    return {
      ...r,
      status: 'OVERDUE',
      overdueDays,
      estimatedLateCharges,
    };
  });
}

async function sendOverdueReminder(id, user, req) {
  const rental = await prisma.toolRental.findUnique({
    where: { id },
    include: { equipment: true },
  });
  if (!rental) throw errors.notFound('Tool rental not found');
  if (['RETURNED', 'LOST'].includes(rental.status)) {
    throw errors.unprocessable(
      `Cannot send overdue reminder for a ${rental.status} tool rental.`,
      'INVALID_RENTAL_STATUS'
    );
  }

  const nowDay = startOfIstDay(new Date());
  const overdueDays = Math.max(0, Math.ceil((nowDay - startOfIstDay(rental.expectedReturnAt)) / MS_PER_DAY));
  const estLate = Number((overdueDays * toMoneyNumber(rental.lateDailyRateSnapshot)).toFixed(2));

  const message = `नमस्ते ${rental.farmerNameSnapshot} जी, आपके पास धरती एग्री रेंटल्स का ${rental.equipment.name} (${rental.equipment.equipmentCode}) वापसी हेतु ${overdueDays} दिन विलंबित है। अनुमानित विलंब शुल्क: ₹${estLate}। कृपया शीघ्र लौटाएं।`;

  const ntf = await notificationAdapter.sendNotification({
    eventType: 'TOOL_RETURN_REMINDER',
    channel: 'WHATSAPP',
    language: 'hi',
    recipientType: 'FARMER',
    recipientId: rental.farmerId,
    recipientName: rental.farmerNameSnapshot,
    recipientAddress: rental.farmerPhoneSnapshot,
    message,
    sourceEntityType: 'ToolRental',
    sourceEntityId: rental.id,
    metadata: { overdueDays, estimatedLateCharge: estLate },
  });

  const updated = await prisma.toolRental.update({
    where: { id },
    data: { lastReminderAt: new Date(), followUpStatus: 'REMINDER_SENT' },
  });

  await auditAdapter.recordAudit({
    user,
    action: 'OVERDUE_REMINDER_SENT',
    entityType: 'ToolRental',
    entityId: id,
    afterData: { notificationCode: ntf.code, isSimulated: ntf.isSimulated, overdueDays },
    req,
  });

  return { rental: updated, notification: ntf };
}

async function updateFollowUp(id, payload, user, req) {
  const existing = await prisma.toolRental.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Tool rental not found');
  const updated = await prisma.toolRental.update({
    where: { id },
    data: {
      followUpStatus: payload.followUpStatus,
      followUpNotes: payload.followUpNotes ?? existing.followUpNotes,
    },
  });
  await auditAdapter.recordAudit({
    user,
    action: 'TOOL_FOLLOWUP_UPDATED',
    entityType: 'ToolRental',
    entityId: id,
    afterData: payload,
    req,
  });
  return updated;
}

async function listDeposits(query = {}) {
  const where = {};
  if (query.status) where.status = query.status;
  if (query.farmerId) where.farmerId = query.farmerId;

  const deposits = await prisma.deposit.findMany({
    where,
    orderBy: { collectedAt: 'desc' },
    include: {
      toolRental: { include: { equipment: true } },
      settlements: { orderBy: { settledAt: 'desc' } },
    },
  });

  const summary = deposits.reduce(
    (acc, d) => {
      acc.totalCollected += toMoneyNumber(d.amountCollected);
      acc.totalHeld += toMoneyNumber(d.balanceHeld);
      acc.totalDeducted += toMoneyNumber(d.amountDeducted);
      acc.totalRefunded += toMoneyNumber(d.amountRefunded);
      return acc;
    },
    { totalCollected: 0, totalHeld: 0, totalDeducted: 0, totalRefunded: 0 }
  );

  return { items: deposits, summary };
}

async function settleDeposit(depositId, payload, user, req) {
  const idempotencyKey =
    payload.idempotencyKey ||
    generateIdempotencyKey(
      'dep-settle',
      `${depositId}:${payload.damageDeduction}:${payload.refundAmount}:${Date.now()}:${crypto.randomBytes(4).toString('hex')}`
    );

  return prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw`
      SELECT id, "balanceHeld", "amountDeducted", "amountRefunded"
      FROM deposits WHERE id = ${depositId}::uuid FOR UPDATE
    `;
    if (!rows.length) throw errors.notFound('Deposit not found');

    const existingSettlement = await tx.depositSettlement.findUnique({ where: { idempotencyKey } });
    if (existingSettlement) {
      const dep = await tx.deposit.findUnique({ where: { id: depositId }, include: { settlements: true } });
      return { deposit: dep, settlement: existingSettlement, deduplicated: true };
    }

    const heldDec = roundMoney(rows[0].balanceHeld);
    const damageDec = roundMoney(payload.damageDeduction);
    const refundDec = roundMoney(payload.refundAmount);
    const totalSettledDec = roundMoney(damageDec.plus(refundDec));
    if (totalSettledDec.gt(heldDec)) {
      throw errors.unprocessable(
        `Deduction + refund (₹${totalSettledDec.toFixed(2)}) exceeds held deposit balance (₹${heldDec.toFixed(2)}).`
      );
    }

    const newBalanceDec = roundMoney(heldDec.minus(totalSettledDec));
    const newDeductedDec = roundMoney(toDecimal(rows[0].amountDeducted).plus(damageDec));
    const newRefundedDec = roundMoney(toDecimal(rows[0].amountRefunded).plus(refundDec));

    let status = 'HELD';
    if (newBalanceDec.eq(ZERO)) {
      if (newDeductedDec.gt(ZERO) && newRefundedDec.gt(ZERO)) status = 'PARTIALLY_REFUNDED';
      else if (newDeductedDec.gt(ZERO)) status = 'FORFEITED';
      else status = 'REFUNDED';
    } else if (newRefundedDec.gt(ZERO)) {
      status = 'PARTIALLY_REFUNDED';
    }

    const settlement = await tx.depositSettlement.create({
      data: {
        settlementCode: generateBusinessCode('DST'),
        depositId,
        idempotencyKey,
        damageDeduction: damageDec,
        refundAmount: refundDec,
        excessDamageBilled: roundMoney(payload.excessDamageBilled || 0),
        settlementReference: payload.settlementReference || null,
        notes: payload.notes || null,
        settledById: user?.id || null,
      },
    });

    const deposit = await tx.deposit.update({
      where: { id: depositId },
      data: {
        amountDeducted: newDeductedDec,
        amountRefunded: newRefundedDec,
        balanceHeld: newBalanceDec,
        status,
      },
      include: { settlements: true },
    });

    await auditAdapter.recordAudit({
      user,
      action: 'DEPOSIT_SETTLED',
      entityType: 'Deposit',
      entityId: depositId,
      afterData: {
        damageDeduction: Number(damageDec.toFixed(2)),
        refundAmount: Number(refundDec.toFixed(2)),
        balanceHeld: Number(newBalanceDec.toFixed(2)),
        status,
      },
      req,
      tx,
    });

    return { deposit, settlement, deduplicated: false };
  });
}


async function confirmDepositRefund(depositId, { refundReference, notes } = {}, user, req) {
  const dep = await prisma.deposit.findUnique({ where: { id: depositId }, include: { toolRental: true } });
  if (!dep) throw errors.notFound('Deposit not found');

  const updatedRental = await prisma.toolRental.update({
    where: { id: dep.toolRentalId },
    data: {
      refundStatus: 'CONFIRMED',
      refundConfirmedAt: new Date(),
      notes: notes ? `${dep.toolRental.notes ? dep.toolRental.notes + ' | ' : ''}Refund confirmed: ${notes}` : dep.toolRental.notes,
    },
  });

  if (refundReference) {
    await prisma.depositSettlement.updateMany({
      where: { depositId },
      data: { settlementReference: refundReference },
    });
  }

  await auditAdapter.recordAudit({
    user,
    action: 'DEPOSIT_REFUND_CONFIRMED',
    entityType: 'Deposit',
    entityId: depositId,
    afterData: { refundReference: refundReference || null, refundStatus: 'CONFIRMED' },
    req,
  });

  return { deposit: dep, toolRental: updatedRental };
}

export {
  calculateSettlementAmounts,
  getChecklistTemplateForType,
  listTools,
  listToolRentals,
  getToolRentalById,
  checkoutTool,
  returnTool,
  listOverdueRentals,
  sendOverdueReminder,
  updateFollowUp,
  listDeposits,
  settleDeposit,
  confirmDepositRefund,
};

