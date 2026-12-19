import express from 'express';
import { authenticate } from '../../middleware/auth.js';
import { requireRoles } from '../../middleware/rbac.js';
import { validate } from '../../middleware/validate.js';
import { uploadSingleDocument } from '../../middleware/upload.js';
import { ROLES } from '../../config/constants.js';
import { sendSuccess } from '../../shared/apiResponse.js';
import { Errors } from '../../shared/AppError.js';
import { asyncHandler } from '../../shared/codeGen.js';

import { prisma } from '../../config/db.js';
import * as equipmentService from './equipment.service.js';
import * as toolsService from './tools.service.js';
import * as fuelService from './fuel.service.js';
import * as maintenanceService from './maintenance.service.js';
import * as inventoryService from './inventory.service.js';
import * as reportsService from './reports.service.js';
import { getSchedulingFleetContract, getApprovedFinanceExport } from './index.js';
import * as farmerAdapter from './adapters/farmerAdapter.js';
import * as operatorAdapter from './adapters/operatorAdapter.js';
import * as v from './validation.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function assertOperatorOwnsAssignment(user, { equipmentId, jobId }) {
  if (user?.role !== ROLES.OPERATOR) return;

  const jobOr = [
    { operatorUserId: user.id },
    ...(user.employeeCode ? [{ operatorId: user.employeeCode }] : []),
    { resources: { some: { operatorUserId: user.id } } },
    { segments: { some: { operatorUserId: user.id } } },
    ...(user.employeeCode ? [{ segments: { some: { operatorId: user.employeeCode } } }] : []),
  ];

  const where = {
    AND: [
      { OR: jobOr },
      ...(jobId
        ? [
            UUID_RE.test(String(jobId))
              ? { id: String(jobId) }
              : { jobNumber: String(jobId) },
          ]
        : []),
      ...(equipmentId
        ? [
            {
              OR: [
                { resources: { some: { equipmentId: String(equipmentId) } } },
                { segments: { some: { primaryEquipmentId: String(equipmentId) } } },
                { segments: { some: { attachmentEquipmentId: String(equipmentId) } } },
              ],
            },
          ]
        : []),
    ],
  };

  const assignedJob = await prisma.job.findFirst({ where, select: { id: true } });
  if (!assignedJob) {
    throw Errors.forbidden(
      'Operators can only submit fuel logs or breakdowns for their assigned jobs and equipment.',
      'OPERATOR_OWNERSHIP_REQUIRED'
    );
  }
}

const router = express.Router();

// Validate UUID syntax for all :id route parameters to prevent PostgreSQL 22P02 500 errors
router.param('id', (_req, _res, next, val) => {
  if (!UUID_RE.test(String(val))) {
    return next(Errors.badRequest('Invalid UUID parameter', 'INVALID_UUID'));
  }
  return next();
});

const INV_ONLY = requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER);
const INV_AND_MECH = requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.MECHANIC);
const FLEET_CONTRACT = requireRoles(
  ROLES.SUPER_ADMIN,
  ROLES.INVENTORY_MANAGER,
  ROLES.MECHANIC,
  ROLES.FLEET_MANAGER,
  ROLES.BOOKING_MANAGER
);
const FINANCE_CONTRACT = requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.ACCOUNTANT);

// Protect all inventory & maintenance endpoints with Daksh's JWT auth
router.use(authenticate);

// Live teammate table lookups (Udit farmers/operators, Daksh mechanics)
router.get(
  '/adapters/farmers',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await farmerAdapter.listFarmers(req.query.search || ''), 'Farmers loaded');
  })
);
router.get(
  '/adapters/operators',
  INV_AND_MECH,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await operatorAdapter.listOperators(), 'Operators loaded');
  })
);
router.get(
  '/adapters/mechanics',
  INV_AND_MECH,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await operatorAdapter.listMechanics(), 'Mechanics loaded');
  })
);

// File upload
router.post(
  '/inventory/uploads',
  INV_AND_MECH,
  uploadSingleDocument,
  asyncHandler(async (req, res) => {
    if (!req.file) throw Errors.badRequest('File is required');
    sendSuccess(
      res,
      { url: `/uploads/${req.file.filename}`, filename: req.file.filename, size: req.file.size, mimetype: req.file.mimetype },
      'File uploaded',
      201
    );
  })
);

