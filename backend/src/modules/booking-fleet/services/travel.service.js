import { prisma } from '../../../config/prisma.js';
import { env } from '../../../config/env.js';

export const travelService = {
  async getTravelDuration(originVillageId, destinationVillageId, client = prisma) {
    if (!originVillageId || !destinationVillageId || originVillageId === destinationVillageId) {
      return { durationMinutes: 0, isFallback: false, requiresConfirmation: false };
    }

    const row = await client.villageTravelTime.findUnique({
      where: {
        originVillageId_destinationVillageId: { originVillageId, destinationVillageId },
      },
    });

    if (row) {
      return {
        durationMinutes: row.durationMinutes,
        distanceKm: row.distanceKm?.toString() || null,
        isFallback: false,
        requiresConfirmation: !row.isConfirmed,
      };
    }

    // Conservative fallback for unconfigured village pairs
    return {
      durationMinutes: env.defaultTravelFallbackMinutes,
      distanceKm: null,
      isFallback: true,
      requiresConfirmation: true,
    };
  },
};

