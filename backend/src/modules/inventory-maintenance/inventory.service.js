import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
function parsePagination(q = {}, allowed = ['createdAt']) { const p = _baseParsePagination(q, 20, 100); return { ...p, search: typeof q.search === 'string' ? q.search.trim() : '', sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0], sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc' }; }
import crypto from 'node:crypto';
import { generateBusinessCode } from '../../shared/codeGen.js';
const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;
import { toDecimal, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import * as notificationAdapter from './adapters/notificationAdapter.js';
import { syncApprovedExpense } from './adapters/financeAdapter.js';
import { recordAuditLog } from '../../middleware/audit.js';
const auditAdapter = { recordAudit: ({ user, action, entityType, entityId, beforeData, afterData, req }) => recordAuditLog({ req, actor: user, action, entityType, entityId, beforeData, afterData }).catch(() => {}) };

const INBOUND_TYPES = new Set(['RECEIPT', 'RETURN', 'ADJUSTMENT_IN']);

async function listSpareParts(query = {}) {
  const { page, limit, skip, search } = parsePagination(query, ['partCode', 'name', 'createdAt']);
  const where = { isActive: true };
  if (query.supplierId) where.supplierId = query.supplierId;
  if (search) {
    where.OR = [
      { partCode: { contains: search, mode: 'insensitive' } },
      { name: { contains: search, mode: 'insensitive' } },
      { category: { contains: search, mode: 'insensitive' } },
      { storageLocation: { contains: search, mode: 'insensitive' } },
    ];
  }

  const [items, total] = await Promise.all([
    prisma.sparePart.findMany({
      where,
      skip,
      take: limit,
      orderBy: { name: 'asc' },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        compatibilities: { include: { equipmentType: { select: { id: true, code: true, name: true } } } },
      },
    }),
    prisma.sparePart.count({ where }),
  ]);

  const enriched = items.map((p) => {
    const stock = toMoneyNumber(p.currentStock);
    const min = toMoneyNumber(p.minStock);
    let stockStatus = 'IN_STOCK';
    if (stock <= 0) stockStatus = 'OUT_OF_STOCK';
    else if (stock <= min) stockStatus = 'LOW_STOCK';
    return { ...p, stockStatus };
  });

  const filtered =
    query.lowStockOnly === 'true'
      ? enriched.filter((p) => p.stockStatus !== 'IN_STOCK')
      : enriched;

  return { items: filtered, meta: buildMeta(page, limit, total) };
}

async function createSparePart(payload, user, req) {
  const { compatibleEquipmentTypeIds = [], ...data } = payload;
  const created = await prisma.$transaction(async (tx) => {
    const part = await tx.sparePart.create({
      data: {
        ...data,
        currentStock: toDecimal(data.currentStock || 0),
        minStock: toDecimal(data.minStock || 0),
        reorderQuantity: toDecimal(data.reorderQuantity || 0),
        unitCost: toDecimal(data.unitCost || 0),
        compatibilities: compatibleEquipmentTypeIds.length
          ? { create: compatibleEquipmentTypeIds.map((equipmentTypeId) => ({ equipmentTypeId })) }
          : undefined,
      },
      include: { supplier: true, compatibilities: { include: { equipmentType: true } } },
    });

    if (Number(data.currentStock || 0) > 0) {
      await tx.stockMovement.create({
        data: {
          movementCode: generateBusinessCode('SM'),
          sparePartId: part.id,
          movementType: 'ADJUSTMENT_IN',
          quantity: toDecimal(data.currentStock),
          unitCost: toDecimal(data.unitCost || 0),
          totalCost: toDecimal(Number(data.currentStock) * Number(data.unitCost || 0)),
          balanceAfter: toDecimal(data.currentStock),
          idempotencyKey: generateIdempotencyKey('part-init', part.id),
          reason: 'Initial opening stock balance',
          performedById: user?.id || null,
        },
      });
    }

    return part;
  });

  await auditAdapter.recordAudit({
    user,
    action: 'SPARE_PART_CREATED',
    entityType: 'SparePart',
    entityId: created.id,
    afterData: { partCode: created.partCode, name: created.name },
    req,
  });

  return created;
}

async function updateSparePart(id, payload, user, req) {
  const { compatibleEquipmentTypeIds, ...data } = payload;
  const existing = await prisma.sparePart.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Spare part not found');

  // Stock balance MUST change only via StockMovement transactions
  delete data.currentStock;

  const updated = await prisma.$transaction(async (tx) => {
    if (Array.isArray(compatibleEquipmentTypeIds)) {
      await tx.sparePartCompatibility.deleteMany({ where: { sparePartId: id } });
      if (compatibleEquipmentTypeIds.length) {
        await tx.sparePartCompatibility.createMany({
          data: compatibleEquipmentTypeIds.map((equipmentTypeId) => ({ sparePartId: id, equipmentTypeId })),
        });
      }
    }
    return tx.sparePart.update({
      where: { id },
      data,
      include: { supplier: true, compatibilities: { include: { equipmentType: true } } },
    });
  });

  await auditAdapter.recordAudit({
    user,
    action: 'SPARE_PART_UPDATED',
    entityType: 'SparePart',
    entityId: id,
    afterData: data,
    req,
  });

  return updated;
}

async function listStockMovements(query = {}) {
  const { page, limit, skip } = parsePagination(query, ['performedAt', 'createdAt']);
  const where = {};
  if (query.sparePartId) where.sparePartId = query.sparePartId;
  if (query.movementType) where.movementType = query.movementType;
  if (query.repairTaskId) where.repairTaskId = query.repairTaskId;

  const [items, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      skip,
      take: limit,
      orderBy: { performedAt: 'desc' },
      include: {
        sparePart: { select: { id: true, partCode: true, name: true, unit: true } },
        repairTask: { select: { id: true, repairCode: true } },
        purchaseOrder: { select: { id: true, poCode: true } },
      },
    }),
    prisma.stockMovement.count({ where }),
  ]);

  return { items, meta: buildMeta(page, limit, total) };
}

