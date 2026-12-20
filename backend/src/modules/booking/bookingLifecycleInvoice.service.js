import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { prisma } from '../../config/db.js';
import { Errors } from '../../shared/AppError.js';
import { generateBusinessCode } from '../../shared/codeGen.js';
import { ZERO, HUNDRED, toDecimal, roundMoney, roundQty, roundPercent } from '../../shared/decimal.js';
import { getBookingPool, recordStatusHistory, writeBookingAudit } from './booking.db.js';
import { toSnapshotBillingUnit } from './bookingCore.service.js';
import { getSettingValue } from '../admin/admin.service.js';

/**
 * Allowed operational lifecycle transitions for bookings.booking_stage.
 * Payment status is intentionally tracked separately on the Prisma `Invoice` model.
 */
export const STAGE_TRANSITIONS = Object.freeze({
  DRAFT: ['CONFIRMED', 'WAITLISTED', 'CANCELLED'],
  WAITLISTED: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING_EQUIPMENT', 'READY_FOR_DISPATCH', 'DISPATCHED', 'IN_PROGRESS', 'CANCELLED'],
  ALLOCATED: ['PREPARING_EQUIPMENT', 'READY_FOR_DISPATCH', 'DISPATCHED', 'IN_PROGRESS', 'CANCELLED'],
  PREPARING_EQUIPMENT: ['READY_FOR_DISPATCH', 'CANCELLED'],
  READY_FOR_DISPATCH: ['DISPATCHED', 'PREPARING_EQUIPMENT', 'CANCELLED'],
  DISPATCHED: ['ARRIVED_AT_FIELD', 'IN_PROGRESS', 'CANCELLED'],
  ARRIVED_AT_FIELD: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['WORK_COMPLETED', 'INVOICE_GENERATED'],
  WORK_COMPLETED: ['INVOICE_GENERATED', 'CLOSED'],
  INVOICE_GENERATED: ['CLOSED'],
  CLOSED: [],
  CANCELLED: [],
});

/**
 * Validates and applies an operational booking stage transition with safety-gate checks.
 */
