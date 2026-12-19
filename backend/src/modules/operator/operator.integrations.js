import { prisma } from '../../config/db.js';
import { sendNotification } from '../notifications/notifications.service.js';
import * as rohitFuelService from '../inventory-maintenance/fuel.service.js';
import * as rohitMaintenanceService from '../inventory-maintenance/maintenance.service.js';
import * as rohitEquipmentService from '../inventory-maintenance/equipment.service.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val) {
  return typeof val === 'string' && UUID_REGEX.test(val);
}

/**
 * Resolves live equipment record from Rohit's `equipment` table by UUID or equipmentCode.
 */
export async function fetchRohitEquipment(equipmentIdOrCode) {
  if (!equipmentIdOrCode) return null;
  try {
    const eq = isUuid(equipmentIdOrCode)
      ? await prisma.equipment.findUnique({
          where: { id: equipmentIdOrCode },
          include: {
            equipmentType: true,
            breakdownReports: {
              where: { resolvedAt: null },
              include: { repairTask: true },
              orderBy: { reportedAt: 'desc' },
              take: 3,
            },
          },
        })
      : await prisma.equipment.findFirst({
          where: { equipmentCode: equipmentIdOrCode },
          include: {
            equipmentType: true,
            breakdownReports: {
              where: { resolvedAt: null },
              include: { repairTask: true },
              orderBy: { reportedAt: 'desc' },
              take: 3,
            },
          },
        });
    return eq;
  } catch (err) {
    console.warn('Rohit equipment lookup warning:', err.message);
    return null;
  }
}

/**
 * Compares operator-entered meter reading with Rohit's authoritative equipment meter record.
 */
export async function fetchRohitEquipmentMeter(equipmentIdOrCode) {
  const eq = await fetchRohitEquipment(equipmentIdOrCode);
  if (!eq) {
    return {
      source: 'ROHIT_EQUIPMENT_UNMATCHED',
      connected: false,
      equipmentUuid: null,
      condition: null,
      authoritativeReading: null,
      note: `Equipment "${equipmentIdOrCode}" not found in Rohit equipment master (may be a seeded demo code).`,
    };
  }
  return {
    source: 'LIVE_ROHIT_EQUIPMENT',
    connected: true,
    equipmentUuid: eq.id,
    equipmentCode: eq.equipmentCode,
    condition: eq.condition,
    authoritativeReading: eq.currentEngineHours != null ? Number(eq.currentEngineHours) : null,
    openBreakdowns: eq.breakdownReports || [],
    note: `Matched live Rohit equipment ${eq.equipmentCode} (${eq.condition}, meter: ${eq.currentEngineHours} hrs).`,
  };
}

/**
 * Pushes validated job meter reading to Rohit's authoritative equipmentService.recordMeterReading.
 * Idempotent per (sourceJobId, equipmentId).
 */
export async function pushMeterReadingToRohit({ equipmentIdOrCode, newHours, sourceJobId, user, req }) {
  const eq = await fetchRohitEquipment(equipmentIdOrCode);
  if (!eq) {
    return {
      synced: false,
      mode: 'UNMATCHED_EQUIPMENT',
      reason: `Equipment "${equipmentIdOrCode}" not mapped to live Rohit UUID.`,
    };
  }
  try {
    const res = await rohitEquipmentService.recordMeterReading(
      eq.id,
      {
        newHours: Number(newHours),
        source: 'JOB_COMPLETION',
        sourceJobId,
        idempotencyKey: `job-meter:${sourceJobId}:${eq.id}`,
        notes: `Verified job completion reading from job ${sourceJobId}`,
      },
      user,
      req
    );
    return {
      synced: true,
      mode: 'LIVE_ROHIT_SERVICE',
      equipmentId: eq.id,
      equipmentCode: eq.equipmentCode,
      deduplicated: Boolean(res?.deduplicated),
      newEngineHours: Number(res?.equipment?.currentEngineHours ?? newHours),
    };
  } catch (err) {
    return {
      synced: false,
      mode: 'ROHIT_METER_REJECTED',
      equipmentId: eq.id,
      reason: err.message,
    };
  }
}

/**
 * Submits diesel entry through Rohit's real fuel.service.js (no duplicate FuelLog model!).
 * Falls back cleanly with an honest adapter label only when equipmentId isn't in Rohit's table.
 */
