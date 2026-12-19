import { prisma } from '../../../config/db.js';
import { createExpense } from '../../finance/expenses/expenses.service.js';

// Idempotently posts approved operational expenses from Rohit's module directly into
// Daksh's authoritative public.expenses table (ROHIT_FUEL, ROHIT_MAINTENANCE, ROHIT_SPARES).
// Never creates a duplicate finance ledger.
export async function syncApprovedExpense({
  sourceModule,
  sourceRecordId,
  category,
  amount,
  quantity = null,
  unitLabel = null,
  unitCost = null,
  equipment = null,
  jobId = null,
  vendorName = null,
  billNumber = null,
  expenseDate = new Date(),
  description,
  receiptUrl = null,
  notes = null,
  req = null,
}) {
  const numericAmount = Number(amount || 0);
  if (numericAmount <= 0) {
    return { synced: false, skipped: true, reason: 'ZERO_AMOUNT' };
  }

  // Deduplicate before calling createExpense
  const existing = await prisma.expense.findFirst({
    where: { sourceModule, sourceRecordId: String(sourceRecordId) },
    select: { id: true, expenseNumber: true },
  });
  if (existing) {
    return { synced: true, deduplicated: true, expenseId: existing.id, expenseNumber: existing.expenseNumber };
  }

  try {
    const created = await createExpense({
      data: {
        category,
        expenseClass: 'OPERATING',
        amount: numericAmount,
        quantity: quantity != null ? Number(quantity) : null,
        unitLabel,
        unitCost: unitCost != null ? Number(unitCost) : null,
        equipmentId: equipment?.id || null,
        equipmentCodeSnapshot: equipment?.equipmentCode || null,
        equipmentNameSnapshot: equipment?.name || null,
        jobId: jobId || null,
        vendorName: vendorName || null,
        billNumber: billNumber || null,
        expenseDate: new Date(expenseDate).toISOString(),
        sourceModule,
        sourceRecordId: String(sourceRecordId),
        description,
        receiptUrl,
        notes,
        idempotencyKey: `rohit:${sourceModule}:${sourceRecordId}`,
      },
      req,
    });
    return { synced: true, deduplicated: false, expenseId: created.id, expenseNumber: created.expenseNumber };
  } catch (err) {
    if (err?.code === 'DUPLICATE_SOURCE_EXPENSE' || err?.code === 'DUPLICATE_EXPENSE_REQUEST') {
      const found = await prisma.expense.findFirst({
        where: { sourceModule, sourceRecordId: String(sourceRecordId) },
        select: { id: true, expenseNumber: true },
      });
      return { synced: true, deduplicated: true, expenseId: found?.id || null, expenseNumber: found?.expenseNumber || null };
    }
    console.error('[financeAdapter] Expense sync failed:', {
      sourceModule,
      sourceRecordId,
      category,
      amount: numericAmount,
      error: err.message,
    });
    return {
      synced: false,
      failed: true,
      error: err.message,
      attemptedAt: new Date().toISOString(),
    };
  }
}
