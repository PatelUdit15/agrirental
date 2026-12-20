import React, { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { formatDateIST, formatINRPrecise, extractErrorMessage } from '../../utils/format.js';
import {
  PageHeader,
  Button,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export async function downloadBookingInvoicePdf(bookingId, invoiceNumber, toast) {
  const resp = await api.get(`/booking/bookings/${bookingId}/invoice/pdf`, { responseType: 'blob' });
  const blob = new Blob([resp.data], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(invoiceNumber || 'invoice').replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast?.success(`Downloaded ${a.download}`);
}

export default function BookingInvoicePage() {
  const { bookingId } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [downloading, setDownloading] = useState(false);

  const q = useQuery({
    queryKey: ['booking-invoice', bookingId],
    queryFn: () => unwrap(api.get(`/booking/bookings/${bookingId}/invoice`)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  if (!q.data?.invoice) {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Booking Invoice"
          actions={<Button variant="outline" icon={ArrowLeft} onClick={() => navigate('/booking/list')}>Back to Bookings</Button>}
        />
        <div className="rounded-card border border-warning/40 bg-[#fef3c7]/40 p-6 text-[14px] text-ink">
          No invoice has been generated for this booking yet. Complete the work order first to generate an invoice.
        </div>
      </div>
    );
  }

  const { invoice, booking } = q.data;

  const handleDownload = async () => {
    try {
      setDownloading(true);
      await downloadBookingInvoicePdf(bookingId, invoice.invoiceNumber, toast);
    } catch (e) {
      toast.error(extractErrorMessage(e));
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="print:hidden">
        <PageHeader
          title={`Invoice ${invoice.invoiceNumber}`}
          subtitle={`Read-only booking invoice copy for ${booking.code} · Managed in Finance module`}
          actions={
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" icon={ArrowLeft} onClick={() => navigate('/booking/list')}>
                Back to Bookings
              </Button>
              <Button variant="outline" size="sm" icon={Printer} onClick={() => window.print()}>
                Print Invoice
              </Button>
              <Button size="sm" icon={Download} loading={downloading} onClick={handleDownload}>
                Download PDF
              </Button>
            </div>
          }
        />
      </div>

      {/* Printable A4 Sheet */}
      <div className="mx-auto max-w-4xl overflow-hidden rounded-card border border-border bg-white shadow-sm print:border-0 print:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4 bg-[#166534] px-8 py-6 text-white">
          <div>
            <h2 className="text-[22px] font-bold">KrishiSetu — Dharti Agri Rentals</h2>
            <p className="text-[12px] text-white/85">Agricultural Equipment Rental Invoice (A4 Printable Copy)</p>
          </div>
          <div className="text-right">
            <div className="font-mono text-[16px] font-bold">{invoice.invoiceNumber}</div>
            <div className="mt-1 inline-block rounded bg-white/20 px-2 py-0.5 text-[11px] font-semibold">
              {invoice.status}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 px-8 py-6 text-[13px] sm:grid-cols-2">
          <div className="space-y-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Billed To (Farmer)</div>
            <div className="text-[15px] font-semibold text-ink">{invoice.farmerNameSnapshot}</div>
            <div className="text-muted">Village: {invoice.villageNameSnapshot || booking.village_name || '—'}{booking.district ? `, ${booking.district}` : ''}</div>
            <div className="text-muted">Contact: {booking.farmer_phone || '—'}</div>
            <div className="text-muted">Field: {booking.field_name || '—'} ({Number(booking.standardized_acres || 0).toFixed(2)} acres)</div>
          </div>
          <div className="space-y-1 sm:text-right">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Invoice & Booking Details</div>
            <div>Invoice Date: <strong>{formatDateIST(invoice.issuedAt)}</strong></div>
            <div>Booking Ref: <strong className="font-mono">{booking.code}</strong></div>
            <div>Work Date: <strong>{formatDateIST(booking.requested_start)}</strong></div>
            <div>Operator: <strong>{booking.operator_name || '—'}</strong></div>
          </div>
        </div>

        <div className="px-8">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-y border-border bg-app-bg text-left text-[11px] uppercase text-muted">
                <th className="py-2.5 px-3">Description</th>
                <th className="py-2.5 px-3 text-right">Qty</th>
                <th className="py-2.5 px-3 text-center">Unit</th>
                <th className="py-2.5 px-3 text-right">Unit Rate</th>
                <th className="py-2.5 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {(invoice.items || []).map((item) => (
                <tr key={item.id} className="border-b border-border/60">
                  <td className="py-3 px-3">
                    <div className="font-medium text-ink">{item.serviceName}</div>
                    {item.metadata?.note && <div className="text-[11px] text-muted">{item.metadata.note}</div>}
                  </td>
                  <td className="py-3 px-3 text-right">{Number(item.quantity).toFixed(2)}</td>
                  <td className="py-3 px-3 text-center">{item.billingUnit}</td>
                  <td className="py-3 px-3 text-right">{formatINRPrecise(item.unitRate)}</td>
                  <td className="py-3 px-3 text-right font-medium">
                    {formatINRPrecise(Number(item.quantity) * Number(item.unitRate))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end px-8 py-6">
          <div className="w-full max-w-xs space-y-1.5 text-[13px]">
            <div className="flex justify-between text-muted"><span>Subtotal</span><span>{formatINRPrecise(invoice.subtotal)}</span></div>
            <div className="flex justify-between text-muted"><span>Approved Extra Charges</span><span>{formatINRPrecise(invoice.additionalChargesTotal)}</span></div>
            <div className="flex justify-between text-muted"><span>Discount</span><span>- {formatINRPrecise(invoice.discountAmount)}</span></div>
            <div className="flex justify-between text-muted"><span>Tax ({Number(invoice.taxRate || 0)}%)</span><span>{formatINRPrecise(invoice.taxAmount)}</span></div>
            <div className="flex justify-between border-t border-border pt-2 text-[15px] font-bold text-ink">
              <span>Invoice Total</span><span>{formatINRPrecise(invoice.totalAmount)}</span>
            </div>
            <div className="flex justify-between text-success"><span>Advance / Paid Amount</span><span>{formatINRPrecise(invoice.paidAmount)}</span></div>
            <div className="flex justify-between border-t border-border pt-2 text-[15px] font-bold text-danger">
              <span>Outstanding Balance</span><span>{formatINRPrecise(invoice.outstandingAmount)}</span>
            </div>
          </div>
        </div>

        <div className="border-t border-border bg-app-bg px-8 py-4 text-[12px] text-muted">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>{invoice.notes || 'Generated from persisted booking pricing snapshot. Advance payments reduce outstanding balance.'}</span>
            <StatusBadge status={invoice.status} />
          </div>
        </div>
      </div>
    </div>
  );
}
