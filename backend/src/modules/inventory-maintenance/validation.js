import { z } from 'zod';

const uuid = z.string().uuid();
const uuidParamSchema = z.object({ id: uuid });
const compatibilityValidateSchema = z.object({
  primaryEquipmentId: uuid,
  attachmentEquipmentId: uuid,
});
const nonNegNum = z.coerce.number().finite().min(0);
const posNum = z.coerce.number().finite().positive();

const equipmentTypeCreateSchema = z.object({
  code: z.string().trim().min(2).max(30).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(100),
  category: z.enum(['HEAVY_MACHINE', 'ATTACHMENT', 'PORTABLE_TOOL']),
  defaultIntervalHrs: nonNegNum.nullable().optional(),
  requiresOperator: z.boolean().optional(),
  defaultDailyRate: nonNegNum.nullable().optional(),
  defaultDeposit: nonNegNum.nullable().optional(),
  description: z.string().max(500).nullable().optional(),
});

const equipmentTypeUpdateSchema = equipmentTypeCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const equipmentCreateSchema = z.object({
  equipmentCode: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: z.enum(['HEAVY_MACHINE', 'ATTACHMENT', 'PORTABLE_TOOL']),
  equipmentTypeId: uuid,
  manufacturer: z.string().max(100).nullable().optional(),
  model: z.string().max(100).nullable().optional(),
  serialOrRegistrationNo: z.string().max(100).nullable().optional(),
  purchaseDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  purchaseCost: nonNegNum.nullable().optional(),
  initialEngineHours: nonNegNum.optional(),
  currentEngineHours: nonNegNum.optional(),
  lastServiceEngineHours: nonNegNum.optional(),
  maintenanceIntervalHours: nonNegNum.nullable().optional(),
  condition: z.enum(['ACTIVE', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'RETIRED']).optional(),
  dailyRate: nonNegNum.nullable().optional(),
  securityDeposit: nonNegNum.nullable().optional(),
  photoUrls: z.array(z.string()).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const equipmentUpdateSchema = equipmentCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const equipmentConditionSchema = z.object({
  condition: z.enum(['ACTIVE', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'RETIRED']),
  reason: z.string().trim().min(3).max(500),
});

const compatibilityCreateSchema = z.object({
  primaryTypeId: uuid,
  attachmentTypeId: uuid,
  notes: z.string().max(500).nullable().optional(),
});

const meterReadingSchema = z.object({
  newHours: nonNegNum,
  source: z
    .enum(['JOB_VERIFIED', 'MANUAL_READING', 'APPROVED_CORRECTION', 'METER_REPLACEMENT', 'MAINTENANCE', 'BREAKDOWN'])
    .default('MANUAL_READING'),
  sourceJobId: z.string().max(100).nullable().optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
  isCorrection: z.boolean().optional(),
  reason: z.string().max(500).nullable().optional(),
  recordedAt: z.string().datetime().optional(),
});

const toolCheckoutSchema = z.object({
  equipmentId: uuid,
  farmerId: z.string().trim().min(2).max(100),
  farmerNameSnapshot: z.string().trim().min(2).max(120).optional(),
  farmerPhoneSnapshot: z.string().max(30).nullable().optional(),
  farmerVillageSnapshot: z.string().max(100).nullable().optional(),
  checkedOutAt: z.string().datetime().optional(),
  expectedReturnAt: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
  dailyRate: nonNegNum.optional(),
  lateDailyRate: nonNegNum.optional(),
  securityDeposit: nonNegNum.optional(),
  conditionGrade: z.enum(['GOOD', 'MINOR_WEAR', 'DAMAGED', 'NEEDS_REPAIR', 'UNUSABLE']).default('GOOD'),
  conditionNotes: z.string().max(1000).nullable().optional(),
  checklist: z.record(z.string(), z.any()).optional(),
  preExistingDamage: z.string().max(1000).nullable().optional(),
  depositConfirmed: z.boolean().default(true),
  depositPaymentRef: z.string().max(120).nullable().optional(),
  farmerAcknowledged: z.boolean().default(false),
  photoUrls: z.array(z.string()).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const toolReturnSchema = z.object({
  actualReturnAt: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  conditionGrade: z.enum(['GOOD', 'MINOR_WEAR', 'DAMAGED', 'NEEDS_REPAIR', 'UNUSABLE']),
  conditionNotes: z.string().max(1000).nullable().optional(),
  checklist: z.record(z.string(), z.any()).optional(),
  damageFound: z.boolean().default(false),
  approvedDamageCharge: nonNegNum.default(0),
  damageApproved: z.boolean().default(false),
  previouslyPaidAmount: nonNegNum.default(0),
  photoUrls: z.array(z.string()).optional(),
  approveForReuse: z.boolean().default(false),
  settlementReference: z.string().max(100).nullable().optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const toolFollowUpSchema = z.object({
  followUpStatus: z.string().trim().min(2).max(60),
  followUpNotes: z.string().max(1000).optional(),
});

const depositSettleSchema = z.object({
  damageDeduction: nonNegNum.default(0),
  refundAmount: nonNegNum.default(0),
  excessDamageBilled: nonNegNum.default(0),
  settlementReference: z.string().max(100).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const fuelLogCreateSchema = z.object({
  equipmentId: uuid,
  jobId: z.string().max(100).nullable().optional(),
  operatorId: z.string().max(100).nullable().optional(),
  operatorName: z.string().max(120).nullable().optional(),
  litres: posNum,
  unitPrice: posNum,
  meterReadingAtFill: nonNegNum.nullable().optional(),
  filledAt: z.string().datetime().optional(),
  receiptReference: z.string().max(100).nullable().optional(),
  receiptUrl: z.string().max(500).nullable().optional(),
  fuelStation: z.string().max(150).nullable().optional(),
  approvalStatus: z.enum(['PENDING', 'APPROVED']).default('APPROVED'),
  idempotencyKey: z.string().min(4).max(120).optional(),
  source: z.enum(['INVENTORY_PORTAL', 'OPERATOR_PORTAL']).default('INVENTORY_PORTAL'),
  notes: z.string().max(1000).nullable().optional(),
});

const fuelLogCorrectSchema = z.object({
  litres: posNum,
  unitPrice: posNum,
  meterReadingAtFill: nonNegNum.nullable().optional(),
  receiptReference: z.string().max(100).nullable().optional(),
  reason: z.string().trim().min(3).max(500),
});

const maintenanceScheduleCreateSchema = z.object({
  equipmentId: uuid,
  maintenanceType: z.enum(['PREVENTIVE', 'ROUTINE_SERVICE', 'SAFETY_CHECK', 'CORRECTIVE']).default('PREVENTIVE'),
  title: z.string().trim().min(2).max(150),
  lastServiceHours: nonNegNum.optional(),
  intervalHours: posNum,
  upcomingThreshold: nonNegNum.default(25),
  assignedMechanicId: z.string().max(100).nullable().optional(),
  assignedMechanic: z.string().max(120).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const maintenanceRecordCreateSchema = z.object({
  equipmentId: uuid,
  scheduleId: uuid.nullable().optional(),
  maintenanceType: z.enum(['PREVENTIVE', 'ROUTINE_SERVICE', 'SAFETY_CHECK', 'CORRECTIVE']).default('PREVENTIVE'),
  assignedMechanicId: z.string().max(100).nullable().optional(),
  assignedMechanicName: z.string().max(120).nullable().optional(),
  scheduledStart: z.string().datetime().nullable().optional(),
  scheduledEnd: z.string().datetime().nullable().optional(),
  meterReadingAtService: nonNegNum.nullable().optional(),
  workPerformed: z.string().max(1000).nullable().optional(),
  labourCost: nonNegNum.default(0),
  partsCost: nonNegNum.default(0),
  notes: z.string().max(1000).nullable().optional(),
});

const maintenanceCompleteSchema = z.object({
  meterReadingAtService: nonNegNum.optional(),
  workPerformed: z.string().trim().min(3).max(1000),
  labourCost: nonNegNum.default(0),
  partsCost: nonNegNum.default(0),
  safetyCheckApproved: z.boolean().default(true),
  notes: z.string().max(1000).nullable().optional(),
});

const breakdownCreateSchema = z.object({
  equipmentId: uuid,
  activeJobId: z.string().max(100).nullable().optional(),
  reportedByOperatorId: z.string().max(100).nullable().optional(),
  reportedByName: z.string().max(120).nullable().optional(),
  description: z.string().trim().min(3).max(1000),
  breakdownCategory: z.string().max(80).nullable().optional(),
  severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('HIGH'),
  meterReadingAtBreak: nonNegNum.nullable().optional(),
  locationText: z.string().max(250).nullable().optional(),
  photoUrls: z.array(z.string()).optional(),
  assignedMechanicId: z.string().max(100).nullable().optional(),
  assignedMechanicName: z.string().max(120).nullable().optional(),
  estimatedRepairHours: posNum.nullable().optional(),
  estimatedReadyAt: z.string().datetime().nullable().optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const repairUpdateSchema = z.object({
  status: z.enum(['REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_PARTS', 'REPAIRED', 'CLOSED']).optional(),
  assignedMechanicId: z.string().max(100).nullable().optional(),
  assignedMechanicName: z.string().max(120).nullable().optional(),
  diagnosis: z.string().max(1000).nullable().optional(),
  rootCause: z.string().max(1000).nullable().optional(),
  workPerformed: z.string().max(1000).nullable().optional(),
  repairInstructions: z.string().max(1000).nullable().optional(),
  requiredPartsNote: z.string().max(1000).nullable().optional(),
  labourHours: nonNegNum.optional(),
  labourCost: nonNegNum.optional(),
  externalRepairCost: nonNegNum.optional(),
  estimatedRepairHours: posNum.nullable().optional(),
  finalCondition: z.string().max(250).nullable().optional(),
  safetyCheckApproved: z.boolean().optional(),
  safetyInspectionResult: z.string().max(500).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const sparePartCreateSchema = z.object({
  partCode: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(120),
  category: z.string().max(80).nullable().optional(),
  unit: z.string().trim().min(1).max(20).default('PCS'),
  currentStock: nonNegNum.default(0),
  minStock: nonNegNum.default(0),
  reorderQuantity: nonNegNum.default(0),
  unitCost: nonNegNum.default(0),
  supplierId: uuid.nullable().optional(),
  storageLocation: z.string().max(120).nullable().optional(),
  compatibleEquipmentTypeIds: z.array(uuid).optional(),
  notes: z.string().max(1000).nullable().optional(),
});

const sparePartUpdateSchema = sparePartCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const stockMovementCreateSchema = z.object({
  sparePartId: uuid,
  movementType: z.enum([
    'RECEIPT',
    'ISSUE',
    'REPAIR_CONSUMPTION',
    'MAINTENANCE_CONSUMPTION',
    'RETURN',
    'ADJUSTMENT_IN',
    'ADJUSTMENT_OUT',
    'DAMAGED_STOCK',
    'WRITE_OFF',
  ]),
  quantity: posNum,
  unitCost: nonNegNum.optional(),
  repairTaskId: uuid.nullable().optional(),
  referenceNo: z.string().max(100).nullable().optional(),
  reason: z.string().max(500).nullable().optional(),
  idempotencyKey: z.string().min(4).max(120).optional(),
});

const supplierCreateSchema = z.object({
  supplierCode: z.string().trim().min(2).max(40).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(2).max(150),
  contactPerson: z.string().max(120).nullable().optional(),
  phone: z.string().max(30).nullable().optional(),
  email: z.string().email().or(z.literal('')).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  gstNumber: z.string().max(30).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
});

const supplierUpdateSchema = supplierCreateSchema.partial().extend({
  isActive: z.boolean().optional(),
});

const purchaseOrderCreateSchema = z.object({
  supplierId: uuid,
  expectedDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).nullable().optional(),
  status: z.enum(['DRAFT', 'ORDERED']).default('ORDERED'),
  notes: z.string().max(1000).nullable().optional(),
  items: z
    .array(
      z.object({
        sparePartId: uuid,
        orderedQuantity: posNum,
        unitCost: nonNegNum,
        notes: z.string().max(300).nullable().optional(),
      })
    )
    .min(1),
});

const purchaseOrderReceiveSchema = z.object({
  idempotencyKey: z.string().min(4).max(120),
  referenceNo: z.string().max(100).nullable().optional(),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: uuid,
        receivedQuantity: posNum,
      })
    )
    .min(1),
});


export { uuidParamSchema, compatibilityValidateSchema, equipmentTypeCreateSchema, equipmentTypeUpdateSchema, equipmentCreateSchema, equipmentUpdateSchema, equipmentConditionSchema, compatibilityCreateSchema, meterReadingSchema, toolCheckoutSchema, toolReturnSchema, toolFollowUpSchema, depositSettleSchema, fuelLogCreateSchema, fuelLogCorrectSchema, maintenanceScheduleCreateSchema, maintenanceRecordCreateSchema, maintenanceCompleteSchema, breakdownCreateSchema, repairUpdateSchema, sparePartCreateSchema, sparePartUpdateSchema, stockMovementCreateSchema, supplierCreateSchema, supplierUpdateSchema, purchaseOrderCreateSchema, purchaseOrderReceiveSchema };