// Dashboards
router.get(
  '/inventory/dashboard',
  INV_AND_MECH,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await reportsService.getInventoryDashboard(), 'Inventory dashboard loaded');
  })
);
router.get(
  '/mechanic/dashboard',
  INV_AND_MECH,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await reportsService.getMechanicDashboard(), 'Mechanic dashboard loaded');
  })
);

// Equipment Types
router.get(
  '/equipment-types',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(
      res,
      await equipmentService.listEquipmentTypes({
        category: req.query.category,
        includeInactive: req.query.includeInactive === 'true',
      }),
      'Equipment types loaded'
    );
  })
);
router.post(
  '/equipment-types',
  INV_ONLY,
  validate({ body: v.equipmentTypeCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.createEquipmentType(req.body, req.user, req), 'Equipment type created', 201);
  })
);
router.patch(
  '/equipment-types/:id',
  INV_ONLY,
  validate({ body: v.equipmentTypeUpdateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.updateEquipmentType(req.params.id, req.body, req.user, req), 'Equipment type updated');
  })
);

// Equipment Compatibility
router.get(
  '/equipment-compatibility',
  FLEET_CONTRACT,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await equipmentService.listCompatibilities(), 'Compatibility rules loaded');
  })
);
router.post(
  '/equipment-compatibility',
  INV_ONLY,
  validate({ body: v.compatibilityCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.createCompatibility(req.body, req.user, req), 'Compatibility rule created', 201);
  })
);
router.delete(
  '/equipment-compatibility/:id',
  INV_ONLY,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.deleteCompatibility(req.params.id, req.user, req), 'Compatibility rule removed');
  })
);

// Equipment Master
router.get(
  '/equipment',
  FLEET_CONTRACT,
  asyncHandler(async (req, res) => {
    const { items, meta } = await equipmentService.listEquipment(req.query);
    sendSuccess(res, { items, meta }, 'Equipment loaded');
  })
);
router.post(
  '/equipment',
  INV_ONLY,
  validate({ body: v.equipmentCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.createEquipment(req.body, req.user, req), 'Equipment registered', 201);
  })
);
router.get(
  '/equipment/:id',
  FLEET_CONTRACT,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.getEquipmentById(req.params.id), 'Equipment details loaded');
  })
);
router.patch(
  '/equipment/:id',
  INV_ONLY,
  validate({ body: v.equipmentUpdateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.updateEquipment(req.params.id, req.body, req.user, req), 'Equipment updated');
  })
);
router.patch(
  '/equipment/:id/condition',
  INV_AND_MECH,
  validate({ body: v.equipmentConditionSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await equipmentService.updateEquipmentCondition(req.params.id, req.body, req.user, req), 'Equipment condition updated');
  })
);
router.post(
  '/equipment/:id/meter-readings',
  INV_AND_MECH,
  validate({ body: v.meterReadingSchema }),
  asyncHandler(async (req, res) => {
    const data = await equipmentService.recordMeterReading(req.params.id, req.body, req.user, req);
    sendSuccess(res, data, data.deduplicated ? 'Meter reading already processed' : 'Engine meter updated', data.deduplicated ? 200 : 201);
  })
);

// Portable Tools & Rentals
router.get(
  '/tools',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.listTools(req.query), 'Portable tools loaded');
  })
);
router.get(
  '/tool-rentals',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    const { items, meta } = await toolsService.listToolRentals(req.query);
    sendSuccess(res, { items, meta }, 'Tool rentals loaded');
  })
);
router.get(
  '/tool-rentals/overdue',
  INV_AND_MECH,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await toolsService.listOverdueRentals(), 'Overdue tools loaded');
  })
);
router.post(
  '/tool-rentals/checkout',
  INV_ONLY,
  validate({ body: v.toolCheckoutSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.checkoutTool(req.body, req.user, req), 'Tool checked out and deposit liability recorded', 201);
  })
);
router.get(
  '/tool-rentals/:id',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.getToolRentalById(req.params.id), 'Tool rental details loaded');
  })
);
router.post(
  '/tool-rentals/:id/return',
  INV_ONLY,
  validate({ body: v.toolReturnSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.returnTool(req.params.id, req.body, req.user, req), 'Tool returned and deposit settlement calculated');
  })
);
router.post(
  '/tool-rentals/:id/remind',
  INV_ONLY,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.sendOverdueReminder(req.params.id, req.user, req), 'Return reminder logged (simulated adapter)');
  })
);
router.patch(
  '/tool-rentals/:id/follow-up',
  INV_ONLY,
  validate({ body: v.toolFollowUpSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.updateFollowUp(req.params.id, req.body, req.user, req), 'Follow-up updated');
  })
);

