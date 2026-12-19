/**
 * INTEGRATION ADAPTER — Owner: Daksh (Accountant / Finance Service)
 *
 * Reads farmer outstanding balances directly from Daksh's live PostgreSQL `invoices` table.
 * Udit does NOT maintain an independent farmer ledger.
 */
import { prisma } from '../config/prisma.js';

export const financeAdapter = {
  async getFarmerOutstanding(farmerId) {
    try {
      const rows = await prisma.$queryRawUnsafe(
        `SELECT
           COALESCE(SUM("outstandingAmount"), 0)::text AS outstanding_balance,
           MAX("issuedAt") AS last_invoice_date,
           COUNT(*)::int AS invoice_count
         FROM public.invoices
         WHERE "farmerId" = $1
           AND status::text NOT IN ('CANCELLED', 'DRAFT')`,
        String(farmerId)
      );
      const r = rows[0] || {};
      return {
        farmerId,
        outstandingBalance: Number(r.outstanding_balance || 0).toFixed(2),
        invoiceCount: Number(r.invoice_count || 0),
        lastInvoiceDate: r.last_invoice_date || null,
        source: 'DAKSH_INVOICES_LIVE',
      };
    } catch (err) {
      return {
        farmerId,
        outstandingBalance: '0.00',
        invoiceCount: 0,
        lastInvoiceDate: null,
        source: 'DAKSH_FINANCE_UNAVAILABLE',
        warning: err.message,
      };
    }
  },

  async getFarmersOutstandingMap(farmerIds) {
    const map = new Map();
    if (!farmerIds.length) return map;
    try {
      const rows = await prisma.$queryRawUnsafe(
        `SELECT
           "farmerId" AS farmer_id,
           COALESCE(SUM("outstandingAmount"), 0)::text AS outstanding_balance,
           MAX("issuedAt") AS last_invoice_date,
           COUNT(*)::int AS invoice_count
         FROM public.invoices
         WHERE "farmerId" = ANY($1::text[])
           AND status::text NOT IN ('CANCELLED', 'DRAFT')
         GROUP BY "farmerId"`,
        farmerIds.map(String)
      );
      for (const r of rows) {
        map.set(r.farmer_id, {
          outstandingBalance: Number(r.outstanding_balance || 0).toFixed(2),
          invoiceCount: Number(r.invoice_count || 0),
          lastInvoiceDate: r.last_invoice_date || null,
          source: 'DAKSH_INVOICES_LIVE',
        });
      }
    } catch {
      // Gracefully return empty map if shared table unavailable
    }
    return map;
  },
};