export async function submitFuelToRohitAdapter({ job, data, user, req }) {
  const eq = await fetchRohitEquipment(data.equipmentId);
  const idempotencyKey =
    data.idempotencyKey ||
    (data.receiptReference
      ? `op-fuel:${job.id}:${data.equipmentId}:${data.receiptReference}`
      : undefined);

  if (eq) {
    const result = await rohitFuelService.createFuelLog(
      {
        idempotencyKey,
        equipmentId: eq.id,
        jobId: job.id,
        operatorId: job.operatorId,
        operatorName: job.operatorNameSnapshot,
        litres: Number(data.liters),
        unitPrice: Number(data.pricePerLiter),
        meterReadingAtFill: data.engineReading != null ? Number(data.engineReading) : undefined,
        filledAt: data.filledAt || new Date().toISOString(),
        fuelStation: data.fuelStation || null,
        receiptReference: data.receiptReference || null,
        receiptUrl: data.receiptUrl || null,
        approvalStatus: 'APPROVED',
        source: 'OPERATOR_PORTAL',
        notes: data.notes || `Submitted by operator on job ${job.jobNumber}`,
      },
      user,
      req
    );

    const fl = result.fuelLog;
    return {
      adapterMode: 'LIVE_ROHIT_SERVICE',
      deduplicated: Boolean(result.deduplicated),
      externalRecordId: fl.id,
      fuelLogCode: fl.fuelLogCode,
      equipmentId: eq.id,
      equipmentCode: eq.equipmentCode,
      jobId: job.id,
      jobNumber: job.jobNumber,
      liters: Number(fl.litres).toFixed(3),
      pricePerLiter: Number(fl.unitPrice).toFixed(2),
      totalCost: Number(fl.totalCost).toFixed(2),
      approvalStatus: fl.approvalStatus,
      status: fl.status,
      filledAt: fl.filledAt,
      message: result.deduplicated
        ? `Duplicate fuel submission prevented (existing ${fl.fuelLogCode}).`
        : `Recorded in Rohit fuel_logs (${fl.fuelLogCode}) and synced to Finance.`,
    };
  }

  // Fallback only for non-UUID seeded demo equipment not present in Rohit's table
  const computedTotal = Number((Number(data.liters) * Number(data.pricePerLiter)).toFixed(2));
  return {
    adapterMode: 'SIMULATED_UNMATCHED_EQUIPMENT',
    deduplicated: false,
    externalRecordId: `ADAPTER-FUEL-${Date.now()}`,
    equipmentId: data.equipmentId,
    jobId: job.id,
    jobNumber: job.jobNumber,
    liters: Number(data.liters).toFixed(3),
    pricePerLiter: Number(data.pricePerLiter).toFixed(2),
    totalCost: computedTotal.toFixed(2),
    approvalStatus: 'PENDING_MAPPING',
    filledAt: data.filledAt ? new Date(data.filledAt).toISOString() : new Date().toISOString(),
    message: `Equipment "${data.equipmentId}" is not matched in Rohit equipment table; simulated adapter recorded without creating a duplicate FuelLog row.`,
  };
}

/**
 * Lists real fuel logs from Rohit's `fuel_logs` table for a job or operator.
 */
export async function listFuelLogsForJob({ jobId, operatorId }) {
  try {
    const where = jobId ? { jobId } : operatorId ? { operatorId } : {};
    return await prisma.fuelLog.findMany({
      where,
      include: { equipment: { select: { id: true, equipmentCode: true, name: true } } },
      orderBy: { filledAt: 'desc' },
      take: 50,
    });
  } catch {
    return [];
  }
}

/**
 * Submits breakdown report through Rohit's real maintenance.service.js (creates BreakdownReport +
 * RepairTask, marks equipment BREAKDOWN, blocks scheduling, notifies Mechanic in Hindi!).
 */
export async function submitBreakdownToRohitAdapter({ job, data, user, req, tx }) {
  const eq = await fetchRohitEquipment(data.equipmentId);
  const idempotencyKey = data.idempotencyKey || `op-brk:${job.id}:${data.equipmentId}`;

  if (eq) {
    const result = await rohitMaintenanceService.reportBreakdown(
      {
        idempotencyKey,
        equipmentId: eq.id,
        activeJobId: job.id,
        reportedByOperatorId: job.operatorId,
        reportedByName: user?.name || job.operatorNameSnapshot,
        description: data.description,
        breakdownCategory: data.category,
        severity: data.severity || 'HIGH',
        meterReadingAtBreak: data.currentMeterReading != null ? Number(data.currentMeterReading) : undefined,
        locationText: data.locationText || `${job.villageNameSnapshot} — ${job.fieldNameSnapshot}`,
        photoUrls: data.photoUrl ? [data.photoUrl] : [],
      },
      user,
      req
    );

    const brk = result.breakdown;
    return {
      adapterMode: 'LIVE_ROHIT_SERVICE',
      deduplicated: Boolean(result.deduplicated),
      externalRecordId: brk.id,
      breakdownCode: brk.breakdownCode,
      repairStatus: brk.repairTask?.status || 'REPORTED',
      equipmentId: eq.id,
      equipmentCode: eq.equipmentCode,
      jobId: job.id,
      bookingId: job.bookingId,
      reportedAt: brk.reportedAt,
    };
  }

  // Fallback for unmatched seeded equipment: notify Mechanic & Fleet Manager honestly
  await sendNotification({
    tx,
    req,
    data: {
      eventType: 'BREAKDOWN_ALERT',
      channel: 'IN_APP',
      language: 'hi',
      recipientType: 'MECHANIC_AND_FLEET',
      recipientName: 'Mechanic & Fleet Manager',
      subject: `Machine Breakdown: ${data.equipmentCodeSnapshot || data.equipmentId} (${job.jobNumber})`,
      message: `मशीन ${data.equipmentCodeSnapshot || data.equipmentId} में खराबी (${data.category}, ${data.severity}) आई है। कार्य ${job.jobNumber} (${job.farmerNameSnapshot}) बाधित हुआ है। विवरण: ${data.description}`,
      triggerModule: 'OPERATOR',
      sourceEntityType: 'Job',
      sourceEntityId: job.id,
    },
  });

  return {
    adapterMode: 'SIMULATED_UNMATCHED_EQUIPMENT',
    deduplicated: false,
    externalRecordId: `ADAPTER-BRK-${Date.now()}`,
    repairStatus: 'REPORTED',
    equipmentId: data.equipmentId,
    jobId: job.id,
    bookingId: job.bookingId,
    reportedAt: new Date().toISOString(),
  };
}