// Deposits (Liability Ledger)
router.get(
  '/deposits',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await toolsService.listDeposits(req.query), 'Security deposit liabilities loaded');
  })
);
router.post(
  '/deposits/:id/settle',
  INV_ONLY,
  validate({ body: v.depositSettleSchema }),
  asyncHandler(async (req, res) => {
    const data = await toolsService.settleDeposit(req.params.id, req.body, req.user, req);
    sendSuccess(res, data, data.deduplicated ? 'Settlement already processed' : 'Deposit settled');
  })
);
router.post(
  '/deposits/:id/confirm-refund',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const data = await toolsService.confirmDepositRefund(req.params.id, req.body || {}, req.user, req);
    sendSuccess(res, data, 'Deposit refund marked confirmed');
  })
);

// Fuel Logs
router.get(
  '/fuel-logs',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.MECHANIC, ROLES.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    const { items, summary, meta } = await fuelService.listFuelLogs(req.query);
    sendSuccess(res, { items, summary, meta }, 'Fuel logs loaded');
  })
);
router.post(
  '/fuel-logs',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.MECHANIC, ROLES.OPERATOR),
  validate({ body: v.fuelLogCreateSchema }),
  asyncHandler(async (req, res) => {
    await assertOperatorOwnsAssignment(req.user, { equipmentId: req.body.equipmentId, jobId: req.body.jobId });
    const payload =
      req.user.role === ROLES.OPERATOR
        ? {
            ...req.body,
            approvalStatus: 'PENDING',
            source: 'OPERATOR_PORTAL',
            operatorId: req.user.employeeCode || req.user.id,
            operatorName: req.user.name,
          }
        : req.body;
    const data = await fuelService.createFuelLog(payload, req.user, req);
    sendSuccess(res, data, data.deduplicated ? 'Fuel log already recorded' : 'Fuel filling recorded', data.deduplicated ? 200 : 201);
  })
);
router.post(
  '/fuel-logs/:id/correct',
  INV_ONLY,
  validate({ body: v.fuelLogCorrectSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await fuelService.correctFuelLog(req.params.id, req.body, req.user, req), 'Fuel log correction recorded');
  })
);

// Preventive Maintenance & Records
router.get(
  '/maintenance/schedules',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.listMaintenanceSchedules(req.query), 'Maintenance schedules loaded');
  })
);
router.post(
  '/maintenance/schedules',
  INV_AND_MECH,
  validate({ body: v.maintenanceScheduleCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.createMaintenanceSchedule(req.body, req.user, req), 'Maintenance schedule created', 201);
  })
);
router.get(
  '/maintenance/records',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    const { items, meta } = await maintenanceService.listMaintenanceRecords(req.query);
    sendSuccess(res, { items, meta }, 'Maintenance records loaded');
  })
);
router.post(
  '/maintenance/records',
  INV_AND_MECH,
  validate({ body: v.maintenanceRecordCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.createMaintenanceRecord(req.body, req.user, req), 'Maintenance scheduled', 201);
  })
);
router.post(
  '/maintenance/records/:id/complete',
  INV_AND_MECH,
  validate({ body: v.maintenanceCompleteSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.completeMaintenanceRecord(req.params.id, req.body, req.user, req), 'Maintenance completed');
  })
);

// Breakdowns & Repairs
router.get(
  '/breakdowns',
  FLEET_CONTRACT,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.listBreakdowns(req.query), 'Breakdowns loaded');
  })
);
router.post(
  '/breakdowns',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.MECHANIC, ROLES.OPERATOR),
  validate({ body: v.breakdownCreateSchema }),
  asyncHandler(async (req, res) => {
    await assertOperatorOwnsAssignment(req.user, { equipmentId: req.body.equipmentId, jobId: req.body.activeJobId });
    const payload =
      req.user.role === ROLES.OPERATOR
        ? {
            ...req.body,
            reportedByOperatorId: req.user.employeeCode || req.user.id,
            reportedByName: req.user.name,
          }
        : req.body;
    const data = await maintenanceService.reportBreakdown(payload, req.user, req);
    sendSuccess(res, data, data.deduplicated ? 'Breakdown already reported' : 'Breakdown reported and equipment blocked', data.deduplicated ? 200 : 201);
  })
);
router.get(
  '/repairs',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.listRepairs(req.query), 'Repair tasks loaded');
  })
);
router.get(
  '/repairs/:id',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.getRepairById(req.params.id), 'Repair task details loaded');
  })
);
router.patch(
  '/repairs/:id',
  INV_AND_MECH,
  validate({ body: v.repairUpdateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await maintenanceService.updateRepairTask(req.params.id, req.body, req.user, req), 'Repair task updated');
  })
);

