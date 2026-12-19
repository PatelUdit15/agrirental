import { prisma } from '../../config/db.js';
import { Errors as errors } from '../../shared/AppError.js';
import { parsePagination as _baseParsePagination, buildPaginationMeta as buildMeta } from '../../shared/apiResponse.js';
function parsePagination(q = {}, allowed = ['createdAt']) { const p = _baseParsePagination(q, 20, 100); return { ...p, search: typeof q.search === 'string' ? q.search.trim() : '', sortBy: allowed.includes(q.sortBy) ? q.sortBy : allowed[0], sortOrder: q.sortOrder === 'asc' ? 'asc' : 'desc' }; }
import crypto from 'node:crypto';
import { generateBusinessCode } from '../../shared/codeGen.js';
const generateIdempotencyKey = (scope, part) => `${scope}:${part || crypto.randomUUID()}`;
import { ZERO, toDecimal, roundMoney, moneyNum as toMoneyNumber } from '../../shared/decimal.js';
import * as notificationAdapter from './adapters/notificationAdapter.js';
import { recordAuditLog } from '../../middleware/audit.js';
const auditAdapter = { recordAudit: ({ user, action, entityType, entityId, beforeData, afterData, req, tx }) => recordAuditLog({ req, tx, actor: user, action, entityType, entityId, beforeData, afterData }).catch(() => {}) };

