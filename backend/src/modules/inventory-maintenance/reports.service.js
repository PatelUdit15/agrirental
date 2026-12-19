import { prisma } from '../../config/db.js';
import { moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import { computeMaintenanceStatus } from './equipment.service.js';
import * as schedulingAdapter from './adapters/schedulingAdapter.js';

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
    prisma.fuelLog.aggregate({ where: { status: 'RECORDED' }, _sum: { totalCost: true, litres: true } }),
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
  const inUseCount = checkedOutCount; // Live heavy-machine IN_USE derives from Udit's scheduling service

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

// Supports the 13 required Inventory & Maintenance reports (rohit.md §18)
async function getReport(reportType) {
  switch (reportType) {
    case 'equipment-condition':
      return prisma.equipment.findMany({
        where: { isActive: true },
        include: { equipmentType: true },
        orderBy: [{ condition: 'asc' }, { equipmentCode: 'asc' }],
      });
    case 'equipment-usage':
      return prisma.equipmentMeterHistory.findMany({
        include: { equipment: { select: { equipmentCode: true, name: true } } },
        orderBy: { recordedAt: 'desc' },
        take: 200,
      });
    case 'maintenance-due':
    case 'overdue-service': {
      const scheds = await prisma.maintenanceSchedule.findMany({
        where: { isActive: true },
        include: { equipment: true },
      });
      return scheds
        .map((s) => ({
          ...s,
          ...computeMaintenanceStatus(s.equipment.currentEngineHours, s.lastServiceHours, s.intervalHours, s.upcomingThreshold),
        }))
        .filter((s) =>
          reportType === 'overdue-service' ? s.status === 'OVERDUE' : ['UPCOMING', 'DUE', 'OVERDUE'].includes(s.status)
        );
    }
    case 'breakdown-frequency':
      return prisma.breakdownReport.groupBy({
        by: ['equipmentId'],
        _count: { id: true },
      });
    case 'repair-cost':
      return prisma.repairTask.findMany({
        include: { breakdownReport: { include: { equipment: { select: { equipmentCode: true, name: true } } } } },
        orderBy: { totalCost: 'desc' },
      });
    case 'fuel-filling':
      return prisma.fuelLog.findMany({
        where: { status: 'RECORDED' },
        include: { equipment: { select: { equipmentCode: true, name: true } } },
        orderBy: { filledAt: 'desc' },
      });
    case 'tool-rental-history':
    case 'tool-custody':
      return prisma.toolRental.findMany({
        where: reportType === 'tool-custody' ? { status: { in: ['CHECKED_OUT', 'OVERDUE'] } } : undefined,
        include: { equipment: true, deposit: true },
        orderBy: { checkedOutAt: 'desc' },
      });
    case 'overdue-tools':
      return prisma.toolRental.findMany({
        where: { status: { in: ['CHECKED_OUT', 'OVERDUE'] }, expectedReturnAt: { lt: new Date() } },
        include: { equipment: true, deposit: true },
        orderBy: { expectedReturnAt: 'asc' },
      });
    case 'deposit-settlement':
      return prisma.depositSettlement.findMany({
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
    default:
      return null;
  }
}


export { getInventoryDashboard, getMechanicDashboard, getReport };