async function recordStockMovement(payload, user, req) {
  // Repair & maintenance consumption MUST reference repairTaskId for repair issues
  if (payload.movementType === 'REPAIR_CONSUMPTION' && !payload.repairTaskId) {
    throw errors.badRequest('repairTaskId is required for REPAIR_CONSUMPTION stock movements.');
  }

  const idempotencyKey = payload.idempotencyKey || null;
  if (idempotencyKey) {
    const dup = await prisma.stockMovement.findUnique({ where: { idempotencyKey } });
    if (dup) return { movement: dup, deduplicated: true };
  }

  const result = await prisma.$transaction(async (tx) => {
    // Row-level lock guarantees atomic stock balance check & prevents negative stock
    const rows = await tx.$queryRaw`
      SELECT id, "partCode", name, "currentStock", "unitCost"
      FROM spare_parts WHERE id = ${payload.sparePartId}::uuid FOR UPDATE
    `;
    if (!rows.length) throw errors.notFound('Spare part not found');
    const part = rows[0];

    const current = Number(part.currentStock);
    const qty = Number(payload.quantity);
    const isInbound = INBOUND_TYPES.has(payload.movementType);
    const balanceAfter = isInbound ? Number((current + qty).toFixed(2)) : Number((current - qty).toFixed(2));

    if (balanceAfter < 0) {
      throw errors.conflict(
        `Insufficient stock for ${part.partCode} (${part.name}). Available: ${current}, requested: ${qty}.`,
        'INSUFFICIENT_STOCK'
      );
    }

    const unitCost = payload.unitCost != null ? Number(payload.unitCost) : Number(part.unitCost);
    const totalCost = Number((qty * unitCost).toFixed(2));

    const movement = await tx.stockMovement.create({
      data: {
        movementCode: generateBusinessCode('SM'),
        sparePartId: payload.sparePartId,
        movementType: payload.movementType,
        quantity: toDecimal(qty),
        unitCost: toDecimal(unitCost),
        totalCost: toDecimal(totalCost),
        previousStock: toDecimal(current),
        balanceAfter: toDecimal(balanceAfter),
        repairTaskId: payload.repairTaskId || null,
        referenceNo: payload.referenceNo || null,
        reason: payload.reason || null,
        idempotencyKey,
        performedById: user?.id || null,
      },
      include: { sparePart: true, repairTask: true },
    });

    await tx.sparePart.update({
      where: { id: payload.sparePartId },
      data: { currentStock: toDecimal(balanceAfter) },
    });

    // If tied to a repair task, roll up repair partsCost + totalCost automatically
    if (payload.repairTaskId && payload.movementType === 'REPAIR_CONSUMPTION') {
      const repair = await tx.repairTask.findUnique({ where: { id: payload.repairTaskId } });
      if (repair) {
        const agg = await tx.stockMovement.aggregate({
          where: { repairTaskId: repair.id, movementType: 'REPAIR_CONSUMPTION' },
          _sum: { totalCost: true },
        });
        const newPartsCost = toMoneyNumber(agg._sum.totalCost);
        const newTotal = Number((toMoneyNumber(repair.labourCost) + newPartsCost).toFixed(2));
        await tx.repairTask.update({
          where: { id: repair.id },
          data: { partsCost: toDecimal(newPartsCost), totalCost: toDecimal(newTotal) },
        });
      }
    }

    return { movement, deduplicated: false };
  });

  await auditAdapter.recordAudit({
    user,
    action: 'STOCK_MOVEMENT_RECORDED',
    entityType: 'StockMovement',
    entityId: result.movement.id,
    afterData: {
      movementCode: result.movement.movementCode,
      movementType: payload.movementType,
      quantity: payload.quantity,
      balanceAfter: toMoneyNumber(result.movement.balanceAfter),
    },
    req,
  });

  return result;
}