// Spare Parts & Stock Movements
router.get(
  '/spare-parts',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    const { items, meta } = await inventoryService.listSpareParts(req.query);
    sendSuccess(res, { items, meta }, 'Spare parts loaded');
  })
);
router.post(
  '/spare-parts',
  INV_ONLY,
  validate({ body: v.sparePartCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.createSparePart(req.body, req.user, req), 'Spare part created', 201);
  })
);
router.patch(
  '/spare-parts/:id',
  INV_ONLY,
  validate({ body: v.sparePartUpdateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.updateSparePart(req.params.id, req.body, req.user, req), 'Spare part updated');
  })
);
router.get(
  '/stock-movements',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    const { items, meta } = await inventoryService.listStockMovements(req.query);
    sendSuccess(res, { items, meta }, 'Stock movements loaded');
  })
);
router.post(
  '/stock-movements',
  INV_AND_MECH,
  validate({ body: v.stockMovementCreateSchema }),
  asyncHandler(async (req, res) => {
    if (req.user.role === ROLES.MECHANIC && req.body.movementType !== 'REPAIR_CONSUMPTION') {
      throw Errors.forbidden('Mechanics may only record REPAIR_CONSUMPTION stock movements.');
    }
    const data = await inventoryService.recordStockMovement(req.body, req.user, req);
    sendSuccess(res, data, data.deduplicated ? 'Stock movement already recorded' : 'Stock movement recorded', data.deduplicated ? 200 : 201);
  })
);

// Suppliers & Purchase Orders
router.get(
  '/suppliers',
  INV_ONLY,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.listSuppliers(req.query), 'Suppliers loaded');
  })
);
router.post(
  '/suppliers',
  INV_ONLY,
  validate({ body: v.supplierCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.createSupplier(req.body, req.user, req), 'Supplier created', 201);
  })
);
router.patch(
  '/suppliers/:id',
  INV_ONLY,
  validate({ body: v.supplierUpdateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.updateSupplier(req.params.id, req.body, req.user, req), 'Supplier updated');
  })
);
router.get(
  '/purchase-orders',
  INV_ONLY,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.listPurchaseOrders(req.query), 'Purchase orders loaded');
  })
);
router.post(
  '/purchase-orders',
  INV_ONLY,
  validate({ body: v.purchaseOrderCreateSchema }),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await inventoryService.createPurchaseOrder(req.body, req.user, req), 'Purchase order created', 201);
  })
);
router.post(
  '/purchase-orders/:id/receive',
  INV_ONLY,
  validate({ body: v.purchaseOrderReceiveSchema }),
  asyncHandler(async (req, res) => {
    const data = await inventoryService.receivePurchaseOrder(req.params.id, req.body, req.user, req);
    sendSuccess(res, data, data.deduplicated ? 'Receipt already processed' : 'Purchase order items received into stock');
  })
);

// Equipment Compatibility Validation & Time-Based Availability (Phase 2 §3 & §4)
router.post(
  '/equipment-compatibility/validate',
  FLEET_CONTRACT,
  validate({ body: v.compatibilityValidateSchema }),
  asyncHandler(async (req, res) => {
    const { primaryEquipmentId, attachmentEquipmentId } = req.body;
    sendSuccess(
      res,
      await equipmentService.validateEquipmentCompatibility({ primaryEquipmentId, attachmentEquipmentId }),
      'Compatibility validated'
    );
  })
);
router.get(
  '/equipment/:id/availability',
  FLEET_CONTRACT,
  asyncHandler(async (req, res) => {
    const startTime = req.query.startTime || new Date().toISOString();
    const endTime = req.query.endTime || new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();
    sendSuccess(
      res,
      await equipmentService.getEquipmentTimeAvailability({ equipmentId: req.params.id, startTime, endTime }),
      'Equipment time availability checked'
    );
  })
);

// Tool Inspection Checklist Templates (Phase 2 §7)
router.get(
  '/tools/checklist-template/:typeCode',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    sendSuccess(res, toolsService.getChecklistTemplateForType(String(req.params.typeCode).toUpperCase()), 'Checklist template loaded');
  })
);

