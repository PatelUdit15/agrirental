-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "RoleCode" AS ENUM ('SUPER_ADMIN', 'ACCOUNTANT', 'BOOKING_MANAGER', 'FLEET_MANAGER', 'OPERATOR', 'INVENTORY_MANAGER', 'MECHANIC');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('SMS', 'WHATSAPP', 'EMAIL', 'IN_APP');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('QUEUED', 'SIMULATED', 'SENT', 'DELIVERED', 'FAILED');

-- CreateEnum
CREATE TYPE "InvoiceBillingType" AS ENUM ('INDIVIDUAL', 'CONSOLIDATED', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'CANCELLED', 'ADJUSTED');

-- CreateEnum
CREATE TYPE "InvoiceSourceType" AS ENUM ('JOB', 'TOOL_RENTAL', 'ADDITIONAL_CHARGE', 'DISCOUNT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "BillingUnit" AS ENUM ('HOUR', 'ACRE', 'DAY', 'FIXED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'UPI', 'CREDIT_HARVEST', 'BANK_TRANSFER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REVERSED', 'FAILED');

-- CreateEnum
CREATE TYPE "AllocationStatus" AS ENUM ('ACTIVE', 'REVERSED');

-- CreateEnum
CREATE TYPE "TransactionType" AS ENUM ('INVOICE_DEBIT', 'INVOICE_ADJUSTMENT_DEBIT', 'INVOICE_ADJUSTMENT_CREDIT', 'PAYMENT_CREDIT', 'PAYMENT_REVERSAL_DEBIT', 'DEPOSIT_LIABILITY', 'DEPOSIT_REFUND', 'DEPOSIT_DAMAGE_DEDUCTION', 'OPERATING_EXPENSE', 'CAPITAL_EXPENSE', 'PAYROLL_EXPENSE', 'LOAN_DISBURSEMENT', 'LOAN_PRINCIPAL_REPAYMENT', 'LOAN_INTEREST_EXPENSE', 'SUBSIDY_RECEIVED');

-- CreateEnum
CREATE TYPE "TransactionDirection" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "ExpenseCategory" AS ENUM ('DIESEL', 'MAINTENANCE', 'REPAIRS', 'SPARE_PARTS', 'OPERATOR_WAGES', 'TRANSPORTATION', 'LOAN_INTEREST', 'OTHER_OPERATIONAL', 'EQUIPMENT_PURCHASE');

-- CreateEnum
CREATE TYPE "ExpenseClass" AS ENUM ('OPERATING', 'CAPITAL');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('RECORDED', 'APPROVED', 'VOIDED');