const INBOUND_TYPES = new Set(['RECEIPT', 'RETURN', 'ADJUSTMENT_IN']);
const REASON_REQUIRED_TYPES = new Set(['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'WRITE_OFF', 'DAMAGED_STOCK', 'RETURN']);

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

  const enrichPart = (p) => {
    const stock = toDecimal(p.currentStock);
    const min = toDecimal(p.minStock);
    let stockStatus = 'IN_STOCK';
    if (stock.lte(ZERO)) stockStatus = 'OUT_OF_STOCK';
    else if (stock.lte(min)) stockStatus = 'LOW_STOCK';
    return { ...p, stockStatus };
  };

  if (query.lowStockOnly === 'true') {
    const allMatching = await prisma.sparePart.findMany({
      where,
      orderBy: { name: 'asc' },
      include: {
        supplier: { select: { id: true, supplierCode: true, name: true } },
        compatibilities: { include: { equipmentType: { select: { id: true, code: true, name: true } } } },
      },
    });
    const lowStock = allMatching.map(enrichPart).filter((p) => p.stockStatus !== 'IN_STOCK');
    return { items: lowStock.slice(skip, skip + limit), meta: buildMeta(page, limit, lowStock.length) };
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

  return { items: items.map(enrichPart), meta: buildMeta(page, limit, total) };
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
  // Repair consumption MUST reference repairTaskId
  if (payload.movementType === 'REPAIR_CONSUMPTION' && !payload.repairTaskId) {
    throw errors.badRequest('repairTaskId is required for REPAIR_CONSUMPTION stock movements.');
  }

  if (REASON_REQUIRED_TYPES.has(payload.movementType) && (!payload.reason || payload.reason.trim().length < 3)) {
    throw errors.badRequest(
      `A reason (min 3 chars) is required for ${payload.movementType} stock movements.`,
      'REASON_REQUIRED'
    );
  }

  const idempotencyKey = payload.idempotencyKey || null;

  const result = await prisma.$transaction(async (tx) => {
    if (idempotencyKey) {
      const dup = await tx.stockMovement.findUnique({ where: { idempotencyKey } });
      if (dup) return { movement: dup, deduplicated: true };
    }

    // Validate repair task ownership and open status before mutating stock
    let lockedRepair = null;
    if (payload.repairTaskId && payload.movementType === 'REPAIR_CONSUMPTION') {
      await tx.$queryRaw`SELECT id FROM repair_tasks WHERE id = ${payload.repairTaskId}::uuid FOR UPDATE`;
      lockedRepair = await tx.repairTask.findUnique({ where: { id: payload.repairTaskId } });
      if (!lockedRepair) throw errors.notFound('Repair task not found');
      if (lockedRepair.status === 'CLOSED') {
        throw errors.unprocessable('Cannot consume spare parts on a CLOSED repair task.', 'REPAIR_ALREADY_CLOSED');
      }
      if (
        user?.role === 'MECHANIC' &&
        lockedRepair.assignedMechanicId &&
        lockedRepair.assignedMechanicId !== user.id &&
        lockedRepair.assignedMechanicId !== user.employeeCode
      ) {
        throw errors.forbidden(
          'You are not authorized to record parts consumption on another mechanic\'s repair.',
          'MECHANIC_RECORD_FORBIDDEN'
        );
      }
    }

    // Row-level lock guarantees atomic stock balance check & prevents negative stock
    const rows = await tx.$queryRaw`
      SELECT id, "partCode", name, "currentStock", "unitCost"
      FROM spare_parts WHERE id = ${payload.sparePartId}::uuid FOR UPDATE
    `;
    if (!rows.length) throw errors.notFound('Spare part not found');
    const part = rows[0];

    const currentDec = toDecimal(part.currentStock);
    const qtyDec = toDecimal(payload.quantity);
    const isInbound = INBOUND_TYPES.has(payload.movementType);
    const balanceAfterDec = (isInbound ? currentDec.plus(qtyDec) : currentDec.minus(qtyDec)).toDecimalPlaces(2);

    if (balanceAfterDec.lt(ZERO)) {
      throw errors.conflict(
        `Insufficient stock for ${part.partCode} (${part.name}). Available: ${currentDec.toFixed(2)}, requested: ${qtyDec.toFixed(2)}.`,
        'INSUFFICIENT_STOCK'
      );
    }

    const unitCostDec = payload.unitCost != null ? roundMoney(payload.unitCost) : roundMoney(part.unitCost);
    const totalCostDec = roundMoney(qtyDec.mul(unitCostDec));

    const movement = await tx.stockMovement.create({
      data: {
        movementCode: generateBusinessCode('SM'),
        sparePartId: payload.sparePartId,
        movementType: payload.movementType,
        quantity: qtyDec,
        unitCost: unitCostDec,
        totalCost: totalCostDec,
        previousStock: currentDec,
        balanceAfter: balanceAfterDec,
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
      data: { currentStock: balanceAfterDec },
    });

    // If tied to a repair task, roll up repair partsCost + labourCost + externalRepairCost automatically
    if (lockedRepair) {
      const agg = await tx.stockMovement.aggregate({
        where: { repairTaskId: lockedRepair.id, movementType: 'REPAIR_CONSUMPTION' },
        _sum: { totalCost: true },
      });
      const newPartsCost = roundMoney(agg._sum.totalCost || ZERO);
      const newTotal = roundMoney(
        toDecimal(lockedRepair.labourCost).plus(newPartsCost).plus(toDecimal(lockedRepair.externalRepairCost || ZERO))
      );
      await tx.repairTask.update({
        where: { id: lockedRepair.id },
        data: { partsCost: newPartsCost, totalCost: newTotal },
      });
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
  if (!supplier || !supplier.isActive) {
    throw errors.unprocessable('Supplier not found or inactive.', 'INVALID_SUPPLIER');
  }

  const partIds = payload.items.map((i) => i.sparePartId);
  if (new Set(partIds).size !== partIds.length) {
    throw errors.badRequest('Duplicate sparePartId entries are not allowed in a purchase order.', 'DUPLICATE_SPARE_PART');
  }

  const activeParts = await prisma.sparePart.findMany({
    where: { id: { in: partIds }, isActive: true },
    select: { id: true },
  });
  if (activeParts.length !== partIds.length) {
    throw errors.unprocessable('One or more spare parts do not exist or are inactive.', 'INVALID_SPARE_PART');
  }

  const itemsData = payload.items.map((item) => {
    const qtyDec = toDecimal(item.orderedQuantity);
    const unitDec = roundMoney(item.unitCost);
    return {
      sparePartId: item.sparePartId,
      orderedQuantity: qtyDec,
      receivedQuantity: ZERO,
      unitCost: unitDec,
      lineTotal: roundMoney(qtyDec.mul(unitDec)),
      notes: item.notes || null,
    };
  });

  const totalAmountDec = itemsData.reduce((sum, i) => sum.plus(i.lineTotal), ZERO);
  const totalAmount = Number(roundMoney(totalAmountDec).toFixed(2));

  const created = await prisma.purchaseOrder.create({
    data: {
      poCode: generateBusinessCode('PO'),
      supplierId: payload.supplierId,
      status: payload.status || 'ORDERED',
      orderedAt: payload.status === 'DRAFT' ? null : new Date(),
      expectedDate: payload.expectedDate ? new Date(payload.expectedDate) : null,
      totalAmount: roundMoney(totalAmountDec),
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
  const recvItemIds = payload.items.map((i) => i.purchaseOrderItemId);
  if (new Set(recvItemIds).size !== recvItemIds.length) {
    throw errors.badRequest('Duplicate purchaseOrderItemId entries are not allowed in a single receipt.', 'DUPLICATE_PO_ITEM');
  }

  const txResult = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM purchase_orders WHERE id = ${poId}::uuid FOR UPDATE`;

    // Prevent duplicate stock receipts atomically inside the locked transaction
    const existingMovement = await tx.stockMovement.findFirst({
      where: {
        purchaseOrderId: poId,
        idempotencyKey: { startsWith: `po-receipt:${payload.idempotencyKey}:` },
      },
    });
    if (existingMovement) {
      const po = await tx.purchaseOrder.findUnique({
        where: { id: poId },
        include: { supplier: true, items: { include: { sparePart: true } } },
      });
      return { purchaseOrder: po, receivedPartIds: [], deduplicated: true };
    }

    const po = await tx.purchaseOrder.findUnique({
      where: { id: poId },
      include: { items: true },
    });
    if (!po) throw errors.notFound('Purchase order not found');
    if (!['ORDERED', 'PARTIALLY_RECEIVED'].includes(po.status)) {
      throw errors.conflict(
        `Purchase order ${po.poCode} cannot be received while in ${po.status} status.`,
        'INVALID_PO_STATUS'
      );
    }

    // Validate all lines first and lock spare parts in deterministic UUID order to avoid deadlocks
    const resolvedLines = payload.items.map((recv) => {
      const poItem = po.items.find((i) => i.id === recv.purchaseOrderItemId);
      if (!poItem) throw errors.notFound(`Purchase order item ${recv.purchaseOrderItemId} not found`);

      const orderedDec = toDecimal(poItem.orderedQuantity);
      const alreadyDec = toDecimal(poItem.receivedQuantity);
      const recvQtyDec = toDecimal(recv.receivedQuantity);
      const newReceivedDec = alreadyDec.plus(recvQtyDec).toDecimalPlaces(2);
      if (newReceivedDec.gt(orderedDec)) {
        throw errors.unprocessable(
          `Cannot receive ${recvQtyDec.toFixed(2)} units; only ${orderedDec.minus(alreadyDec).toFixed(2)} remaining on PO line.`
        );
      }
      return { recv, poItem, recvQtyDec, newReceivedDec };
    });

    resolvedLines.sort((a, b) => a.poItem.sparePartId.localeCompare(b.poItem.sparePartId));
    const receivedPartIds = [];

    for (const { poItem, recvQtyDec, newReceivedDec } of resolvedLines) {
      const partRows = await tx.$queryRaw`
        SELECT id, "currentStock", "unitCost" FROM spare_parts WHERE id = ${poItem.sparePartId}::uuid FOR UPDATE
      `;
      const currentStockDec = toDecimal(partRows[0].currentStock);
      const currentUnitCostDec = roundMoney(partRows[0].unitCost);
      const recvUnitCostDec = roundMoney(poItem.unitCost);
      const balanceAfterDec = currentStockDec.plus(recvQtyDec).toDecimalPlaces(2);
      // Weighted-average unit cost for inventory valuation accuracy
      const weightedUnitCost = balanceAfterDec.gt(ZERO)
        ? currentStockDec.mul(currentUnitCostDec).plus(recvQtyDec.mul(recvUnitCostDec)).div(balanceAfterDec).toDecimalPlaces(2)
        : recvUnitCostDec;

      await tx.stockMovement.create({
        data: {
          movementCode: generateBusinessCode('SM'),
          sparePartId: poItem.sparePartId,
          movementType: 'RECEIPT',
          quantity: recvQtyDec,
          unitCost: recvUnitCostDec,
          totalCost: roundMoney(recvQtyDec.mul(recvUnitCostDec)),
          previousStock: currentStockDec,
          balanceAfter: balanceAfterDec,
          purchaseOrderId: poId,
          idempotencyKey: `po-receipt:${payload.idempotencyKey}:${poItem.id}`,
          referenceNo: payload.referenceNo || po.poCode,
          reason: `Goods received against ${po.poCode}`,
          performedById: user?.id || null,
        },
      });

      await tx.sparePart.update({
        where: { id: poItem.sparePartId },
        data: { currentStock: balanceAfterDec, unitCost: weightedUnitCost },
      });

      await tx.purchaseOrderItem.update({
        where: { id: poItem.id },
        data: { receivedQuantity: newReceivedDec },
      });
      receivedPartIds.push(poItem.sparePartId);
    }

    const refreshedItems = await tx.purchaseOrderItem.findMany({ where: { purchaseOrderId: poId } });
    const allReceived = refreshedItems.every((i) =>
      toDecimal(i.receivedQuantity).gte(toDecimal(i.orderedQuantity))
    );

    const updated = await tx.purchaseOrder.update({
      where: { id: poId },
      data: {
        status: allReceived ? 'RECEIVED' : 'PARTIALLY_RECEIVED',
        receivedAt: allReceived ? new Date() : po.receivedAt,
      },
      include: { supplier: true, items: { include: { sparePart: true } } },
    });

    return { purchaseOrder: updated, receivedPartIds, deduplicated: false };
  });

  if (txResult.deduplicated) {
    return { purchaseOrder: txResult.purchaseOrder, deduplicated: true };
  }

  const updatedPo = txResult.purchaseOrder;

  // Per Daksh's EXPENSE_ON_CONSUMPTION accounting policy (config/constants.js):
  // Purchase order receipts increase spare parts inventory asset ONLY.
  // SPARE_PARTS operating expense is recognized once when consumed on a repair/maintenance job.

  // Notify only repairs WAITING_FOR_PARTS that match the received spare parts' equipment type (or unrestricted parts)
  const receivedParts = await prisma.sparePart.findMany({
    where: { id: { in: txResult.receivedPartIds } },
    include: { compatibilities: { select: { equipmentTypeId: true } } },
  });
  const hasUnrestrictedPart = receivedParts.some((p) => p.compatibilities.length === 0);
  const compatTypeIds = new Set(receivedParts.flatMap((p) => p.compatibilities.map((c) => c.equipmentTypeId)));
  const receivedPartLabels = receivedParts.map((p) => `${p.partCode} (${p.name})`).join(', ');

  const waitingRepairs = await prisma.repairTask.findMany({
    where: { status: 'WAITING_FOR_PARTS' },
    include: { breakdownReport: { include: { equipment: true } } },
  });
  const relevantRepairs = waitingRepairs.filter((rep) => {
    const eqTypeId = rep.breakdownReport?.equipment?.equipmentTypeId;
    if (hasUnrestrictedPart) return true;
    if (eqTypeId && compatTypeIds.has(eqTypeId)) return true;
    const note = (rep.requiredPartsNote || '').toLowerCase();
    return receivedParts.some(
      (p) => note.includes(p.partCode.toLowerCase()) || note.includes(p.name.toLowerCase())
    );
  });

  for (const rep of relevantRepairs) {
    await notificationAdapter.sendNotification({
      eventType: 'SPARE_PARTS_RECEIVED',
      channel: 'IN_APP',
      language: 'en',
      recipientType: 'MECHANIC',
      recipientId: rep.assignedMechanicId || null,
      recipientName: rep.assignedMechanicName || 'Mechanic Team',
      message: `Spare parts received on ${updatedPo.poCode} [${receivedPartLabels}]. Repair ${rep.repairCode} (${rep.breakdownReport?.equipment?.equipmentCode}) may resume.`,
      sourceEntityType: 'PurchaseOrder',
      sourceEntityId: updatedPo.id,
      metadata: { repairCode: rep.repairCode, receivedPartIds: txResult.receivedPartIds },
    });
  }

  await auditAdapter.recordAudit({
    user,
    action: 'PURCHASE_ORDER_RECEIVED',
    entityType: 'PurchaseOrder',
    entityId: poId,
    afterData: {
      poCode: updatedPo.poCode,
      status: updatedPo.status,
      idempotencyKey: payload.idempotencyKey,
      accountingPolicy: 'EXPENSE_ON_CONSUMPTION',
    },
    req,
  });

  return { purchaseOrder: updatedPo, waitingRepairsNotified: relevantRepairs.length, deduplicated: false };
}


export { listSpareParts, createSparePart, updateSparePart, listStockMovements, recordStockMovement, listSuppliers, createSupplier, updateSupplier, listPurchaseOrders, createPurchaseOrder, receivePurchaseOrder };