async function listSuppliers(query = {}) {
  const where = { isActive: true };
  if (query.search) {
    where.OR = [
      { supplierCode: { contains: query.search, mode: 'insensitive' } },
      { name: { contains: query.search, mode: 'insensitive' } },
      { phone: { contains: query.search, mode: 'insensitive' } },
    ];
  }
  return prisma.supplier.findMany({
    where,
    orderBy: { name: 'asc' },
    include: { _count: { select: { spareParts: true, purchaseOrders: true } } },
  });
}

async function createSupplier(data, user, req) {
  const created = await prisma.supplier.create({
    data: { ...data, email: data.email || null },
  });
  await auditAdapter.recordAudit({
    user,
    action: 'SUPPLIER_CREATED',
    entityType: 'Supplier',
    entityId: created.id,
    afterData: { supplierCode: created.supplierCode, name: created.name },
    req,
  });
  return created;
}

async function updateSupplier(id, data, user, req) {
  const existing = await prisma.supplier.findUnique({ where: { id } });
  if (!existing) throw errors.notFound('Supplier not found');
  const updated = await prisma.supplier.update({
    where: { id },
    data: { ...data, email: data.email === '' ? null : data.email },
  });
  await auditAdapter.recordAudit({
    user,
    action: 'SUPPLIER_UPDATED',
    entityType: 'Supplier',
    entityId: id,
    afterData: data,
    req,
  });
  return updated;
}

async function listPurchaseOrders(query = {}) {
  const where = {};
  if (query.status) where.status = query.status;
  if (query.supplierId) where.supplierId = query.supplierId;
  return prisma.purchaseOrder.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      supplier: true,
      items: { include: { sparePart: true } },
    },
  });
}

