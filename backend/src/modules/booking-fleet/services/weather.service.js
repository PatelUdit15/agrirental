import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/prisma.js';
import { generateRefCode } from '../../../shared/refCode.js';
import { recordAuditLog } from '../../../shared/audit.js';
import { notificationAdapter } from '../../../adapters/daksh.notification.adapter.js';
import { schedulingService } from './scheduling.service.js';

function classifyImpact(rainfallMm, thresholdMm) {
  const rain = Number(rainfallMm);
  const thr = Number(thresholdMm);
  if (rain <= 0) return 'NONE';
  if (rain >= thr) return 'SEVERE';
  if (rain >= thr * 0.5) return 'MODERATE';
  return 'LOW';
}

export const weatherService = {
  async recordWeather(payload, user) {
    const rainfallMm = new Prisma.Decimal(payload.rainfallMm);
    const thresholdMm = new Prisma.Decimal(payload.thresholdMm ?? 100);
    const impactLevel = payload.impactLevel || classifyImpact(rainfallMm, thresholdMm);

    const record = await prisma.$transaction(async (tx) => {
      const created = await tx.weatherRecord.create({
        data: {
          code: generateRefCode('WTH'),
          villageId: payload.villageId,
          recordedDate: payload.recordedDate ? new Date(payload.recordedDate) : new Date(),
          rainfallMm,
          thresholdMm,
          cropType: payload.cropType || null,
          condition: payload.condition || (impactLevel === 'SEVERE' ? 'HEAVY_RAIN' : 'RAIN'),
          impactLevel,
          affectedFrom: payload.affectedFrom ? new Date(payload.affectedFrom) : null,
          affectedTo: payload.affectedTo ? new Date(payload.affectedTo) : null,
          notes: payload.notes || null,
          recordedByUserId: user?.id || null,
        },
        include: { village: true },
      });

      await recordAuditLog(tx, {
        user,
        action: 'WEATHER_RECORD_CREATED',
        entityType: 'WeatherRecord',
        entityId: created.id,
        after: { code: created.code, rainfallMm: rainfallMm.toString(), thresholdMm: thresholdMm.toString(), impactLevel },
      });
      return created;
    });

    const affectedBookings =
      impactLevel === 'SEVERE' || impactLevel === 'MODERATE'
        ? await this.findAffectedBookings(record)
        : [];

    return { record, affectedBookings };
  },

  async findAffectedBookings(record) {
    const start = record.affectedFrom || record.recordedDate;
    const end = record.affectedTo || new Date(start.getTime() + 24 * 60 * 60 * 1000);

    const bookings = await prisma.booking.findMany({
      where: {
        field: {
          villageId: record.villageId,
          ...(record.cropType ? { cropType: { equals: record.cropType, mode: 'insensitive' } } : {}),
        },
        status: { in: ['PENDING', 'CONFIRMED', 'WAITLISTED', 'RESCHEDULE_REQUIRED'] },
        requestedStart: { lt: end },
        requestedEnd: { gt: start },
      },
      include: {
        farmer: true,
        field: { include: { village: true } },
        service: { include: { requiredResources: true } },
        queueEntry: true,
        rateSnapshot: true,
      },
      orderBy: [{ originalRequestAt: 'asc' }],
    });

    return bookings;
  },

  async flagBookingsForWeatherReschedule(weatherRecordId, user) {
    const record = await prisma.weatherRecord.findUnique({
      where: { id: weatherRecordId },
      include: { village: true },
    });
    if (!record) return { flaggedCount: 0, bookings: [] };

    const affected = await this.findAffectedBookings(record);
    const results = [];

    for (const b of affected) {
      const alternatives = await schedulingService.suggestAlternativeSlots({
        service: b.service,
        field: b.field,
        requestedStart: record.affectedTo || b.requestedEnd,
        durationMinutes: b.estimatedDurationMins,
        excludeBookingId: b.id,
        maxSlots: 3,
      });

      await prisma.$transaction(async (tx) => {
        // Release obsolete allocation while preserving originalRequestAt & rateSnapshot!
        await tx.resourceAllocation.updateMany({
          where: { bookingId: b.id, status: 'ACTIVE' },
          data: { status: 'RELEASED' },
        });
        await tx.booking.update({
          where: { id: b.id },
          data: { status: 'RESCHEDULE_REQUIRED' },
        });
        await tx.rescheduleHistory.create({
          data: {
            bookingId: b.id,
            trigger: 'WEATHER',
            previousStart: b.requestedStart,
            previousEnd: b.requestedEnd,
            preservedPriority: true,
            preservedRate: true,
            referenceId: record.id,
            reason: `Weather impact (${record.rainfallMm} mm vs ${record.thresholdMm} mm threshold) in ${record.village.name}`,
            performedByUserId: user?.id || null,
          },
        });
        await notificationAdapter.send(tx, {
          recipientType: 'FARMER',
          recipientId: b.farmer.id,
          recipientName: b.farmer.fullName,
          recipientAddress: b.farmer.phone,
          channel: b.farmer.communicationPreference === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
          template: 'WEATHER_RESCHEDULE_REQUIRED',
          message: `Booking ${b.code} requires rescheduling due to weather (${record.rainfallMm} mm rain in ${record.village.name}). Your queue priority and agreed rate are preserved.`,
          sourceEntityType: 'Booking',
          sourceEntityId: b.id,
          createdById: user?.id || null,
        });
      });

      results.push({ bookingId: b.id, bookingCode: b.code, alternatives });
    }

    return { flaggedCount: results.length, bookings: results };
  },
};

