-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "EquipmentCategory" AS ENUM ('HEAVY_MACHINE', 'ATTACHMENT', 'PORTABLE_TOOL');

-- CreateEnum
CREATE TYPE "EquipmentCondition" AS ENUM ('ACTIVE', 'UNDER_MAINTENANCE', 'BREAKDOWN', 'RETIRED');

-- CreateEnum
CREATE TYPE "MeterChangeSource" AS ENUM ('INITIAL', 'JOB_VERIFIED', 'MANUAL_READING', 'APPROVED_CORRECTION', 'METER_REPLACEMENT', 'MAINTENANCE', 'BREAKDOWN');

-- CreateEnum
CREATE TYPE "ToolRentalStatus" AS ENUM ('CHECKED_OUT', 'OVERDUE', 'RETURNED', 'LOST');

-- CreateEnum
CREATE TYPE "ToolInspectionStage" AS ENUM ('CHECKOUT', 'RETURN', 'POST_REPAIR');

-- CreateEnum
CREATE TYPE "ToolConditionGrade" AS ENUM ('GOOD', 'MINOR_WEAR', 'DAMAGED', 'NEEDS_REPAIR', 'UNUSABLE');

-- CreateEnum
CREATE TYPE "DepositStatus" AS ENUM ('HELD', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FORFEITED');

-- CreateEnum
CREATE TYPE "FuelLogStatus" AS ENUM ('RECORDED', 'CORRECTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "MaintenanceType" AS ENUM ('PREVENTIVE', 'ROUTINE_SERVICE', 'SAFETY_CHECK', 'CORRECTIVE');

-- CreateEnum
CREATE TYPE "MaintenanceScheduleStatus" AS ENUM ('OK', 'UPCOMING', 'DUE', 'OVERDUE');

-- CreateEnum
CREATE TYPE "MaintenanceRecordStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "BreakdownSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "RepairStatus" AS ENUM ('REPORTED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_FOR_PARTS', 'REPAIRED', 'CLOSED');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('RECEIPT', 'ISSUE', 'REPAIR_CONSUMPTION', 'RETURN', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT');

-- CreateEnum
CREATE TYPE "PurchaseOrderStatus" AS ENUM ('DRAFT', 'ORDERED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CANCELLED');

-- CreateTable
CREATE TABLE "equipment_types" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "EquipmentCategory" NOT NULL,
    "defaultIntervalHrs" DECIMAL(10,2),
    "requiresOperator" BOOLEAN NOT NULL DEFAULT false,
    "defaultDailyRate" DECIMAL(12,2),
    "defaultDeposit" DECIMAL(12,2),
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "equipment_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment" (
    "id" UUID NOT NULL,
    "equipmentCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "EquipmentCategory" NOT NULL,
    "equipmentTypeId" UUID NOT NULL,
    "manufacturer" TEXT,
    "model" TEXT,
    "serialOrRegistrationNo" TEXT,
    "purchaseDate" TIMESTAMP(3),
    "purchaseCost" DECIMAL(12,2),
    "initialEngineHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "currentEngineHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "lastServiceEngineHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "maintenanceIntervalHours" DECIMAL(10,2),
    "condition" "EquipmentCondition" NOT NULL DEFAULT 'ACTIVE',
    "dailyRate" DECIMAL(12,2),
    "securityDeposit" DECIMAL(12,2),
    "photoUrls" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_compatibility" (
    "id" UUID NOT NULL,
    "primaryTypeId" UUID NOT NULL,
    "attachmentTypeId" UUID NOT NULL,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_compatibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_rentals" (
    "id" UUID NOT NULL,
    "rentalCode" TEXT NOT NULL,
    "equipmentId" UUID NOT NULL,
    "farmerId" TEXT NOT NULL,
    "farmerNameSnapshot" TEXT NOT NULL,
    "farmerPhoneSnapshot" TEXT,
    "farmerVillageSnapshot" TEXT,
    "checkedOutAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expectedReturnAt" TIMESTAMP(3) NOT NULL,
    "actualReturnAt" TIMESTAMP(3),
    "plannedDays" INTEGER NOT NULL,
    "lateDays" INTEGER NOT NULL DEFAULT 0,
    "dailyRateSnapshot" DECIMAL(12,2) NOT NULL,
    "lateDailyRateSnapshot" DECIMAL(12,2) NOT NULL,
    "securityDepositAmount" DECIMAL(12,2) NOT NULL,
    "plannedRentalCharge" DECIMAL(12,2) NOT NULL,
    "lateRentalCharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "approvedDamageCharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalPayableCharge" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "depositDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "depositRefund" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "remainingDamageDue" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "ToolRentalStatus" NOT NULL DEFAULT 'CHECKED_OUT',
    "returnApprovedForUse" BOOLEAN NOT NULL DEFAULT false,
    "followUpStatus" TEXT,
    "followUpNotes" TEXT,
    "lastReminderAt" TIMESTAMP(3),
    "checkedOutByUserId" TEXT,
    "returnedByUserId" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tool_rentals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tool_inspections" (
    "id" UUID NOT NULL,
    "toolRentalId" UUID NOT NULL,
    "stage" "ToolInspectionStage" NOT NULL,
    "conditionGrade" "ToolConditionGrade" NOT NULL,
    "conditionNotes" TEXT,
    "damageFound" BOOLEAN NOT NULL DEFAULT false,
    "damageAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "photoUrls" JSONB NOT NULL DEFAULT '[]',
    "inspectedById" TEXT,
    "inspectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tool_inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposits" (
    "id" UUID NOT NULL,
    "depositCode" TEXT NOT NULL,
    "toolRentalId" UUID NOT NULL,
    "farmerId" TEXT NOT NULL,
    "amountCollected" DECIMAL(12,2) NOT NULL,
    "amountDeducted" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "amountRefunded" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "balanceHeld" DECIMAL(12,2) NOT NULL,
    "status" "DepositStatus" NOT NULL DEFAULT 'HELD',
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "collectedById" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deposits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposit_settlements" (
    "id" UUID NOT NULL,
    "settlementCode" TEXT NOT NULL,
    "depositId" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "damageDeduction" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "refundAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "excessDamageBilled" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "settlementReference" TEXT,
    "notes" TEXT,
    "settledById" TEXT,
    "settledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deposit_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fuel_logs" (
    "id" UUID NOT NULL,
    "fuelLogCode" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "equipmentId" UUID NOT NULL,
    "jobId" TEXT,
    "operatorId" TEXT,
    "operatorName" TEXT,
    "litres" DECIMAL(10,2) NOT NULL,
    "unitPrice" DECIMAL(10,2) NOT NULL,
    "totalCost" DECIMAL(12,2) NOT NULL,
    "meterReadingAtFill" DECIMAL(10,2),
    "filledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "receiptReference" TEXT,
    "receiptUrl" TEXT,
    "status" "FuelLogStatus" NOT NULL DEFAULT 'RECORDED',
    "source" TEXT NOT NULL DEFAULT 'INVENTORY_PORTAL',
    "correctedFromId" UUID,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fuel_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_meter_history" (
    "id" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "previousHours" DECIMAL(10,2) NOT NULL,
    "newHours" DECIMAL(10,2) NOT NULL,
    "deltaHours" DECIMAL(10,2) NOT NULL,
    "source" "MeterChangeSource" NOT NULL,
    "sourceJobId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "isCorrection" BOOLEAN NOT NULL DEFAULT false,
    "approvedById" TEXT,
    "reason" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_meter_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_schedules" (
    "id" UUID NOT NULL,
    "scheduleCode" TEXT NOT NULL,
    "equipmentId" UUID NOT NULL,
    "maintenanceType" "MaintenanceType" NOT NULL DEFAULT 'PREVENTIVE',
    "title" TEXT NOT NULL,
    "lastServiceHours" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "intervalHours" DECIMAL(10,2) NOT NULL,
    "nextDueHours" DECIMAL(10,2) NOT NULL,
    "upcomingThreshold" DECIMAL(10,2) NOT NULL DEFAULT 25,
    "status" "MaintenanceScheduleStatus" NOT NULL DEFAULT 'OK',
    "assignedMechanicId" TEXT,
    "assignedMechanic" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "maintenance_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "maintenance_records" (
    "id" UUID NOT NULL,
    "maintenanceCode" TEXT NOT NULL,
    "equipmentId" UUID NOT NULL,
    "scheduleId" UUID,
    "maintenanceType" "MaintenanceType" NOT NULL DEFAULT 'PREVENTIVE',
    "status" "MaintenanceRecordStatus" NOT NULL DEFAULT 'SCHEDULED',
    "assignedMechanicId" TEXT,
    "assignedMechanicName" TEXT,
    "scheduledStart" TIMESTAMP(3),
    "scheduledEnd" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "meterReadingAtService" DECIMAL(10,2),
    "workPerformed" TEXT,
    "labourCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "partsCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "schedulingBlockRef" TEXT,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "maintenance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "breakdown_reports" (
    "id" UUID NOT NULL,
    "breakdownCode" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "equipmentId" UUID NOT NULL,
    "activeJobId" TEXT,
    "reportedByOperatorId" TEXT,
    "reportedByName" TEXT,
    "description" TEXT NOT NULL,
    "severity" "BreakdownSeverity" NOT NULL DEFAULT 'HIGH',
    "meterReadingAtBreak" DECIMAL(10,2),
    "locationText" TEXT,
    "photoUrls" JSONB NOT NULL DEFAULT '[]',
    "assignedMechanicId" TEXT,
    "assignedMechanicName" TEXT,
    "estimatedRepairHours" DECIMAL(8,2),
    "estimatedReadyAt" TIMESTAMP(3),
    "schedulingBlockRef" TEXT,
    "affectedBookingCount" INTEGER NOT NULL DEFAULT 0,
    "reportedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "breakdown_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repair_tasks" (
    "id" UUID NOT NULL,
    "repairCode" TEXT NOT NULL,
    "breakdownReportId" UUID NOT NULL,
    "equipmentId" UUID NOT NULL,
    "status" "RepairStatus" NOT NULL DEFAULT 'REPORTED',
    "assignedMechanicId" TEXT,
    "assignedMechanicName" TEXT,
    "diagnosis" TEXT,
    "workPerformed" TEXT,
    "requiredPartsNote" TEXT,
    "labourCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "partsCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "estimatedRepairHours" DECIMAL(8,2),
    "completedAt" TIMESTAMP(3),
    "finalCondition" TEXT,
    "safetyCheckApproved" BOOLEAN NOT NULL DEFAULT false,
    "safetyApprovedById" TEXT,
    "safetyApprovedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "repair_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spare_parts" (
    "id" UUID NOT NULL,
    "partCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'PCS',
    "currentStock" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "minStock" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "reorderQuantity" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "supplierId" UUID,
    "storageLocation" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "spare_parts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "spare_part_compatibility" (
    "id" UUID NOT NULL,
    "sparePartId" UUID NOT NULL,
    "equipmentTypeId" UUID NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "spare_part_compatibility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "movementCode" TEXT NOT NULL,
    "sparePartId" UUID NOT NULL,
    "movementType" "StockMovementType" NOT NULL,
    "quantity" DECIMAL(10,2) NOT NULL,
    "unitCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "balanceAfter" DECIMAL(10,2) NOT NULL,
    "repairTaskId" UUID,
    "purchaseOrderId" UUID,
    "idempotencyKey" TEXT,
    "referenceNo" TEXT,
    "reason" TEXT,
    "performedById" TEXT,
    "performedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL,
    "supplierCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "gstNumber" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "poCode" TEXT NOT NULL,
    "supplierId" UUID NOT NULL,
    "status" "PurchaseOrderStatus" NOT NULL DEFAULT 'DRAFT',
    "orderedAt" TIMESTAMP(3),
    "expectedDate" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3),
    "totalAmount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_items" (
    "id" UUID NOT NULL,
    "purchaseOrderId" UUID NOT NULL,
    "sparePartId" UUID NOT NULL,
    "orderedQuantity" DECIMAL(10,2) NOT NULL,
    "receivedQuantity" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(12,2) NOT NULL,
    "lineTotal" DECIMAL(12,2) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_order_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "equipment_types_code_key" ON "equipment_types"("code");

-- CreateIndex
CREATE INDEX "equipment_types_category_idx" ON "equipment_types"("category");

-- CreateIndex
CREATE INDEX "equipment_types_isActive_idx" ON "equipment_types"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_equipmentCode_key" ON "equipment"("equipmentCode");

-- CreateIndex
CREATE INDEX "equipment_category_idx" ON "equipment"("category");

-- CreateIndex
CREATE INDEX "equipment_condition_idx" ON "equipment"("condition");

-- CreateIndex
CREATE INDEX "equipment_equipmentTypeId_idx" ON "equipment"("equipmentTypeId");

-- CreateIndex
CREATE INDEX "equipment_isActive_idx" ON "equipment"("isActive");

-- CreateIndex
CREATE INDEX "equipment_compatibility_primaryTypeId_idx" ON "equipment_compatibility"("primaryTypeId");

-- CreateIndex
CREATE INDEX "equipment_compatibility_attachmentTypeId_idx" ON "equipment_compatibility"("attachmentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_compatibility_primaryTypeId_attachmentTypeId_key" ON "equipment_compatibility"("primaryTypeId", "attachmentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "tool_rentals_rentalCode_key" ON "tool_rentals"("rentalCode");

-- CreateIndex
CREATE INDEX "tool_rentals_equipmentId_idx" ON "tool_rentals"("equipmentId");

-- CreateIndex
CREATE INDEX "tool_rentals_farmerId_idx" ON "tool_rentals"("farmerId");

-- CreateIndex
CREATE INDEX "tool_rentals_status_idx" ON "tool_rentals"("status");

-- CreateIndex
CREATE INDEX "tool_rentals_expectedReturnAt_idx" ON "tool_rentals"("expectedReturnAt");

-- CreateIndex
CREATE INDEX "tool_inspections_toolRentalId_idx" ON "tool_inspections"("toolRentalId");

-- CreateIndex
CREATE INDEX "tool_inspections_stage_idx" ON "tool_inspections"("stage");

-- CreateIndex
CREATE UNIQUE INDEX "deposits_depositCode_key" ON "deposits"("depositCode");

-- CreateIndex
CREATE UNIQUE INDEX "deposits_toolRentalId_key" ON "deposits"("toolRentalId");

-- CreateIndex
CREATE INDEX "deposits_farmerId_idx" ON "deposits"("farmerId");

-- CreateIndex
CREATE INDEX "deposits_status_idx" ON "deposits"("status");

-- CreateIndex
CREATE UNIQUE INDEX "deposit_settlements_settlementCode_key" ON "deposit_settlements"("settlementCode");

-- CreateIndex
CREATE UNIQUE INDEX "deposit_settlements_idempotencyKey_key" ON "deposit_settlements"("idempotencyKey");

-- CreateIndex
CREATE INDEX "deposit_settlements_depositId_idx" ON "deposit_settlements"("depositId");

-- CreateIndex
CREATE UNIQUE INDEX "fuel_logs_fuelLogCode_key" ON "fuel_logs"("fuelLogCode");

-- CreateIndex
CREATE UNIQUE INDEX "fuel_logs_idempotencyKey_key" ON "fuel_logs"("idempotencyKey");

-- CreateIndex
CREATE INDEX "fuel_logs_equipmentId_idx" ON "fuel_logs"("equipmentId");

-- CreateIndex
CREATE INDEX "fuel_logs_jobId_idx" ON "fuel_logs"("jobId");

-- CreateIndex
CREATE INDEX "fuel_logs_filledAt_idx" ON "fuel_logs"("filledAt");

-- CreateIndex
CREATE INDEX "fuel_logs_status_idx" ON "fuel_logs"("status");

-- CreateIndex
CREATE UNIQUE INDEX "equipment_meter_history_idempotencyKey_key" ON "equipment_meter_history"("idempotencyKey");

-- CreateIndex
CREATE INDEX "equipment_meter_history_equipmentId_idx" ON "equipment_meter_history"("equipmentId");

-- CreateIndex
CREATE INDEX "equipment_meter_history_recordedAt_idx" ON "equipment_meter_history"("recordedAt");

-- CreateIndex
CREATE INDEX "equipment_meter_history_sourceJobId_idx" ON "equipment_meter_history"("sourceJobId");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_schedules_scheduleCode_key" ON "maintenance_schedules"("scheduleCode");

-- CreateIndex
CREATE INDEX "maintenance_schedules_equipmentId_idx" ON "maintenance_schedules"("equipmentId");

-- CreateIndex
CREATE INDEX "maintenance_schedules_status_idx" ON "maintenance_schedules"("status");

-- CreateIndex
CREATE UNIQUE INDEX "maintenance_records_maintenanceCode_key" ON "maintenance_records"("maintenanceCode");

-- CreateIndex
CREATE INDEX "maintenance_records_equipmentId_idx" ON "maintenance_records"("equipmentId");

-- CreateIndex
CREATE INDEX "maintenance_records_status_idx" ON "maintenance_records"("status");

-- CreateIndex
CREATE INDEX "maintenance_records_scheduledStart_idx" ON "maintenance_records"("scheduledStart");

-- CreateIndex
CREATE UNIQUE INDEX "breakdown_reports_breakdownCode_key" ON "breakdown_reports"("breakdownCode");

-- CreateIndex
CREATE UNIQUE INDEX "breakdown_reports_idempotencyKey_key" ON "breakdown_reports"("idempotencyKey");

-- CreateIndex
CREATE INDEX "breakdown_reports_equipmentId_idx" ON "breakdown_reports"("equipmentId");

-- CreateIndex
CREATE INDEX "breakdown_reports_severity_idx" ON "breakdown_reports"("severity");

-- CreateIndex
CREATE INDEX "breakdown_reports_reportedAt_idx" ON "breakdown_reports"("reportedAt");

-- CreateIndex
CREATE UNIQUE INDEX "repair_tasks_repairCode_key" ON "repair_tasks"("repairCode");

-- CreateIndex
CREATE UNIQUE INDEX "repair_tasks_breakdownReportId_key" ON "repair_tasks"("breakdownReportId");

-- CreateIndex
CREATE INDEX "repair_tasks_equipmentId_idx" ON "repair_tasks"("equipmentId");

-- CreateIndex
CREATE INDEX "repair_tasks_status_idx" ON "repair_tasks"("status");

-- CreateIndex
CREATE INDEX "repair_tasks_assignedMechanicId_idx" ON "repair_tasks"("assignedMechanicId");

-- CreateIndex
CREATE UNIQUE INDEX "spare_parts_partCode_key" ON "spare_parts"("partCode");

-- CreateIndex
CREATE INDEX "spare_parts_supplierId_idx" ON "spare_parts"("supplierId");

-- CreateIndex
CREATE INDEX "spare_parts_isActive_idx" ON "spare_parts"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "spare_part_compatibility_sparePartId_equipmentTypeId_key" ON "spare_part_compatibility"("sparePartId", "equipmentTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_movementCode_key" ON "stock_movements"("movementCode");

-- CreateIndex
CREATE UNIQUE INDEX "stock_movements_idempotencyKey_key" ON "stock_movements"("idempotencyKey");

-- CreateIndex
CREATE INDEX "stock_movements_sparePartId_idx" ON "stock_movements"("sparePartId");

-- CreateIndex
CREATE INDEX "stock_movements_movementType_idx" ON "stock_movements"("movementType");

-- CreateIndex
CREATE INDEX "stock_movements_repairTaskId_idx" ON "stock_movements"("repairTaskId");

-- CreateIndex
CREATE INDEX "stock_movements_performedAt_idx" ON "stock_movements"("performedAt");

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_supplierCode_key" ON "suppliers"("supplierCode");

-- CreateIndex
CREATE INDEX "suppliers_isActive_idx" ON "suppliers"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_poCode_key" ON "purchase_orders"("poCode");

-- CreateIndex
CREATE INDEX "purchase_orders_supplierId_idx" ON "purchase_orders"("supplierId");

-- CreateIndex
CREATE INDEX "purchase_orders_status_idx" ON "purchase_orders"("status");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_items_purchaseOrderId_sparePartId_key" ON "purchase_order_items"("purchaseOrderId", "sparePartId");

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_equipmentTypeId_fkey" FOREIGN KEY ("equipmentTypeId") REFERENCES "equipment_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_compatibility" ADD CONSTRAINT "equipment_compatibility_primaryTypeId_fkey" FOREIGN KEY ("primaryTypeId") REFERENCES "equipment_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_compatibility" ADD CONSTRAINT "equipment_compatibility_attachmentTypeId_fkey" FOREIGN KEY ("attachmentTypeId") REFERENCES "equipment_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_rentals" ADD CONSTRAINT "tool_rentals_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tool_inspections" ADD CONSTRAINT "tool_inspections_toolRentalId_fkey" FOREIGN KEY ("toolRentalId") REFERENCES "tool_rentals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_toolRentalId_fkey" FOREIGN KEY ("toolRentalId") REFERENCES "tool_rentals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposit_settlements" ADD CONSTRAINT "deposit_settlements_depositId_fkey" FOREIGN KEY ("depositId") REFERENCES "deposits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fuel_logs" ADD CONSTRAINT "fuel_logs_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_meter_history" ADD CONSTRAINT "equipment_meter_history_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_schedules" ADD CONSTRAINT "maintenance_schedules_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "maintenance_records" ADD CONSTRAINT "maintenance_records_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "maintenance_schedules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "breakdown_reports" ADD CONSTRAINT "breakdown_reports_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repair_tasks" ADD CONSTRAINT "repair_tasks_breakdownReportId_fkey" FOREIGN KEY ("breakdownReportId") REFERENCES "breakdown_reports"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spare_parts" ADD CONSTRAINT "spare_parts_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spare_part_compatibility" ADD CONSTRAINT "spare_part_compatibility_sparePartId_fkey" FOREIGN KEY ("sparePartId") REFERENCES "spare_parts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "spare_part_compatibility" ADD CONSTRAINT "spare_part_compatibility_equipmentTypeId_fkey" FOREIGN KEY ("equipmentTypeId") REFERENCES "equipment_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_sparePartId_fkey" FOREIGN KEY ("sparePartId") REFERENCES "spare_parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_repairTaskId_fkey" FOREIGN KEY ("repairTaskId") REFERENCES "repair_tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_purchaseOrderId_fkey" FOREIGN KEY ("purchaseOrderId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_sparePartId_fkey" FOREIGN KEY ("sparePartId") REFERENCES "spare_parts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ============================================================================
-- Rohit (Inventory & Maintenance) Concurrency & Integrity Constraints
-- ============================================================================

-- Prevent two simultaneous active/overdue checkouts for the same physical tool
CREATE UNIQUE INDEX "tool_rentals_one_active_per_equipment_idx"
ON "tool_rentals"("equipmentId")
WHERE "status" IN ('CHECKED_OUT', 'OVERDUE');

-- Prevent negative spare parts inventory at the database level
ALTER TABLE "spare_parts"
ADD CONSTRAINT "spare_parts_current_stock_non_negative"
CHECK ("currentStock" >= 0);

-- Prevent negative refundable deposit liability balances
ALTER TABLE "deposits"
ADD CONSTRAINT "deposits_balance_held_non_negative"
CHECK ("balanceHeld" >= 0);
