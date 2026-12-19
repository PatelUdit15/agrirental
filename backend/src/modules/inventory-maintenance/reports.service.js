import { prisma } from '../../config/db.js';
import { moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { getIstDateParts, istMidnightToUtc } from '../../shared/dates.js';
import { computeMaintenanceStatus } from './equipment.service.js';
import * as schedulingAdapter from './adapters/schedulingAdapter.js';
import { getFuelSummaryByGroup } from './fuel.service.js';

function getDateRangeFilter(query = {}) {
  const { period, from, to } = query;
  const now = new Date();
  if (from || to) {
    return {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(to) } : {}),
    };
  }
  const parts = getIstDateParts(now);
  const todayStart = istMidnightToUtc(parts.year, parts.month, parts.day);
  if (period === 'today') return { gte: todayStart };
  if (period === 'week') {
    const diffToMonday = parts.dayOfWeek === 0 ? 6 : parts.dayOfWeek - 1;
    return { gte: new Date(todayStart.getTime() - diffToMonday * 24 * 60 * 60 * 1000) };
  }
  if (period === 'month') return { gte: istMidnightToUtc(parts.year, parts.month, 1) };
  if (period === 'season') return { gte: new Date(todayStart.getTime() - 180 * 24 * 60 * 60 * 1000) };
  return null;
}

async function getSeasonalReadiness(season = 'kharif') {
  const [equipment, schedules, openRepairs, waitingParts, spareParts, pendingPos] = await Promise.all([
    prisma.equipment.findMany({
      where: { isActive: true, condition: { not: 'RETIRED' } },
      include: { equipmentType: true },
      orderBy: { equipmentCode: 'asc' },
    }),
    prisma.maintenanceSchedule.findMany({ where: { isActive: true }, include: { equipment: true } }),
    prisma.repairTask.findMany({
      where: { status: { not: 'CLOSED' } },
      include: { breakdownReport: { include: { equipment: true } } },
    }),
    prisma.repairTask.findMany({
      where: { status: 'WAITING_FOR_PARTS' },
      include: { breakdownReport: { include: { equipment: true } } },
    }),
    prisma.sparePart.findMany({ where: { isActive: true }, include: { supplier: true } }),
    prisma.purchaseOrder.findMany({
      where: { status: { in: ['ORDERED', 'PARTIALLY_RECEIVED'] } },
      include: { supplier: true, items: { include: { sparePart: true } } },
    }),
  ]);

  const computedScheds = schedules.map((s) => ({
    ...s,
    ...computeMaintenanceStatus(s.equipment.currentEngineHours, s.lastServiceHours, s.intervalHours, s.upcomingThreshold),
  }));
  const overdueEquipmentIds = new Set(
    computedScheds.filter((s) => s.status === 'OVERDUE' || s.status === 'DUE').map((s) => s.equipmentId)
  );
  const readyEquipment = equipment.filter((e) => e.condition === 'ACTIVE' && !overdueEquipmentIds.has(e.id));
  const criticalShortages = spareParts.filter((p) => toMoneyNumber(p.currentStock) <= toMoneyNumber(p.minStock));
  const readinessScore = equipment.length ? Math.round((readyEquipment.length / equipment.length) * 100) : 0;

  return {
    season,
    snapshotAt: new Date().toISOString(),
    formula: 'readinessScore = round((readyActiveAndNotOverdue / totalNonRetiredEquipment) * 100)',
    readinessScore,
    summary: {
      totalOperationalFleet: equipment.length,
      readyForSeason: readyEquipment.length,
      upcomingMaintenance: computedScheds.filter((s) => s.status === 'UPCOMING').length,
      overdueMaintenance: computedScheds.filter((s) => s.status === 'OVERDUE' || s.status === 'DUE').length,
      brokenEquipment: equipment.filter((e) => e.condition === 'BREAKDOWN').length,
      underMaintenance: equipment.filter((e) => e.condition === 'UNDER_MAINTENANCE').length,
      pendingRepairs: openRepairs.length,
      repairsWaitingForParts: waitingParts.length,
      criticalSpareShortages: criticalShortages.length,
      pendingPurchaseOrders: pendingPos.length,
    },
    overdueMaintenanceItems: computedScheds
      .filter((s) => s.status === 'OVERDUE' || s.status === 'DUE')
      .map((s) => ({
        scheduleCode: s.scheduleCode,
        equipmentCode: s.equipment.equipmentCode,
        equipmentName: s.equipment.name,
        title: s.title,
        currentHours: toMoneyNumber(s.equipment.currentEngineHours),
        nextDueHours: s.nextDueHours,
        overdueHours: s.overdueHours,
      })),
    waitingForPartsRepairs: waitingParts.map((r) => ({
      repairCode: r.repairCode,
      equipmentCode: r.breakdownReport?.equipment?.equipmentCode,
      requiredPartsNote: r.requiredPartsNote,
    })),
    criticalShortages: criticalShortages.map((p) => ({
      partCode: p.partCode,
      name: p.name,
      currentStock: toMoneyNumber(p.currentStock),
      minStock: toMoneyNumber(p.minStock),
      reorderQuantity: toMoneyNumber(p.reorderQuantity),
      unit: p.unit,
      supplier: p.supplier?.name || null,
    })),
    pendingPurchaseOrders: pendingPos.map((po) => ({
      poCode: po.poCode,
      supplier: po.supplier?.name,
      status: po.status,
      expectedDate: po.expectedDate,
      totalAmount: toMoneyNumber(po.totalAmount),
    })),
  };
}

