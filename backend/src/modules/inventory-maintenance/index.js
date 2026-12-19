// ============================================================================
// PUBLIC INTEGRATION CONTRACT — Rohit (Inventory Manager & Mechanic)
// Exported for Daksh (Owner/Accountant), Udit (Booking/Fleet), and Ritesh (Operator).
// ============================================================================

import { prisma } from '../../config/db.js';
import * as equipmentService from './equipment.service.js';
import * as toolsService from './tools.service.js';
import * as fuelService from './fuel.service.js';
import * as maintenanceService from './maintenance.service.js';
import * as inventoryService from './inventory.service.js';

// Exposed to Daksh (Finance) — read-only authoritative charges & expenses
async function getApprovedFinanceExport({ from, to } = {}) {
  const dateFilter = from || to ? { gte: from ? new Date(from) : undefined, lte: to ? new Date(to) : undefined } : undefined;

  const [toolCharges, fuelExpenses, repairCosts, purchases, depositLiabilities] = await Promise.all([
    prisma.toolRental.findMany({
      where: { status: 'RETURNED', ...(dateFilter ? { actualReturnAt: dateFilter } : {}) },
      select: {
        id: true,
        rentalCode: true,
        farmerId: true,
        plannedRentalCharge: true,
        lateRentalCharge: true,
        approvedDamageCharge: true,
        remainingDamageDue: true,
        depositDeduction: true,
        depositRefund: true,
        actualReturnAt: true,
      },
    }),
    prisma.fuelLog.findMany({
      where: { status: 'RECORDED', approvalStatus: 'APPROVED', ...(dateFilter ? { filledAt: dateFilter } : {}) },
      select: {
        id: true,
        fuelLogCode: true,
        equipmentId: true,
        jobId: true,
        litres: true,
        totalCost: true,
        filledAt: true,
      },
    }),
    prisma.repairTask.findMany({
      where: { status: { in: ['REPAIRED', 'CLOSED'] }, ...(dateFilter ? { completedAt: dateFilter } : {}) },
      select: {
        id: true,
        repairCode: true,
        equipmentId: true,
        labourCost: true,
        partsCost: true,
        totalCost: true,
        completedAt: true,
      },
    }),
    prisma.purchaseOrder.findMany({
      where: { status: { in: ['PARTIALLY_RECEIVED', 'RECEIVED'] }, ...(dateFilter ? { receivedAt: dateFilter } : {}) },
      select: { id: true, poCode: true, supplierId: true, totalAmount: true, receivedAt: true },
    }),
    prisma.deposit.aggregate({ where: { status: 'HELD' }, _sum: { balanceHeld: true } }),
  ]);

  return {
    toolCharges,
    fuelExpenses,
    repairCosts,
    purchases,
    totalDepositLiabilityHeld: Number(depositLiabilities._sum.balanceHeld || 0),
    note: 'Refundable deposits are liabilities, NEVER rental revenue.',
  };
}

export const // For Udit (Booking & Fleet Manager)
  getSchedulingFleetContract = equipmentService.getSchedulingFleetContract;
export const getEquipmentById = equipmentService.getEquipmentById;
export const // For Ritesh (Machine Operator)
  submitFuelLog = fuelService.createFuelLog;
export const submitBreakdownReport = maintenanceService.reportBreakdown;
export const submitVerifiedJobMeterReading = equipmentService.recordMeterReading;
export { // For Daksh (Owner & Accountant)
  getApprovedFinanceExport, // Internal services
  equipmentService, toolsService, fuelService, maintenanceService, inventoryService };

