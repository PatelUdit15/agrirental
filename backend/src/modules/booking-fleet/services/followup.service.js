/**
 * Linked Straw Reaper Follow-Up Service — Owner: Udit
 * After verified Combine Harvester completion:
 * - Reuses farmer & field details
 * - Uses ACTUAL harvested acreage
 * - Resolves configured pricing (NEVER invents an unconfigured price!)
 * - Prevents duplicate follow-up bookings via unique(sourceBookingId, linkType)
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/prisma.js';
import { generateRefCode } from '../../../shared/refCode.js';
import { AppError } from '../../../shared/apiResponse.js';
import { notificationAdapter } from '../../../adapters/daksh.notification.adapter.js';
import { pricingService } from './pricing.service.js';
import { schedulingService } from './scheduling.service.js';

export const followupService = {
  async createStrawReaperFollowUp({ sourceBookingId, actualHarvestedAcres }, user) {
    // Duplicate prevention
    const existingLink = await prisma.linkedBooking.findUnique({
      where: {
        sourceBookingId_linkType: {
          sourceBookingId,
          linkType: 'STRAW_REAPER_AFTER_HARVEST',
        },
      },
      include: { sourceBooking: true, childBooking: true },
    });
    if (existingLink) {
      return { linkedBooking: existingLink, alreadyExists: true };
    }

    const source = await prisma.booking.findUnique({
      where: { id: sourceBookingId },
      include: { farmer: true, field: { include: { village: true } }, groupBooking: true },
    });
    if (!source) throw new AppError(404, 'SOURCE_BOOKING_NOT_FOUND', 'Source harvesting booking not found.');

    const strawService = await prisma.rentalService.findUnique({
      where: { code: 'SVC-STRAW-REAPER' },
      include: { requiredResources: true },
    });
    if (!strawService) {
      throw new AppError(404, 'SERVICE_NOT_FOUND', 'Straw Reaper rental service is not registered.');
    }

    const acres = new Prisma.Decimal(actualHarvestedAcres);
    const desiredStart = new Date((source.actualCompletedAt || new Date()).getTime() + 24 * 60 * 60 * 1000);
    const durationMins = await pricingService.estimateDurationMinutes(strawService, acres);
    const desiredEnd = new Date(desiredStart.getTime() + durationMins * 60000);

    const rateInfo = await pricingService.resolveRate({
      serviceId: strawService.id,
      groupId: source.groupBooking?.farmerGroupId || null,
      farmerId: source.farmerId,
      effectiveDate: desiredStart,
    });

    const availability = await schedulingService.findFeasibleResources({
      service: strawService,
      field: source.field,
      requestedStart: desiredStart,
      requestedEnd: desiredEnd,
    });

    const linkedStatus = !rateInfo.isConfigured
      ? 'PENDING_RATE'
      : availability.available
      ? 'PENDING'
      : 'WAITLISTED';

    const reason = !rateInfo.isConfigured
      ? 'Straw Reaper rate is not yet configured. Configure rate before confirming this linked booking.'
      : availability.available
      ? 'Resources available for follow-up straw reaping.'
      : availability.conflicts.join(' ');

    const created = await prisma.$transaction(async (tx) => {
      const child = await tx.booking.create({
        data: {
          code: generateRefCode('BKG'),
          bookingType: 'FOLLOW_UP',
          status: linkedStatus === 'WAITLISTED' ? 'WAITLISTED' : 'PENDING',
          farmerId: source.farmerId,
          fieldId: source.fieldId,
          serviceId: strawService.id,
          estimatedQuantity: acres,
          estimatedDurationMins: durationMins,
          setupMinutes: strawService.defaultSetupMinutes,
          requestedStart: desiredStart,
          requestedEnd: desiredEnd,
          notes: `Linked follow-up from harvest booking ${source.code} (${acres.toString()} actual acres).`,
          createdByUserId: user?.id || null,
        },
      });

      const queueMax = await tx.bookingQueue.aggregate({ _max: { queuePosition: true } });
      await tx.bookingQueue.create({
        data: {
          bookingId: child.id,
          originalRequestAt: child.originalRequestAt,
          queuePosition: (queueMax._max.queuePosition || 0) + 1,
          status: linkedStatus === 'WAITLISTED' ? 'WAITLISTED' : 'QUEUED',
          waitlistReason: linkedStatus === 'PENDING_RATE' ? reason : null,
        },
      });

      const link = await tx.linkedBooking.create({
        data: {
          code: generateRefCode('LKB'),
          sourceBookingId: source.id,
          childBookingId: child.id,
          linkType: 'STRAW_REAPER_AFTER_HARVEST',
          actualHarvestedAcres: acres,
          status: linkedStatus,
          reason,
        },
        include: { sourceBooking: true, childBooking: { include: { farmer: true, field: true, service: true } } },
      });

      await notificationAdapter.send(tx, {
        recipientType: 'FARMER',
        recipientId: source.farmer.id,
        recipientName: source.farmer.fullName,
        recipientAddress: source.farmer.phone,
        channel: source.farmer.communicationPreference === 'WHATSAPP' ? 'WHATSAPP' : 'SMS',
        template: 'STRAW_REAPER_FOLLOWUP_CREATED',
        message: `Follow-up straw reaper request ${link.code} created for ${acres.toString()} harvested acres.`,
        sourceEntityType: 'LinkedBooking',
        sourceEntityId: link.id,
        createdById: user?.id || null,
      });

      return link;
    });

    return { linkedBooking: created, alreadyExists: false };
  },
};