async function getInventoryDashboard() {
  const now = new Date();
  const [
    equipment,
    activeToolRentals,
    depositsAgg,
    fuelAgg,
    schedules,
    openBreakdowns,
    spareParts,
  ] = await Promise.all([
    prisma.equipment.findMany({ where: { isActive: true }, include: { equipmentType: true } }),
    prisma.toolRental.findMany({ where: { status: { in: ['CHECKED_OUT', 'OVERDUE'] } } }),
    prisma.deposit.aggregate({ where: { status: 'HELD' }, _sum: { balanceHeld: true } }),
    prisma.fuelLog.aggregate({ where: { status: 'RECORDED', approvalStatus: 'APPROVED' }, _sum: { totalCost: true, litres: true } }),
    prisma.maintenanceSchedule.findMany({ where: { isActive: true }, include: { equipment: true } }),
    prisma.breakdownReport.count({ where: { resolvedAt: null } }),
    prisma.sparePart.findMany({ where: { isActive: true } }),
  ]);

  const byCategoryMap = {};
  const byConditionMap = { ACTIVE: 0, UNDER_MAINTENANCE: 0, BREAKDOWN: 0, RETIRED: 0 };
  const byTypeMap = {};

  for (const eq of equipment) {
    byCategoryMap[eq.category] = (byCategoryMap[eq.category] || 0) + 1;
    byConditionMap[eq.condition] = (byConditionMap[eq.condition] || 0) + 1;
    const tName = eq.equipmentType?.name || 'Other';
    byTypeMap[tName] = (byTypeMap[tName] || 0) + 1;
  }

  const portableTools = equipment.filter((e) => e.category === 'PORTABLE_TOOL');
  const checkedOutCount = activeToolRentals.length;
  const overdueToolsCount = activeToolRentals.filter((r) => new Date(r.expectedReturnAt) < now).length;

  const schedStates = await schedulingAdapter.getEquipmentReservationStates(equipment);
  const availableCount = equipment.filter((eq) => {
    if (eq.condition !== 'ACTIVE') return false;
    if (eq.category === 'PORTABLE_TOOL') {
      return !activeToolRentals.some((r) => r.equipmentId === eq.id);
    }
    return schedStates.states[eq.id]?.reservationStatus === 'AVAILABLE';
  }).length;
  const heavyInUseCount = equipment.filter(
    (eq) =>
      eq.category !== 'PORTABLE_TOOL' &&
      eq.condition === 'ACTIVE' &&
      schedStates.states[eq.id]?.reservationStatus === 'IN_USE'
  ).length;
  const inUseCount = checkedOutCount + heavyInUseCount;

  const computedSchedules = schedules.map((s) =>
    computeMaintenanceStatus(s.equipment.currentEngineHours, s.lastServiceHours, s.intervalHours, s.upcomingThreshold)
  );
  const maintenanceDueCount = computedSchedules.filter((s) => s.status === 'DUE' || s.status === 'OVERDUE').length;
  const maintenanceOverdueCount = computedSchedules.filter((s) => s.status === 'OVERDUE').length;
  const lowStockParts = spareParts.filter((p) => toMoneyNumber(p.currentStock) <= toMoneyNumber(p.minStock));

  return {
    snapshotAt: now.toISOString(),
    schedulingSimulated: schedStates.isSimulated,
    kpis: {
      totalEquipment: equipment.length,
      availableEquipment: availableCount,
      equipmentInUse: inUseCount,
      underMaintenance: byConditionMap.UNDER_MAINTENANCE,
      brokenEquipment: byConditionMap.BREAKDOWN,
      retiredEquipment: byConditionMap.RETIRED,
      totalPortableTools: portableTools.length,
      checkedOutTools: checkedOutCount,
      overdueTools: overdueToolsCount,
      depositsHeld: toMoneyNumber(depositsAgg._sum.balanceHeld),
      totalFuelExpenses: toMoneyNumber(fuelAgg._sum.totalCost),
      totalFuelLitres: toMoneyNumber(fuelAgg._sum.litres),
      maintenanceDue: maintenanceDueCount,
      maintenanceOverdue: maintenanceOverdueCount,
      activeBreakdowns: openBreakdowns,
      lowStockSpareParts: lowStockParts.length,
    },
    equipmentByCategory: Object.entries(byCategoryMap).map(([name, count]) => ({ name, count })),
    equipmentByType: Object.entries(byTypeMap).map(([name, count]) => ({ name, count })),
    equipmentByCondition: Object.entries(byConditionMap).map(([name, count]) => ({ name, count })),
    lowStockPreview: lowStockParts.slice(0, 6).map((p) => ({
      id: p.id,
      partCode: p.partCode,
      name: p.name,
      currentStock: toMoneyNumber(p.currentStock),
      minStock: toMoneyNumber(p.minStock),
      unit: p.unit,
    })),
  };
}