/**
 * Lists real breakdown reports + repair task statuses from Rohit's tables.
 */
export async function listBreakdownsForJob({ jobId, operatorId }) {
  try {
    const where = jobId ? { activeJobId: jobId } : operatorId ? { reportedByOperatorId: operatorId } : {};
    return await prisma.breakdownReport.findMany({
      where,
      include: {
        equipment: { select: { id: true, equipmentCode: true, name: true, condition: true } },
        repairTask: true,
      },
      orderBy: { reportedAt: 'desc' },
      take: 50,
    });
  } catch {
    return [];
  }
}

/**
 * Notifies Udit's operations module when job status changes affect booking availability.
 */
export async function notifyUditBookingImpact({ job, fromStatus, toStatus, reason }) {
  if (isUuid(job.bookingId)) {
    try {
      const booking = await prisma.booking.findUnique({ where: { id: job.bookingId } });
      if (booking) {
        let nextBookingStatus = null;
        if (toStatus === 'COMPLETED') nextBookingStatus = 'COMPLETED';
        else if (toStatus === 'INTERRUPTED') nextBookingStatus = 'RESCHEDULE_REQUIRED';
        else if (toStatus === 'IN_PROGRESS') nextBookingStatus = 'IN_PROGRESS';

        if (nextBookingStatus && !['COMPLETED', 'CANCELLED'].includes(booking.status)) {
          await prisma.booking.update({
            where: { id: booking.id },
            data: {
              status: nextBookingStatus,
              ...(nextBookingStatus === 'COMPLETED' ? { actualCompletedAt: new Date() } : {}),
            },
          });
        }
        return {
          adapterMode: 'LIVE_UDIT_BOOKING_TABLE',
          bookingId: job.bookingId,
          bookingStatusUpdated: nextBookingStatus,
          jobId: job.id,
          fromStatus,
          toStatus,
          reason: reason || null,
          notifiedAt: new Date().toISOString(),
        };
      }
    } catch (err) {
      return {
        adapterMode: 'UDIT_BOOKING_UPDATE_FAILED',
        error: err.message,
        bookingId: job.bookingId,
        jobId: job.id,
      };
    }
  }

  return {
    adapterMode: 'UDIT_BOOKING_EVENT_HOOK',
    bookingId: job.bookingId,
    bookingRef: job.bookingRef,
    jobId: job.id,
    jobNumber: job.jobNumber,
    fromStatus,
    toStatus,
    reason: reason || null,
    notifiedAt: new Date().toISOString(),
  };
}

/**
 * Triggers Udit's linked straw reaper booking request after verified Combine Harvester completion.
 */
export async function triggerStrawReaperFollowUp({ job, actualHarvestedAcres, user }) {
  if (job.rentalServiceCode !== 'COMBINE_HARVESTER') {
    return { eligible: false, triggered: false, reason: 'Not a Combine Harvester job' };
  }
  if (!isUuid(job.bookingId)) {
    return {
      eligible: true,
      triggered: false,
      mode: 'SEEDED_BOOKING_ID',
      reason: 'Seeded non-UUID bookingId; linked straw reaper booking requires a live Udit booking UUID.',
    };
  }
  try {
    const { followupService: uditFollowupService } = await import(
      '../booking-fleet/services/followup.service.js'
    );
    const res = await uditFollowupService.createStrawReaperFollowUp(
      { sourceBookingId: job.bookingId, actualHarvestedAcres: Number(actualHarvestedAcres) },
      user
    );
    return {
      eligible: true,
      triggered: true,
      mode: 'LIVE_UDIT_FOLLOWUP_SERVICE',
      alreadyExists: Boolean(res?.alreadyExists),
      linkedBookingId: res?.linkedBooking?.id || null,
    };
  } catch (err) {
    return {
      eligible: true,
      triggered: false,
      mode: 'UDIT_FOLLOWUP_FAILED',
      reason: err.message,
    };
  }
}

/**
 * Fetches operator's payroll status directly from Daksh's PayrollItem table.
 */
export async function fetchOperatorPayrollSummary(operatorId) {
  return prisma.payrollItem.findMany({
    where: { operatorId },
    include: {
      payroll: {
        select: {
          id: true,
          payrollNumber: true,
          periodLabel: true,
          periodStart: true,
          periodEnd: true,
          status: true,
          paidAt: true,
        },
      },
    },
    orderBy: { createdAt: 'desc' },
    take: 25,
  });
}