async function createPurchaseOrder(payload, user, req) {
  const supplier = await prisma.supplier.findUnique({ where: { id: payload.supplierId } });
  if (!supplier) throw errors.notFound('Supplier not found');

  const itemsData = payload.items.map((item) => ({
    sparePartId: item.sparePartId,
    orderedQuantity: toDecimal(item.orderedQuantity),
    receivedQuantity: toDecimal(0),
    unitCost: toDecimal(item.unitCost),
    lineTotal: toDecimal(Number((Number(item.orderedQuantity) * Number(item.unitCost)).toFixed(2))),
    notes: item.notes || null,
  }));

  const totalAmount = itemsData.reduce((sum, i) => sum + toMoneyNumber(i.lineTotal), 0);

  const created = await prisma.purchaseOrder.create({
    data: {
      poCode: generateBusinessCode('PO'),
      supplierId: payload.supplierId,
      status: payload.status || 'ORDERED',
      orderedAt: payload.status === 'DRAFT' ? null : new Date(),
      expectedDate: payload.expectedDate ? new Date(payload.expectedDate) : null,
      totalAmount: toDecimal(totalAmount),
      notes: payload.notes || null,
      createdById: user?.id || null,
      items: { create: itemsData },
    },
    include: { supplier: true, items: { include: { sparePart: true } } },
  });

  await auditAdapter.recordAudit({
    user,
    action: 'PURCHASE_ORDER_CREATED',
    entityType: 'PurchaseOrder',
    entityId: created.id,
    afterData: { poCode: created.poCode, totalAmount },
    req,
  });

  return created;
}