async function getMechanicDashboard() {
  const [repairs, schedules, openBreakdowns] = await Promise.all([
    prisma.repairTask.findMany({
      include: { breakdownReport: { include: { equipment: true } } },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.maintenanceSchedule.findMany({
      where: { isActive: true },
      include: { equipment: true },
    }),
    prisma.breakdownReport.count({ where: { resolvedAt: null } }),
  ]);

  const statusCounts = {
    REPORTED: 0,
    ASSIGNED: 0,
    IN_PROGRESS: 0,
    WAITING_FOR_PARTS: 0,
    REPAIRED: 0,
    CLOSED: 0,
  };
  for (const r of repairs) statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;

  const computedScheds = schedules.map((s) => ({
    id: s.id,
    scheduleCode: s.scheduleCode,
    title: s.title,
    equipmentCode: s.equipment.equipmentCode,
    equipmentName: s.equipment.name,
    currentEngineHours: toMoneyNumber(s.equipment.currentEngineHours),
    ...computeMaintenanceStatus(s.equipment.currentEngineHours, s.lastServiceHours, s.intervalHours, s.upcomingThreshold),
  }));

  return {
    kpis: {
      newBreakdowns: statusCounts.REPORTED,
      assignedRepairs: statusCounts.ASSIGNED,
      activeRepairs: statusCounts.IN_PROGRESS,
      pendingSpareParts: statusCounts.WAITING_FOR_PARTS,
      completedRepairs: statusCounts.REPAIRED + statusCounts.CLOSED,
      openBreakdowns,
      upcomingMaintenance: computedScheds.filter((s) => s.status === 'UPCOMING').length,
      overdueMaintenance: computedScheds.filter((s) => s.status === 'OVERDUE' || s.status === 'DUE').length,
    },
    recentRepairs: repairs.slice(0, 10),
    priorityMaintenance: computedScheds.filter((s) => s.status !== 'OK'),
  };
}

// Supports ALL 19 required Inventory & Maintenance reports (Phase 2 §24)
async function getReport(reportType, query = {}) {
  const dateFilter = getDateRangeFilter(query);

  switch (reportType) {
    case 'equipment-inventory':
    case 'equipment-condition':
      return prisma.equipment.findMany({
        where: {
          ...(query.category ? { category: query.category } : {}),
          ...(query.condition ? { condition: query.condition } : {}),
        },
        include: { equipmentType: true },
        orderBy: [{ condition: 'asc' }, { equipmentCode: 'asc' }],
      });
    case 'equipment-service-history':
      return prisma.maintenanceRecord.findMany({
        where: dateFilter ? { createdAt: dateFilter } : undefined,
        include: { equipment: { select: { equipmentCode: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      });
    case 'equipment-usage':
    case 'engine-hour-history':
      return prisma.equipmentMeterHistory.findMany({
        where: dateFilter ? { recordedAt: dateFilter } : undefined,
        include: { equipment: { select: { equipmentCode: true, name: true } } },
        orderBy: { recordedAt: 'desc' },
        take: 300,
      });
    case 'maintenance-due':
    case 'upcoming-maintenance':
    case 'overdue-service':
    case 'overdue-maintenance': {
      const scheds = await prisma.maintenanceSchedule.findMany({
        where: { isActive: true },
        include: { equipment: true },
      });
      return scheds
        .map((s) => ({
          ...s,
          currentEngineHours: toMoneyNumber(s.equipment.currentEngineHours),
          ...computeMaintenanceStatus(s.equipment.currentEngineHours, s.lastServiceHours, s.intervalHours, s.upcomingThreshold),
        }))
        .filter((s) =>
          reportType.includes('overdue') ? s.status === 'OVERDUE' || s.status === 'DUE' : ['UPCOMING', 'DUE', 'OVERDUE'].includes(s.status)
        );
    }
    case 'breakdown-history':
      return prisma.breakdownReport.findMany({
        where: dateFilter ? { reportedAt: dateFilter } : undefined,
        include: { equipment: { select: { equipmentCode: true, name: true } }, repairTask: true },
        orderBy: { reportedAt: 'desc' },
      });
    case 'breakdown-frequency': {
      const grouped = await prisma.breakdownReport.groupBy({
        by: ['equipmentId'],
        _count: { id: true },
      });
      const eqIds = grouped.map((g) => g.equipmentId);
      const eqRows = eqIds.length
        ? await prisma.equipment.findMany({
            where: { id: { in: eqIds } },
            select: { id: true, equipmentCode: true, name: true },
          })
        : [];
      const eqMap = new Map(eqRows.map((e) => [e.id, e]));
      return grouped
        .map((g) => ({
          equipmentId: g.equipmentId,
          equipmentCode: eqMap.get(g.equipmentId)?.equipmentCode || null,
          equipmentName: eqMap.get(g.equipmentId)?.name || null,
          breakdownCount: g._count.id,
        }))
        .sort((a, b) => b.breakdownCount - a.breakdownCount);
    }
    case 'repair-history':
    case 'repair-cost':
      return prisma.repairTask.findMany({
        where: dateFilter ? { createdAt: dateFilter } : undefined,
        include: { breakdownReport: { include: { equipment: { select: { equipmentCode: true, name: true } } } } },
        orderBy: { totalCost: 'desc' },
      });
    case 'fuel-logs':
    case 'fuel-filling':
      return prisma.fuelLog.findMany({
        where: { status: 'RECORDED', ...(dateFilter ? { filledAt: dateFilter } : {}) },
        include: { equipment: { select: { equipmentCode: true, name: true } } },
        orderBy: { filledAt: 'desc' },
      });
    case 'machine-fuel-expenses':
      return getFuelSummaryByGroup('equipment');
    case 'tool-rental-history':
    case 'active-tool-rentals':
    case 'tool-custody':
      return prisma.toolRental.findMany({
        where:
          reportType === 'tool-custody' || reportType === 'active-tool-rentals'
            ? { status: { in: ['CHECKED_OUT', 'OVERDUE'] } }
            : dateFilter
            ? { checkedOutAt: dateFilter }
            : undefined,
        include: { equipment: true, deposit: true },
        orderBy: { checkedOutAt: 'desc' },
      });
    case 'tool-damage-history':
      return prisma.toolInspection.findMany({
        where: { damageFound: true, ...(dateFilter ? { inspectedAt: dateFilter } : {}) },
        include: { toolRental: { include: { equipment: true } } },
        orderBy: { inspectedAt: 'desc' },
      });
    case 'overdue-tools':
      return prisma.toolRental.findMany({
        where: { status: { in: ['CHECKED_OUT', 'OVERDUE'] }, expectedReturnAt: { lt: new Date() } },
        include: { equipment: true, deposit: true },
        orderBy: { expectedReturnAt: 'asc' },
      });
    case 'deposit-settlement':
      return prisma.depositSettlement.findMany({
        where: dateFilter ? { settledAt: dateFilter } : undefined,
        include: { deposit: { include: { toolRental: { include: { equipment: true } } } } },
        orderBy: { settledAt: 'desc' },
      });
    case 'spare-parts-stock':
    case 'low-stock': {
      const parts = await prisma.sparePart.findMany({
        where: { isActive: true },
        include: { supplier: true },
        orderBy: { name: 'asc' },
      });
      return reportType === 'low-stock'
        ? parts.filter((p) => toMoneyNumber(p.currentStock) <= toMoneyNumber(p.minStock))
        : parts;
    }
    case 'stock-movements':
      return prisma.stockMovement.findMany({
        where: dateFilter ? { performedAt: dateFilter } : undefined,
        include: { sparePart: { select: { partCode: true, name: true, unit: true } } },
        orderBy: { performedAt: 'desc' },
      });
    case 'supplier-purchases':
      return prisma.purchaseOrder.findMany({
        where: dateFilter ? { createdAt: dateFilter } : undefined,
        include: { supplier: true, items: { include: { sparePart: true } } },
        orderBy: { createdAt: 'desc' },
      });
    case 'seasonal-readiness':
      return getSeasonalReadiness(query.season || 'kharif');
    default:
      return null;
  }
}

export { getInventoryDashboard, getMechanicDashboard, getSeasonalReadiness, getReport };