// Fuel Summary Report by Equipment / Operator / Job (Phase 2 §11)
router.get(
  '/fuel-logs/summary',
  requireRoles(ROLES.SUPER_ADMIN, ROLES.INVENTORY_MANAGER, ROLES.MECHANIC, ROLES.ACCOUNTANT),
  asyncHandler(async (req, res) => {
    sendSuccess(res, await fuelService.getFuelSummaryByGroup(req.query.groupBy || 'equipment'), 'Fuel summary loaded');
  })
);

// Seasonal Equipment Readiness Dashboard (Phase 2 §21)
router.get(
  '/inventory/seasonal-readiness',
  FLEET_CONTRACT,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await reportsService.getSeasonalReadiness(req.query.season || 'kharif'), 'Seasonal readiness loaded');
  })
);

// Inventory & Maintenance Reports (19 reports + CSV export)
router.get(
  '/inventory-reports/:reportType',
  INV_AND_MECH,
  asyncHandler(async (req, res) => {
    let data = await reportsService.getReport(req.params.reportType, req.query);
    if (data === null) throw Errors.notFound(`Unknown report type: ${req.params.reportType}`);

    if (req.query.format === 'csv') {
      if (req.params.reportType === 'seasonal-readiness' && data && typeof data === 'object' && !Array.isArray(data)) {
        data = [
          ...Object.entries(data.summary || {}).map(([metric, value]) => ({
            section: 'SUMMARY',
            code: metric,
            label: metric,
            value,
          })),
          ...(data.overdueMaintenanceItems || []).map((i) => ({
            section: 'OVERDUE_MAINTENANCE',
            code: i.scheduleCode,
            label: `${i.equipmentCode} - ${i.title}`,
            value: `${i.overdueHours} hrs overdue`,
          })),
          ...(data.waitingForPartsRepairs || []).map((r) => ({
            section: 'WAITING_FOR_PARTS',
            code: r.repairCode,
            label: r.equipmentCode || '',
            value: r.requiredPartsNote || '',
          })),
          ...(data.criticalShortages || []).map((p) => ({
            section: 'CRITICAL_SHORTAGE',
            code: p.partCode,
            label: p.name,
            value: `${p.currentStock}/${p.minStock} ${p.unit}`,
          })),
          ...(data.pendingPurchaseOrders || []).map((po) => ({
            section: 'PENDING_PO',
            code: po.poCode,
            label: po.supplier || '',
            value: po.totalAmount,
          })),
        ];
      } else if (!Array.isArray(data)) {
        throw Errors.badRequest(
          `CSV export is not supported for report '${req.params.reportType}'`,
          'CSV_NOT_SUPPORTED'
        );
      }

      const flat = data.map((row) => {
        const out = {};
        for (const [k, v] of Object.entries(row)) {
          if (v === null || v === undefined) out[k] = '';
          else if (typeof v === 'object' && !(v instanceof Date)) out[k] = v.equipmentCode || v.partCode || v.poCode || v.rentalCode || v.name || JSON.stringify(v);
          else out[k] = v instanceof Date ? v.toISOString() : String(v);
        }
        return out;
      });
      const headers = flat.length ? Object.keys(flat[0]) : ['message'];
      const csvEscape = (val) => {
        let s = String(val ?? '');
        const isNumeric = /^-?\d+(\.\d+)?$/.test(s.trim());
        if (!isNumeric && /^[=+\-@\t\r]/.test(s)) {
          s = `'${s}`;
        }
        return `"${s.replace(/"/g, '""')}"`;
      };
      const lines = [headers.join(','), ...flat.map((r) => headers.map((h) => csvEscape(r[h])).join(','))];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${req.params.reportType}.csv"`);
      return res.status(200).send(lines.join('\n'));
    }

    sendSuccess(res, data, `Report '${req.params.reportType}' generated`);
  })
);

// Public Integration Contract Endpoints (for Udit & Daksh)
router.get(
  '/contracts/scheduling/fleet',
  FLEET_CONTRACT,
  asyncHandler(async (_req, res) => {
    sendSuccess(res, await getSchedulingFleetContract(), 'Scheduling fleet contract loaded');
  })
);
router.get(
  '/contracts/finance/export',
  FINANCE_CONTRACT,
  asyncHandler(async (req, res) => {
    sendSuccess(res, await getApprovedFinanceExport({ from: req.query.from, to: req.query.to }), 'Finance export contract loaded');
  })
);

export default router;