export async function transitionBookingStage(
  bookingId,
  {
    targetStage,
    notes = null,
    reason = null,
    checklist = null, // { fuelCleared, maintenanceCleared, safetyCleared }
    actualDepartureAt = null,
    actualArrivalAt = null,
    actualStartAt = null,
  },
  user,
  req = null
) {
  const nextStage = String(targetStage || '').trim().toUpperCase();
  if (!STAGE_TRANSITIONS[nextStage]) {
    throw Errors.badRequest(`Unsupported target stage: ${nextStage}`, 'INVALID_BOOKING_STAGE');
  }

  const pool = getBookingPool();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const bRes = await client.query(`SELECT * FROM bookings WHERE id = $1::uuid FOR UPDATE`, [bookingId]);
    if (!bRes.rows.length) throw Errors.notFound('Booking not found');
    const b = bRes.rows[0];
    const currentStage = String(b.booking_stage || b.status || 'CONFIRMED').toUpperCase();

    const allowed = STAGE_TRANSITIONS[currentStage] || [];
    if (!allowed.includes(nextStage)) {
      throw Errors.conflict(
        `Invalid stage transition: ${currentStage} → ${nextStage}. Allowed: ${allowed.join(', ') || 'none'}.`,
        'INVALID_STAGE_TRANSITION'
      );
    }

    // Mandatory safety gate before dispatch
    if (['READY_FOR_DISPATCH', 'DISPATCHED'].includes(nextStage) && checklist) {
      const failed = [];
      if (checklist.fuelCleared === false) failed.push('fuel check');
      if (checklist.maintenanceCleared === false) failed.push('maintenance clearance');
      if (checklist.safetyCleared === false) failed.push('safety inspection');
      if (failed.length > 0) {
        throw Errors.conflict(
          `Cannot proceed to ${nextStage}: mandatory preparation checks failed (${failed.join(', ')}).`,
          'SAFETY_CHECK_FAILED'
        );
      }
    }

    let dbStatus = b.status;
    if (nextStage === 'IN_PROGRESS') dbStatus = 'IN_PROGRESS';
    if (nextStage === 'WORK_COMPLETED' || nextStage === 'INVOICE_GENERATED' || nextStage === 'CLOSED') {
      dbStatus = 'COMPLETED';
    }

    const upd = await client.query(
      `UPDATE bookings
       SET booking_stage = $2,
           status = $3::"BookingStatus",
           notes = CASE WHEN $4::text IS NOT NULL THEN COALESCE(notes || E'\n', '') || $4 ELSE notes END,
           updated_at = NOW()
       WHERE id = $1::uuid
       RETURNING id, code, status::text AS status, booking_stage`,
      [bookingId, nextStage, dbStatus, notes]
    );

    await recordStatusHistory(client, {
      bookingId,
      fromStatus: b.status,
      toStatus: dbStatus,
      toStage: nextStage,
      user,
      reason: reason || `Stage moved to ${nextStage}`,
      metadata: {
        fromStage: currentStage,
        checklist: checklist || null,
        actualDepartureAt,
        actualArrivalAt,
        actualStartAt,
      },
    });

    await client.query('COMMIT');
    await writeBookingAudit({
      actor: user,
      action: `BOOKING_STAGE_${nextStage}`,
      entityType: 'Booking',
      entityId: bookingId,
      reason: reason || notes,
      req,
    });

    return upd.rows[0];
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Maps Booking snapshot billing unit to Prisma `BillingUnit` enum.
 */
function toPrismaBillingUnit(unit) {
  const u = String(unit || '').toUpperCase();
  if (u === 'PER_HOUR' || u === 'HOUR') return 'HOUR';
  if (u === 'PER_DAY' || u === 'DAY') return 'DAY';
  if (u === 'PER_ACRE' || u === 'ACRE') return 'ACRE';
  if (u === 'PER_HECTARE' || u === 'HECTARE') return 'ACRE';
  return 'FIXED';
}

/**
 * Atomically completes a booking, reconciles reservations (releasing unused fuel & allocations),
 * and IMMEDIATELY generates an idempotent decimal-safe Prisma `Invoice` from the original
 * `booking_rate_snapshots` row!
 *
 * - Never invents rates: if rate snapshot is missing/<=0, completes operationally with `invoicePending: true`.
 * - Never double-bills fuel or operator when included in base rental rate.
 * - Never creates duplicate invoices on repeated or concurrent completion requests.
 */
export async function completeBookingWithInstantInvoice(
  bookingId,
  {
    actualQuantity = null,
    actualHours = null,
    actualFuelConsumedL = null,
    additionalApprovedCharges = 0,
    additionalChargesLabel = 'Additional Approved Charges',
    discountAmount = 0,
    advancePaidAmount = 0,
    farmerAcknowledged = false,
    completionNotes = null,
    createStrawReaperFollowUp = false,
  } = {},
  user = null,
  req = null
) {
  const idempotencyKey = `booking-invoice:${bookingId}`;

  // 1. Check if invoice was already generated (fast idempotent return)
  const existingInv = await prisma.invoice.findUnique({
    where: { idempotencyKey },
    include: { items: true, allocations: true },
  });
  if (existingInv) {
    return {
      deduplicated: true,
      invoicePending: false,
      invoice: existingInv,
    };
  }

  // 2. Load booking, farmer, field, service, and ORIGINAL rate snapshot
  const pool = getBookingPool();
  const client = await pool.connect();
  let bookingRow;
  let rateSnap;
  let reconciledReservations = 0;

  try {
    await client.query('BEGIN');
    const bRes = await client.query(
      `SELECT b.*, b.status::text AS status,
              f.full_name AS farmer_name, f.village_id AS farmer_village_id,
              v.name AS village_name,
              fld.standardized_acres, fld.name AS field_name,
              rs.code AS service_code, rs.name AS service_name,
              rs.billing_unit::text AS service_billing_unit,
              rs.includes_fuel, rs.includes_operator,
              pe."equipmentCode" AS primary_equipment_code, pe.name AS primary_equipment_name
       FROM bookings b
       JOIN farmers f ON f.id = b.farmer_id
       JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       JOIN rental_services rs ON rs.id = b.service_id
       LEFT JOIN equipment pe ON pe.id = b.primary_equipment_id
       WHERE b.id = $1::uuid
       FOR UPDATE OF b`,
      [bookingId]
    );
    if (!bRes.rows.length) throw Errors.notFound('Booking not found');
    bookingRow = bRes.rows[0];
    if (bookingRow.status === 'CANCELLED') {
      throw Errors.conflict('Cancelled bookings cannot be completed or invoiced.', 'BOOKING_CANCELLED');
    }

    const rRes = await client.query(`SELECT * FROM booking_rate_snapshots WHERE booking_id = $1::uuid LIMIT 1`, [bookingId]);
    rateSnap = rRes.rows[0] || null;

    // 3. Determine actual billable quantity from verified actual input (supports partial field completion!)
    const billingUnit = rateSnap?.billing_unit || toSnapshotBillingUnit(bookingRow.service_billing_unit);
    const qtyInput =
      billingUnit === 'PER_HOUR' && actualHours != null
        ? actualHours
        : actualQuantity != null
        ? actualQuantity
        : bookingRow.estimated_quantity ?? bookingRow.standardized_acres ?? 1;
    const finalQty = roundQty(Math.max(0.01, Number(qtyInput)));

    // 4. Release completed resource allocations & reconcile unused diesel reservations
    await client.query(
      `UPDATE resource_allocations
       SET status = 'RELEASED'::resource_allocation_status,
           notes = COALESCE(notes, '') || ' | Released on work completion',
           updated_at = NOW()
       WHERE booking_id = $1::uuid AND status = 'ACTIVE'`,
      [bookingId]
    );

    const rsvs = await client.query(
      `SELECT * FROM booking_stock_reservations WHERE booking_id = $1::uuid AND status = 'ACTIVE' FOR UPDATE`,
      [bookingId]
    );
    for (const r of rsvs.rows) {
      if (r.resource_kind === 'DIESEL_DEPOT') {
        // Release reserved quantity back cleanly (actual consumption recorded separately via fuel logs!)
        await client.query(
          `UPDATE diesel_depot_stock SET reserved_litres = GREATEST(0, reserved_litres - $2), updated_at = NOW() WHERE id = $1::uuid`,
          [r.resource_ref_id, r.quantity_reserved]
        );
      }
      await client.query(`UPDATE booking_stock_reservations SET status = 'CONSUMED', updated_at = NOW() WHERE id = $1::uuid`, [r.id]);
      reconciledReservations += 1;
    }

    // Update equipment engine hours when actualHours provided
    if (actualHours != null && Number(actualHours) > 0 && bookingRow.primary_equipment_id) {
      await client.query(
        `UPDATE equipment SET "currentEngineHours" = COALESCE("currentEngineHours", 0) + $2, "updatedAt" = NOW() WHERE id = $1::uuid`,
        [bookingRow.primary_equipment_id, Number(actualHours)]
      );
    }

    const appliedRateDec = rateSnap?.applied_rate != null ? toDecimal(rateSnap.applied_rate) : ZERO;
    const hasValidRate = appliedRateDec.gt(ZERO);

    const nextStage = hasValidRate ? 'INVOICE_GENERATED' : 'WORK_COMPLETED';
    await client.query(
      `UPDATE bookings
       SET status = 'COMPLETED'::"BookingStatus",
           booking_stage = $2,
           actual_completed_at = COALESCE(actual_completed_at, NOW()),
           notes = CASE WHEN $3::text IS NOT NULL THEN COALESCE(notes || E'\n', '') || $3 ELSE notes END,
           updated_at = NOW()
       WHERE id = $1::uuid`,
      [bookingId, nextStage, completionNotes]
    );

    await recordStatusHistory(client, {
      bookingId,
      fromStatus: bookingRow.status,
      toStatus: 'COMPLETED',
      toStage: nextStage,
      user,
      reason: hasValidRate
        ? `Work completed (qty: ${finalQty.toString()}); instant invoice triggered.`
        : 'Work completed operationally; invoice pending rate configuration.',
      metadata: {
        actualQuantity: Number(finalQty),
        actualHours: actualHours != null ? Number(actualHours) : null,
        actualFuelConsumedL: actualFuelConsumedL != null ? Number(actualFuelConsumedL) : null,
        farmerAcknowledged: Boolean(farmerAcknowledged),
        reconciledReservations,
        createStrawReaperFollowUp: Boolean(createStrawReaperFollowUp),
      },
    });

    await client.query('COMMIT');

    if (!hasValidRate) {
      return {
        deduplicated: false,
        completed: true,
        bookingCode: bookingRow.code,
        invoicePending: true,
        reason: 'Agreed rental rate is missing or zero; complete billing configuration to generate invoice.',
        reconciledReservations,
        invoice: null,
      };
    }

    // 5. Decimal-safe final invoice calculation using ORIGINAL pricing snapshot
    let taxConfig = { agriculturalHireGstRate: 0 };
    try {
      const cfg = await getSettingValue('tax_config');
      if (cfg && typeof cfg === 'object') taxConfig = { ...taxConfig, ...cfg };
    } catch {
      taxConfig = { agriculturalHireGstRate: 0 };
    }

    const baseAmount = roundMoney(finalQty.mul(appliedRateDec));
    const addCharges = roundMoney(Math.max(0, Number(additionalApprovedCharges || 0)));
    const discount = roundMoney(Math.min(Number(baseAmount.plus(addCharges)), Math.max(0, Number(discountAmount || 0))));
    const taxable = roundMoney(baseAmount.plus(addCharges).minus(discount));
    const taxRatePct = roundPercent(taxConfig.agriculturalHireGstRate ?? 0);
    const taxAmount = roundMoney(taxable.mul(taxRatePct).div(HUNDRED));
    const totalAmount = roundMoney(taxable.plus(taxAmount));
    const advancePaid = roundMoney(Math.min(Number(totalAmount), Math.max(0, Number(advancePaidAmount || 0))));
    const outstanding = roundMoney(totalAmount.minus(advancePaid));
    const invStatus = outstanding.lte(ZERO) ? 'PAID' : advancePaid.gt(ZERO) ? 'PARTIALLY_PAID' : 'ISSUED';

    const items = [
      {
        sourceType: 'JOB',
        sourceId: bookingId,
        isActiveBilling: true,
        bookingId,
        serviceCode: bookingRow.service_code,
        serviceName: `${bookingRow.service_name}${bookingRow.primary_equipment_code ? ` (${bookingRow.primary_equipment_code})` : ''}`,
        billingUnit: toPrismaBillingUnit(billingUnit),
        quantity: finalQty,
        unitRate: appliedRateDec,
        groupRateApplied: String(rateSnap?.rate_source || '').toUpperCase().includes('GROUP'),
        discountAmount: discount,
        lineTotal: roundMoney(baseAmount.minus(discount)),
        primaryEquipmentId: bookingRow.primary_equipment_id || null,
        primaryEquipmentCode: bookingRow.primary_equipment_code || null,
        primaryEquipmentName: bookingRow.primary_equipment_name || null,
        workDate: bookingRow.requested_start ? new Date(bookingRow.requested_start) : new Date(),
        isVerifiedWork: Boolean(farmerAcknowledged),
        rateSnapshot: rateSnap,
        metadata: {
          includesFuel: Boolean(bookingRow.includes_fuel),
          includesOperator: Boolean(bookingRow.includes_operator),
          actualHours: actualHours != null ? Number(actualHours) : null,
          actualFuelConsumedL: actualFuelConsumedL != null ? Number(actualFuelConsumedL) : null,
          note: bookingRow.includes_fuel
            ? 'Includes diesel & operator as per original booking snapshot (not double-billed).'
            : null,
        },
      },
    ];

    if (addCharges.gt(ZERO)) {
      items.push({
        sourceType: 'ADDITIONAL_CHARGE',
        sourceId: bookingId,
        isActiveBilling: true,
        bookingId,
        serviceCode: 'ADDL-APPROVED',
        serviceName: additionalChargesLabel,
        billingUnit: 'FIXED',
        quantity: toDecimal(1),
        unitRate: addCharges,
        discountAmount: ZERO,
        lineTotal: addCharges,
        isVerifiedWork: true,
      });
    }

    const invoiceNumber = generateBusinessCode('INV');

    let invoice;
    try {
      invoice = await prisma.invoice.create({
        data: {
          invoiceNumber,
          farmerId: bookingRow.farmer_id,
          farmerNameSnapshot: bookingRow.farmer_name,
          villageId: bookingRow.farmer_village_id || null,
          villageNameSnapshot: bookingRow.village_name || null,
          bookingId,
          groupBookingId: bookingRow.group_booking_id || null,
          billingType: 'INDIVIDUAL',
          status: invStatus,
          currency: 'INR',
          subtotal: baseAmount,
          additionalChargesTotal: addCharges,
          discountAmount: discount,
          taxableAmount: taxable,
          taxRate: taxRatePct,
          taxAmount,
          totalAmount,
          paidAmount: advancePaid,
          outstandingAmount: outstanding,
          isTaxExemptApplied: taxRatePct.eq(ZERO),
          taxRuleSnapshot: taxConfig,
          notes: completionNotes || `Generated automatically on completion of booking ${bookingRow.code}.`,
          idempotencyKey,
          createdById: user?.id || null,
          items: { create: items },
        },
        include: { items: true, allocations: true },
      });
    } catch (invErr) {
      // Unique idempotency race safety: return existing invoice cleanly
      if (invErr.code === 'P2002') {
        const dup = await prisma.invoice.findUnique({
          where: { idempotencyKey },
          include: { items: true, allocations: true },
        });
        if (dup) {
          return { deduplicated: true, completed: true, bookingCode: bookingRow.code, invoicePending: false, reconciledReservations, invoice: dup };
        }
      }
      throw invErr;
    }

    await writeBookingAudit({
      actor: user,
      action: 'BOOKING_COMPLETED_INSTANT_INVOICE',
      entityType: 'Invoice',
      entityId: invoice.id,
      reason: `Booking ${bookingRow.code} completed → Invoice ${invoice.invoiceNumber} (${totalAmount.toString()} INR)`,
      req,
    });

    return {
      deduplicated: false,
      completed: true,
      bookingCode: bookingRow.code,
      invoicePending: false,
      reconciledReservations,
      invoice,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function getBookingInvoice(bookingId) {
  const invoice = await prisma.invoice.findFirst({
    where: { bookingId },
    include: { items: true, allocations: { include: { payment: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return invoice || null;
}

/**
 * Fetches booking-scoped persisted invoice along with safe booking/field context
 * for read-only Booking Manager viewing, printing, and PDF generation.
 * Never mutates financial records or recalculates from live catalogue prices.
 */
export async function getBookingInvoiceWithContext(bookingId) {
  const pool = getBookingPool();
  const [inv, bRes] = await Promise.all([
    getBookingInvoice(bookingId),
    pool.query(
      `SELECT b.id, b.code, b.status::text AS status, b.booking_stage, b.requested_start, b.actual_completed_at,
              f.code AS farmer_code, f.full_name AS farmer_name, f.phone AS farmer_phone,
              fld.name AS field_name, fld.standardized_acres,
              v.name AS village_name, v.district,
              rs.name AS service_name,
              pe."equipmentCode" AS primary_equipment_code, pe.name AS primary_equipment_name,
              ae."equipmentCode" AS attachment_equipment_code, ae.name AS attachment_equipment_name,
              op.full_name AS operator_name
       FROM bookings b
       JOIN farmers f ON f.id = b.farmer_id
       JOIN fields fld ON fld.id = b.field_id
       LEFT JOIN villages v ON v.id = fld.village_id
       JOIN rental_services rs ON rs.id = b.service_id
       LEFT JOIN equipment pe ON pe.id = b.primary_equipment_id
       LEFT JOIN equipment ae ON ae.id = b.attachment_equipment_id
       LEFT JOIN operators op ON op.id = b.operator_id
       WHERE b.id = $1::uuid`,
      [bookingId]
    ),
  ]);
  if (!bRes.rows.length) throw Errors.notFound('Booking not found');
  if (!inv) return null;
  return { invoice: inv, booking: bRes.rows[0] };
}

function fmtInrPdf(val) {
  const n = Number(val || 0);
  return `INR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDateIstPdf(val) {
  if (!val) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(val));
}

/**
 * Generates an A4 PDF Buffer strictly from persisted Invoice + InvoiceItem records.
 * Never creates or modifies any database record.
 */
export async function generateBookingInvoicePdfBuffer(bookingId) {
  const data = await getBookingInvoiceWithContext(bookingId);
  if (!data) throw Errors.notFound('No invoice has been generated for this booking yet', 'INVOICE_NOT_FOUND');
  const { invoice, booking } = data;

  const hasDevanagari = fs.existsSync('/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf');
  const hasDevanagariBold = fs.existsSync('/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf');
  const hasHindiText = (s) => /[\u0900-\u097F]/.test(String(s || ''));

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve({ buffer: Buffer.concat(chunks), invoiceNumber: invoice.invoiceNumber }));
    doc.on('error', reject);

    if (hasDevanagari) doc.registerFont('NotoHi', '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Regular.ttf');
    if (hasDevanagariBold) doc.registerFont('NotoHiBold', '/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf');

    const fontFor = (text, bold = false) => {
      if (hasHindiText(text) && (bold ? hasDevanagariBold : hasDevanagari)) {
        return bold ? 'NotoHiBold' : 'NotoHi';
      }
      return bold ? 'Helvetica-Bold' : 'Helvetica';
    };

    // Header Branding
    doc.rect(0, 0, doc.page.width, 78).fill('#166534');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text('KrishiSetu — Dharti Agri Rentals', 48, 22);
    doc.font('Helvetica').fontSize(10).text('Agricultural Equipment Rental Invoice (A4 Copy)', 48, 48);
    doc.font('Helvetica-Bold').fontSize(13).text(invoice.invoiceNumber, 360, 26, { width: 187, align: 'right' });
    doc.font('Helvetica').fontSize(9).text(`Status: ${invoice.status}`, 360, 46, { width: 187, align: 'right' });

    doc.fillColor('#111827');
    let y = 100;

    // Metadata Row
    doc.font('Helvetica-Bold').fontSize(10).text('Billed To (Farmer)', 48, y);
    doc.font('Helvetica-Bold').fontSize(10).text('Invoice & Booking Details', 320, y);
    y += 16;

    doc.font(fontFor(invoice.farmerNameSnapshot, true)).fontSize(11).text(invoice.farmerNameSnapshot || '—', 48, y);
    doc.font('Helvetica').fontSize(9.5).text(`Invoice Date: ${fmtDateIstPdf(invoice.issuedAt)}`, 320, y);
    y += 14;
    doc.font('Helvetica').fontSize(9.5).text(`Village: ${invoice.villageNameSnapshot || booking.village_name || '—'}${booking.district ? `, ${booking.district}` : ''}`, 48, y);
    doc.font('Helvetica').fontSize(9.5).text(`Booking Ref: ${booking.code}`, 320, y);
    y += 14;
    doc.font('Helvetica').fontSize(9.5).text(`Contact: ${booking.farmer_phone || '—'}`, 48, y);
    doc.font('Helvetica').fontSize(9.5).text(`Work Date: ${fmtDateIstPdf(booking.requested_start)}`, 320, y);
    y += 14;
    doc.font('Helvetica').fontSize(9.5).text(`Field: ${booking.field_name || '—'} (${Number(booking.standardized_acres || 0).toFixed(2)} acres)`, 48, y);
    doc.font('Helvetica').fontSize(9.5).text(`Operator: ${booking.operator_name || '—'}`, 320, y);
    y += 28;

    // Itemized Table Header
    doc.rect(48, y, 499, 22).fill('#f3f4f6');
    doc.fillColor('#111827').font('Helvetica-Bold').fontSize(9);
    doc.text('Description', 56, y + 7, { width: 220 });
    doc.text('Qty', 280, y + 7, { width: 55, align: 'right' });
    doc.text('Unit', 340, y + 7, { width: 50, align: 'center' });
    doc.text('Rate', 395, y + 7, { width: 65, align: 'right' });
    doc.text('Amount', 465, y + 7, { width: 74, align: 'right' });
    y += 28;

    // Itemized Rows (from immutable InvoiceItem snapshot)
    for (const item of invoice.items || []) {
      doc.fillColor('#111827').font(fontFor(item.serviceName)).fontSize(9.5);
      doc.text(item.serviceName, 56, y, { width: 220 });
      doc.font('Helvetica').text(Number(item.quantity).toFixed(2), 280, y, { width: 55, align: 'right' });
      doc.text(item.billingUnit, 340, y, { width: 50, align: 'center' });
      doc.text(fmtInrPdf(item.unitRate), 395, y, { width: 65, align: 'right' });
      const grossLine = Number(item.quantity) * Number(item.unitRate);
      doc.text(fmtInrPdf(grossLine), 465, y, { width: 74, align: 'right' });
      y += 20;
      if (item.metadata?.note) {
        doc.fillColor('#6b7280').fontSize(8).text(item.metadata.note, 56, y, { width: 470 });
        y += 14;
      }
    }

    y += 8;
    doc.moveTo(48, y).lineTo(547, y).strokeColor('#d1d5db').stroke();
    y += 14;

    // Totals Summary (Advance reduces Outstanding Balance, NEVER Invoice Total!)
    const summaryRows = [
      ['Subtotal', fmtInrPdf(invoice.subtotal)],
      ['Additional Approved Charges', fmtInrPdf(invoice.additionalChargesTotal)],
      ['Discount', `- ${fmtInrPdf(invoice.discountAmount)}`],
      [`Tax (${Number(invoice.taxRate || 0)}%)`, fmtInrPdf(invoice.taxAmount)],
      ['Invoice Total', fmtInrPdf(invoice.totalAmount), true],
      ['Advance / Paid Amount', fmtInrPdf(invoice.paidAmount)],
      ['Outstanding Balance', fmtInrPdf(invoice.outstandingAmount), true],
    ];

    for (const [label, val, bold] of summaryRows) {
      doc.fillColor(bold ? '#111827' : '#374151').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5);
      doc.text(label, 310, y, { width: 145, align: 'right' });
      doc.text(val, 460, y, { width: 82, align: 'right' });
      y += bold ? 20 : 16;
    }

    y += 18;
    doc.rect(48, y, 499, 46).strokeColor('#d1d5db').stroke();
    doc.fillColor('#374151').font('Helvetica-Bold').fontSize(9).text(`Payment Status: ${invoice.status}`, 58, y + 10);
    doc.font('Helvetica').fontSize(8.5).text(
      invoice.notes || 'Generated from persisted booking pricing snapshot. Advance payments reduce outstanding balance.',
      58,
      y + 24,
      { width: 479 }
    );

    doc.end();
  });
}