async function receivePurchaseOrder(poId, payload, user, req) {
  // Prevent duplicate stock receipts via idempotency key per PO receipt batch
  const existingMovement = await prisma.stockMovement.findFirst({
    where: {
      purchaseOrderId: poId,
      idempotencyKey: { startsWith: `po-receipt:${payload.idempotencyKey}:` },
    },
  });
  if (existingMovement) {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id: poId },
      include: { supplier: true, items: { include: { sparePart: true } } },
    });
    return { purchaseOrder: po, deduplicated: true };
  }

  const updatedPo = await prisma.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUnique({
      where: { id: poId },
      include: { items: true },
    });
    if (!po) throw errors.notFound('Purchase order not found');
    if (po.status === 'RECEIVED' || po.status === 'CANCELLED') {
      throw errors.conflict(`Purchase order ${po.poCode} is already ${po.status}.`);
    }

    for (const recv of payload.items) {
      const poItem = po.items.find((i) => i.id === recv.purchaseOrderItemId);
      if (!poItem) throw errors.notFound(`Purchase order item ${recv.purchaseOrderItemId} not found`);

      const ordered = toMoneyNumber(poItem.orderedQuantity);
      const already = toMoneyNumber(poItem.receivedQuantity);
      const newReceived = Number((already + Number(recv.receivedQuantity)).toFixed(2));
      if (newReceived > ordered + 0.001) {
        throw errors.unprocessable(`Cannot receive ${recv.receivedQuantity} units; only ${(ordered - already).toFixed(2)} remaining on PO line.`
        );
      }

      const partRows = await tx.$queryRaw`
        SELECT id, "currentStock" FROM spare_parts WHERE id = ${poItem.sparePartId}::uuid FOR UPDATE
      `;
      const currentStock = Number(partRows[0].currentStock);
      const balanceAfter = Number((currentStock + Number(recv.receivedQuantity)).toFixed(2));
      const unitCost = toMoneyNumber(poItem.unitCost);

      await tx.stockMovement.create({
        data: {
          movementCode: generateBusinessCode('SM'),
          sparePartId: poItem.sparePartId,
          movementType: 'RECEIPT',
          quantity: toDecimal(recv.receivedQuantity),
          unitCost: toDecimal(unitCost),
          totalCost: toDecimal(Number((Number(recv.receivedQuantity) * unitCost).toFixed(2))),
          previousStock: toDecimal(currentStock),
          balanceAfter: toDecimal(balanceAfter),
          purchaseOrderId: poId,
          idempotencyKey: `po-receipt:${payload.idempotencyKey}:${poItem.id}`,
          referenceNo: payload.referenceNo || po.poCode,
          reason: `Goods received against ${po.poCode}`,
          performedById: user?.id || null,
        },
      });

      await tx.sparePart.update({
        where: { id: poItem.sparePartId },
        data: { currentStock: toDecimal(balanceAfter), unitCost: toDecimal(unitCost) },
      });

      await tx.purchaseOrderItem.update({
        where: { id: poItem.id },
        data: { receivedQuantity: toDecimal(newReceived) },
      });
    }

    const refreshedItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: poId } });
    const allReceived = refreshedItems.every(
      (i) => toMoneyNumber(i.receivedQuantity) >= toMoneyNumber(i.orderedQuantity)
    );

    return tx.purchaseOrder.update({
      where: { id: poId },
      data: {
        status: allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
        receivedAt: allReceived ? new Date() : po.receivedAt,
      },
      include: { supplier: true, items: { include: { sparePart: true } } },
    });
  });

  // Notify mechanics whose repairs are WAITING_FOR_PARTS that stock arrived
  const waitingRepairs = await prisma.repairTask.findMany({
    where: { status: 'WAITING_FOR_PARTS' },
    include: { breakdownReport: { include: { equipment: true } } },
  });
  for (const rep of waitingRepairs) {
    await notificationAdapter.sendNotification({
      eventType: 'SPARE_PARTS_RECEIVED',
      channel: 'IN_APP',
      language: 'en',
      recipientType: 'MECHANIC',
      recipientId: rep.assignedMechanicId || null,
      recipientName: rep.assignedMechanicName || 'Mechanic Team',
      message: `Spare parts received on ${updatedPo.poCode}. Repair ${rep.repairCode} (${rep.breakdownReport?.equipment?.equipmentCode}) may resume.`,
      sourceEntityType: 'PurchaseOrder',
      sourceEntityId: updatedPo.id,
      metadata: { repairCode: rep.repairCode },
    });
  }

  // Sync idempotent SPARE_PARTS expense to Daksh's Finance module on receipt
  const receiptBatchTotal = payload.items.reduce((sum, recv) => {
    const line = updatedPo.items.find((i) => i.id === recv.purchaseOrderItemId);
    return sum + Number(recv.receivedQuantity) * toMoneyNumber(line?.unitCost || 0);
  }, 0);
  if (receiptBatchTotal > 0) {
    const expenseSync = await syncApprovedExpense({
      sourceModule: 'ROHIT_SPARES',
      sourceRecordId: `${poId}:${payload.idempotencyKey}`,
      category: 'SPARE_PARTS',
      amount: Number(receiptBatchTotal.toFixed(2)),
      vendorName: updatedPo.supplier?.name || null,
      billNumber: payload.referenceNo || updatedPo.poCode,
      expenseDate: new Date(),
      description: `Spare parts received against PO ${updatedPo.poCode} (${payload.idempotencyKey})`,
      req,
    });
    if (expenseSync.expenseId) {
      await prisma.purchaseOrder.update({
        where: { id: poId },
        data: { expenseId: expenseSync.expenseId, expenseSyncedAt: new Date() },
      });
    }
  }

  await auditAdapter.recordAudit({
    user,
    action: 'PURCHASE_ORDER_RECEIVED',
    entityType: 'PurchaseOrder',
    entityId: poId,
    afterData: { poCode: updatedPo.poCode, status: updatedPo.status, idempotencyKey: payload.idempotencyKey },
    req,
  });

  return { purchaseOrder: updatedPo, waitingRepairsNotified: waitingRepairs.length, deduplicated: false };
}


export { listSpareParts, createSparePart, updateSparePart, listStockMovements, recordStockMovement, listSuppliers, createSupplier, updateSupplier, listPurchaseOrders, createPurchaseOrder, receivePurchaseOrder };