-- CreateEnum
CREATE TYPE "ExpenseSourceModule" AS ENUM ('MANUAL', 'ROHIT_FUEL', 'ROHIT_MAINTENANCE', 'ROHIT_SPARES', 'PAYROLL', 'LOAN_EMI');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('DRAFT', 'APPROVED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayrollItemStatus" AS ENUM ('PENDING', 'APPROVED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LoanStatus" AS ENUM ('ACTIVE', 'CLOSED', 'DEFAULTED');

-- CreateEnum
CREATE TYPE "EmiStatus" AS ENUM ('PENDING', 'PARTIAL', 'PAID', 'OVERDUE');

-- CreateEnum
CREATE TYPE "SubsidyStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_VERIFICATION', 'APPROVED', 'RECEIVED', 'REJECTED');

-- CreateTable
CREATE TABLE "roles" (
    "id" UUID NOT NULL,
    "code" "RoleCode" NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "roles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permissions" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "module" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "roleId" UUID NOT NULL,
    "permissionId" UUID NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("roleId","permissionId")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "employeeCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "passwordHash" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
    "lastLoginAt" TIMESTAMP(3),
    "roleId" UUID NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "familyId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "replacedById" UUID,
    "createdByIp" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "actorEmail" TEXT,
    "actorRole" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT,
    "beforeData" JSONB,
    "afterData" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_settings" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "description" TEXT,
    "value" JSONB NOT NULL,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "system_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_templates" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'hi',
    "subject" TEXT,
    "bodyTemplate" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "templateId" UUID,
    "eventType" TEXT NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'hi',
    "recipientType" TEXT NOT NULL,
    "recipientId" TEXT,
    "recipientName" TEXT,
    "recipientAddress" TEXT,
    "subject" TEXT,
    "message" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'QUEUED',
    "providerName" TEXT NOT NULL DEFAULT 'SIMULATED_ADAPTER',
    "providerMessageId" TEXT,
    "errorMessage" TEXT,
    "triggerModule" TEXT,
    "sourceEntityType" TEXT,
    "sourceEntityId" TEXT,
    "metadata" JSONB,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "invoiceNumber" TEXT NOT NULL,
    "farmerId" TEXT NOT NULL,
    "farmerNameSnapshot" TEXT NOT NULL,
    "villageId" TEXT,
    "villageNameSnapshot" TEXT,
    "bookingId" TEXT,
    "groupBookingId" TEXT,
    "billingType" "InvoiceBillingType" NOT NULL DEFAULT 'INDIVIDUAL',
    "originalInvoiceId" UUID,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "subtotal" DECIMAL(14,2) NOT NULL,
    "additionalChargesTotal" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "taxableAmount" DECIMAL(14,2) NOT NULL,
    "taxRate" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalAmount" DECIMAL(14,2) NOT NULL,
    "paidAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "outstandingAmount" DECIMAL(14,2) NOT NULL,
    "isTaxExemptApplied" BOOLEAN NOT NULL DEFAULT false,
    "taxRuleSnapshot" JSONB,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3),
    "expectedMandiDate" TIMESTAMP(3),
    "notes" TEXT,
    "idempotencyKey" TEXT,
    "createdById" UUID,
    "approvedById" UUID,
    "cancelledAt" TIMESTAMP(3),
    "cancellationReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_items" (
    "id" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "sourceType" "InvoiceSourceType" NOT NULL,
    "sourceId" TEXT,
    "isActiveBilling" BOOLEAN NOT NULL DEFAULT true,
    "bookingId" TEXT,
    "serviceCode" TEXT,
    "serviceName" TEXT NOT NULL,
    "billingUnit" "BillingUnit" NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unitRate" DECIMAL(14,2) NOT NULL,
    "groupRateApplied" BOOLEAN NOT NULL DEFAULT false,
    "discountAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(14,2) NOT NULL,
    "primaryEquipmentId" TEXT,
    "primaryEquipmentCode" TEXT,
    "primaryEquipmentName" TEXT,
    "attachmentEquipmentId" TEXT,
    "attachmentEquipmentCode" TEXT,
    "attachmentEquipmentName" TEXT,
    "operatorId" TEXT,
    "operatorNameSnapshot" TEXT,
    "workDate" TIMESTAMP(3),
    "verificationRef" TEXT,
    "isVerifiedWork" BOOLEAN NOT NULL DEFAULT false,
    "rateSnapshot" JSONB,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "paymentNumber" TEXT NOT NULL,
    "farmerId" TEXT NOT NULL,
    "farmerNameSnapshot" TEXT NOT NULL,
    "villageId" TEXT,
    "villageNameSnapshot" TEXT,
    "method" "PaymentMethod" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'CONFIRMED',
    "amount" DECIMAL(14,2) NOT NULL,
    "allocatedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "unallocatedAmount" DECIMAL(14,2) NOT NULL,
    "referenceNumber" TEXT,
    "upiTransactionRef" TEXT,
    "isManualVerification" BOOLEAN NOT NULL DEFAULT false,
    "verifiedById" UUID,
    "verifiedAt" TIMESTAMP(3),
    "collectedById" UUID,
    "collectedByName" TEXT,
    "collectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expectedMandiDate" TIMESTAMP(3),
    "notes" TEXT,
    "reversalReason" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reversedById" UUID,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "paymentId" UUID NOT NULL,
    "invoiceId" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "AllocationStatus" NOT NULL DEFAULT 'ACTIVE',
    "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "allocatedById" UUID,
    "reversedAt" TIMESTAMP(3),
    "notes" TEXT,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "financial_transactions" (
    "id" UUID NOT NULL,
    "txnNumber" TEXT NOT NULL,
    "farmerId" TEXT,
    "farmerNameSnapshot" TEXT,
    "villageId" TEXT,
    "villageNameSnapshot" TEXT,
    "equipmentId" TEXT,
    "type" "TransactionType" NOT NULL,
    "direction" "TransactionDirection" NOT NULL,
    "affectsRevenue" BOOLEAN NOT NULL DEFAULT false,
    "affectsCashFlow" BOOLEAN NOT NULL DEFAULT false,
    "affectsFarmerLedger" BOOLEAN NOT NULL DEFAULT false,
    "amount" DECIMAL(14,2) NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueDate" TIMESTAMP(3),
    "expectedMandiDate" TIMESTAMP(3),
    "referenceType" TEXT NOT NULL,
    "referenceId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "metadata" JSONB,
    "idempotencyKey" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "financial_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "expenseNumber" TEXT NOT NULL,
    "category" "ExpenseCategory" NOT NULL,
    "expenseClass" "ExpenseClass" NOT NULL DEFAULT 'OPERATING',
    "amount" DECIMAL(14,2) NOT NULL,
    "quantity" DECIMAL(12,3),
    "unitLabel" TEXT,
    "unitCost" DECIMAL(14,2),
    "equipmentId" TEXT,
    "equipmentCodeSnapshot" TEXT,
    "equipmentNameSnapshot" TEXT,
    "jobId" TEXT,
    "vendorName" TEXT,
    "billNumber" TEXT,
    "expenseDate" TIMESTAMP(3) NOT NULL,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'APPROVED',
    "sourceModule" "ExpenseSourceModule" NOT NULL DEFAULT 'MANUAL',
    "sourceRecordId" TEXT,
    "description" TEXT NOT NULL,
    "receiptUrl" TEXT,
    "notes" TEXT,
    "idempotencyKey" TEXT,
    "createdById" UUID,
    "approvedById" UUID,
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payrolls" (
    "id" UUID NOT NULL,
    "payrollNumber" TEXT NOT NULL,
    "periodLabel" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'DRAFT',
    "totalPayableHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "totalOvertimeHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "totalGrossAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalAdjustments" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalNetAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "approvedById" UUID,
    "approvedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paymentMethod" TEXT,
    "paymentRef" TEXT,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payrolls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_items" (
    "id" UUID NOT NULL,
    "payrollId" UUID NOT NULL,
    "operatorId" TEXT NOT NULL,
    "operatorCodeSnapshot" TEXT,
    "operatorNameSnapshot" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "approvedPayableHours" DECIMAL(12,3) NOT NULL,
    "reportedEngineHours" DECIMAL(12,3),
    "hourlyWage" DECIMAL(14,2) NOT NULL,
    "overtimeHours" DECIMAL(12,3) NOT NULL DEFAULT 0,
    "overtimeRate" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "baseAmount" DECIMAL(14,2) NOT NULL,
    "overtimeAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adjustmentAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "adjustmentReason" TEXT,
    "netAmount" DECIMAL(14,2) NOT NULL,
    "sourceJobRefs" JSONB,
    "paymentStatus" "PayrollItemStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "paymentRef" TEXT,
    "idempotencyKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" UUID NOT NULL,
    "loanNumber" TEXT NOT NULL,
    "lenderName" TEXT NOT NULL,
    "accountRef" TEXT,
    "equipmentId" TEXT,
    "equipmentCodeSnapshot" TEXT,
    "equipmentNameSnapshot" TEXT NOT NULL,
    "principalAmount" DECIMAL(14,2) NOT NULL,
    "annualInterestRate" DECIMAL(7,4) NOT NULL,
    "tenureMonths" INTEGER NOT NULL,
    "emiAmount" DECIMAL(14,2) NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "firstDueDate" TIMESTAMP(3) NOT NULL,
    "status" "LoanStatus" NOT NULL DEFAULT 'ACTIVE',
    "totalPrincipalPaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "totalInterestPaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "outstandingPrincipal" DECIMAL(14,2) NOT NULL,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emi_installments" (
    "id" UUID NOT NULL,
    "loanId" UUID NOT NULL,
    "installmentNumber" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "openingPrincipal" DECIMAL(14,2) NOT NULL,
    "principalComponent" DECIMAL(14,2) NOT NULL,
    "interestComponent" DECIMAL(14,2) NOT NULL,
    "totalEmi" DECIMAL(14,2) NOT NULL,
    "paidAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "principalPaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "interestPaid" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "status" "EmiStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMP(3),
    "paymentMethod" TEXT,
    "paymentRef" TEXT,
    "interestExpenseId" UUID,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emi_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "subsidy_claims" (
    "id" UUID NOT NULL,
    "claimNumber" TEXT NOT NULL,
    "schemeName" TEXT NOT NULL,
    "equipmentId" TEXT,
    "equipmentCodeSnapshot" TEXT,
    "equipmentNameSnapshot" TEXT NOT NULL,
    "purchaseAmount" DECIMAL(14,2) NOT NULL,
    "eligiblePurchaseAmount" DECIMAL(14,2) NOT NULL,
    "subsidyPercentage" DECIMAL(7,4) NOT NULL,
    "expectedSubsidyAmount" DECIMAL(14,2) NOT NULL,
    "approvedAmount" DECIMAL(14,2),
    "receivedAmount" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "applicationDate" TIMESTAMP(3) NOT NULL,
    "approvalDate" TIMESTAMP(3),
    "receivedDate" TIMESTAMP(3),
    "status" "SubsidyStatus" NOT NULL DEFAULT 'DRAFT',
    "governmentRef" TEXT,
    "supportingDocs" JSONB,
    "remarks" TEXT,
    "receiptTransactionId" UUID,
    "createdById" UUID,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subsidy_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "roles_code_key" ON "roles"("code");

-- CreateIndex
CREATE UNIQUE INDEX "permissions_code_key" ON "permissions"("code");

-- CreateIndex
CREATE INDEX "permissions_module_idx" ON "permissions"("module");

-- CreateIndex
CREATE UNIQUE INDEX "users_employeeCode_key" ON "users"("employeeCode");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_roleId_idx" ON "users"("roleId");

-- CreateIndex
CREATE INDEX "users_isActive_idx" ON "users"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_tokenHash_key" ON "refresh_tokens"("tokenHash");

-- CreateIndex
CREATE INDEX "refresh_tokens_userId_idx" ON "refresh_tokens"("userId");

-- CreateIndex
CREATE INDEX "refresh_tokens_familyId_idx" ON "refresh_tokens"("familyId");

-- CreateIndex
CREATE INDEX "refresh_tokens_expiresAt_idx" ON "refresh_tokens"("expiresAt");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_idx" ON "audit_logs"("actorId");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_idx" ON "audit_logs"("entityType", "entityId");

-- CreateIndex
CREATE INDEX "audit_logs_action_idx" ON "audit_logs"("action");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "system_settings_key_key" ON "system_settings"("key");

-- CreateIndex
CREATE INDEX "system_settings_category_idx" ON "system_settings"("category");

-- CreateIndex
CREATE UNIQUE INDEX "notification_templates_code_key" ON "notification_templates"("code");

-- CreateIndex
CREATE INDEX "notification_templates_eventType_channel_language_idx" ON "notification_templates"("eventType", "channel", "language");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_code_key" ON "notifications"("code");

-- CreateIndex
CREATE INDEX "notifications_status_idx" ON "notifications"("status");

-- CreateIndex
CREATE INDEX "notifications_eventType_idx" ON "notifications"("eventType");

-- CreateIndex
CREATE INDEX "notifications_recipientType_recipientId_idx" ON "notifications"("recipientType", "recipientId");

-- CreateIndex
CREATE INDEX "notifications_createdAt_idx" ON "notifications"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_invoiceNumber_key" ON "invoices"("invoiceNumber");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_idempotencyKey_key" ON "invoices"("idempotencyKey");

-- CreateIndex
CREATE INDEX "invoices_farmerId_idx" ON "invoices"("farmerId");

-- CreateIndex
CREATE INDEX "invoices_villageId_idx" ON "invoices"("villageId");

-- CreateIndex
CREATE INDEX "invoices_status_idx" ON "invoices"("status");

-- CreateIndex
CREATE INDEX "invoices_issuedAt_idx" ON "invoices"("issuedAt");

-- CreateIndex
CREATE INDEX "invoices_dueDate_idx" ON "invoices"("dueDate");

-- CreateIndex
CREATE INDEX "invoice_items_invoiceId_idx" ON "invoice_items"("invoiceId");

-- CreateIndex
CREATE INDEX "invoice_items_sourceType_sourceId_idx" ON "invoice_items"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "invoice_items_primaryEquipmentId_idx" ON "invoice_items"("primaryEquipmentId");

-- CreateIndex
CREATE INDEX "invoice_items_attachmentEquipmentId_idx" ON "invoice_items"("attachmentEquipmentId");

-- CreateIndex
CREATE INDEX "invoice_items_workDate_idx" ON "invoice_items"("workDate");

-- CreateIndex
CREATE UNIQUE INDEX "payments_paymentNumber_key" ON "payments"("paymentNumber");

-- CreateIndex
CREATE UNIQUE INDEX "payments_upiTransactionRef_key" ON "payments"("upiTransactionRef");

-- CreateIndex
CREATE UNIQUE INDEX "payments_idempotencyKey_key" ON "payments"("idempotencyKey");

-- CreateIndex
CREATE INDEX "payments_farmerId_idx" ON "payments"("farmerId");

-- CreateIndex
CREATE INDEX "payments_villageId_idx" ON "payments"("villageId");

-- CreateIndex
CREATE INDEX "payments_method_idx" ON "payments"("method");

-- CreateIndex
CREATE INDEX "payments_status_idx" ON "payments"("status");

-- CreateIndex
CREATE INDEX "payments_collectedAt_idx" ON "payments"("collectedAt");

-- CreateIndex
CREATE INDEX "payment_allocations_paymentId_idx" ON "payment_allocations"("paymentId");

-- CreateIndex
CREATE INDEX "payment_allocations_invoiceId_idx" ON "payment_allocations"("invoiceId");

-- CreateIndex
CREATE INDEX "payment_allocations_status_idx" ON "payment_allocations"("status");

-- CreateIndex
CREATE UNIQUE INDEX "financial_transactions_txnNumber_key" ON "financial_transactions"("txnNumber");

-- CreateIndex
CREATE UNIQUE INDEX "financial_transactions_idempotencyKey_key" ON "financial_transactions"("idempotencyKey");

-- CreateIndex
CREATE INDEX "financial_transactions_farmerId_occurredAt_idx" ON "financial_transactions"("farmerId", "occurredAt");

-- CreateIndex
CREATE INDEX "financial_transactions_villageId_idx" ON "financial_transactions"("villageId");

-- CreateIndex
CREATE INDEX "financial_transactions_type_idx" ON "financial_transactions"("type");

-- CreateIndex
CREATE INDEX "financial_transactions_occurredAt_idx" ON "financial_transactions"("occurredAt");

-- CreateIndex
CREATE INDEX "financial_transactions_referenceType_referenceId_idx" ON "financial_transactions"("referenceType", "referenceId");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_expenseNumber_key" ON "expenses"("expenseNumber");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_idempotencyKey_key" ON "expenses"("idempotencyKey");

-- CreateIndex
CREATE INDEX "expenses_category_idx" ON "expenses"("category");

-- CreateIndex
CREATE INDEX "expenses_expenseClass_idx" ON "expenses"("expenseClass");

-- CreateIndex
CREATE INDEX "expenses_status_idx" ON "expenses"("status");

-- CreateIndex
CREATE INDEX "expenses_equipmentId_idx" ON "expenses"("equipmentId");

-- CreateIndex
CREATE INDEX "expenses_expenseDate_idx" ON "expenses"("expenseDate");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_sourceModule_sourceRecordId_key" ON "expenses"("sourceModule", "sourceRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "payrolls_payrollNumber_key" ON "payrolls"("payrollNumber");

-- CreateIndex
CREATE INDEX "payrolls_periodStart_periodEnd_idx" ON "payrolls"("periodStart", "periodEnd");

-- CreateIndex
CREATE INDEX "payrolls_status_idx" ON "payrolls"("status");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_items_idempotencyKey_key" ON "payroll_items"("idempotencyKey");

-- CreateIndex
CREATE INDEX "payroll_items_paymentStatus_idx" ON "payroll_items"("paymentStatus");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_items_payrollId_operatorId_key" ON "payroll_items"("payrollId", "operatorId");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_items_operatorId_periodStart_periodEnd_key" ON "payroll_items"("operatorId", "periodStart", "periodEnd");

-- CreateIndex
CREATE UNIQUE INDEX "loans_loanNumber_key" ON "loans"("loanNumber");

-- CreateIndex
CREATE INDEX "loans_status_idx" ON "loans"("status");

-- CreateIndex
CREATE INDEX "loans_equipmentId_idx" ON "loans"("equipmentId");

-- CreateIndex
CREATE INDEX "emi_installments_dueDate_idx" ON "emi_installments"("dueDate");

-- CreateIndex
CREATE INDEX "emi_installments_status_idx" ON "emi_installments"("status");

-- CreateIndex
CREATE UNIQUE INDEX "emi_installments_loanId_installmentNumber_key" ON "emi_installments"("loanId", "installmentNumber");

-- CreateIndex
CREATE UNIQUE INDEX "subsidy_claims_claimNumber_key" ON "subsidy_claims"("claimNumber");

-- CreateIndex
CREATE INDEX "subsidy_claims_status_idx" ON "subsidy_claims"("status");

-- CreateIndex
CREATE INDEX "subsidy_claims_equipmentId_idx" ON "subsidy_claims"("equipmentId");

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permissionId_fkey" FOREIGN KEY ("permissionId") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "roles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "notification_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_originalInvoiceId_fkey" FOREIGN KEY ("originalInvoiceId") REFERENCES "invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_items" ADD CONSTRAINT "invoice_items_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_items" ADD CONSTRAINT "payroll_items_payrollId_fkey" FOREIGN KEY ("payrollId") REFERENCES "payrolls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emi_installments" ADD CONSTRAINT "emi_installments_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Partial unique index: prevent duplicate active billing of the same JOB or TOOL_RENTAL
CREATE UNIQUE INDEX IF NOT EXISTS "uq_invoice_item_active_source" ON "invoice_items" ("sourceType", "sourceId") WHERE "sourceId" IS NOT NULL AND "isActiveBilling" = true AND "sourceType" IN ('JOB', 'TOOL_RENTAL');

