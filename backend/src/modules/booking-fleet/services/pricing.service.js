/**
 * Pricing Service — Owner: Udit
 * Exposed contract for Daksh (Finance/Billing) and Rohit (Inventory/Equipment).
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../../config/prisma.js';
import { AppError } from '../../../shared/apiResponse.js';

export const pricingService = {
  async resolveRate({ serviceId, groupId = null, farmerId = null, effectiveDate = new Date() }, client = prisma) {
    const service = await client.rentalService.findUnique({
      where: { id: serviceId },
      include: { requiredResources: true },
    });
    if (!service || !service.isActive) {
      throw new AppError(404, 'SERVICE_NOT_FOUND', 'Rental service not found or inactive.');
    }

    // Resolve groupId from farmer membership if not explicitly supplied
    let resolvedGroupId = groupId;
    if (!resolvedGroupId && farmerId) {
      const membership = await client.farmerGroupMember.findFirst({
        where: { farmerId, isActive: true, group: { isActive: true } },
        orderBy: { joinedAt: 'asc' },
      });
      if (membership) resolvedGroupId = membership.groupId;
    }

    // Check active negotiated group rate first
    if (resolvedGroupId) {
      const groupRate = await client.groupRate.findFirst({
        where: {
          groupId: resolvedGroupId,
          serviceId,
          isActive: true,
          effectiveFrom: { lte: effectiveDate },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: effectiveDate } }],
        },
        include: { group: { select: { id: true, code: true, name: true } } },
        orderBy: { effectiveFrom: 'desc' },
      });

      if (groupRate) {
        return {
          serviceId: service.id,
          serviceCode: service.code,
          serviceName: service.name,
          billingUnit: groupRate.billingUnit,
          appliedRate: groupRate.agreedRate.toString(),
          rateSource: 'GROUP_AGREEMENT',
          groupRateId: groupRate.id,
          group: groupRate.group,
          includesOperator: service.includesOperator,
          includesFuel: service.includesFuel,
          defaultDepositAmount: service.defaultDepositAmount?.toString() || null,
          isConfigured: true,
        };
      }
    }

    // Fall back to standard rate — NEVER invent an unconfigured rate (e.g., Straw Reaper)
    if (!service.isRateConfigured || service.standardRate === null) {
      return {
        serviceId: service.id,
        serviceCode: service.code,
        serviceName: service.name,
        billingUnit: service.billingUnit,
        appliedRate: null,
        rateSource: 'UNCONFIGURED',
        groupRateId: null,
        group: null,
        includesOperator: service.includesOperator,
        includesFuel: service.includesFuel,
        defaultDepositAmount: service.defaultDepositAmount?.toString() || null,
        isConfigured: false,
      };
    }

    return {
      serviceId: service.id,
      serviceCode: service.code,
      serviceName: service.name,
      billingUnit: service.billingUnit,
      appliedRate: service.standardRate.toString(),
      rateSource: 'STANDARD',
      groupRateId: null,
      group: null,
      includesOperator: service.includesOperator,
      includesFuel: service.includesFuel,
      defaultDepositAmount: service.defaultDepositAmount?.toString() || null,
      isConfigured: true,
    };
  },

  calculateEstimatedAmount(appliedRate, estimatedQuantity) {
    if (appliedRate === null || appliedRate === undefined) return null;
    const rate = new Prisma.Decimal(appliedRate);
    const qty = new Prisma.Decimal(estimatedQuantity);
    return rate.mul(qty).toDecimalPlaces(2);
  },

  async estimateDurationMinutes(service, estimatedQuantity) {
    if (service.billingUnit === 'PER_HOUR') {
      return Math.max(30, Math.ceil(Number(estimatedQuantity) * 60));
    }
    if (service.billingUnit === 'PER_DAY') {
      return Math.max(60, Math.ceil(Number(estimatedQuantity) * 8 * 60));
    }
    // PER_ACRE using service productivityPerHour
    const prod = service.productivityPerHour ? Number(service.productivityPerHour) : 1.0;
    const hours = Number(estimatedQuantity) / Math.max(0.1, prod);
    return Math.max(30, Math.ceil(hours * 60));
  },
};

