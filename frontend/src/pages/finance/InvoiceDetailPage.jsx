import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Printer, FileMinus2, Ban, IndianRupee } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
  Modal,
  Select,
  Input,
  Textarea,
  ConfirmDialog,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINRPrecise, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

export default function InvoiceDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canRecordPayment = hasPermission(user, ['finance:payments:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjForm, setAdjForm] = useState({ direction: 'CREDIT', amount: '', reason: '' });
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [payOpen, setPayOpen] = useState(false);
  const [payForm, setPayForm] = useState({
    method: 'CASH',
    amount: '',
    referenceNumber: '',
    upiTransactionRef: '',
    collectedAt: todayIstIso(),
    recipientPhone: '',
    sendReceiptNotification: false,
    notes: '',
  });

  const query = useQuery({
    queryKey: ['invoice', id],
    queryFn: () => unwrap(api.get(`/finance/invoices/${id}`)),
  });

  const invalidateInvoiceRelated = () => {
    qc.invalidateQueries({ queryKey: ['invoice', id] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    qc.invalidateQueries({ queryKey: ['payments'] });
    qc.invalidateQueries({ queryKey: ['khata'] });
    qc.invalidateQueries({ queryKey: ['receivables'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
    qc.invalidateQueries({ queryKey: ['owner-summary'] });
    qc.invalidateQueries({ queryKey: ['equipment-performance'] });
    qc.invalidateQueries({ queryKey: ['seasonal-comparison'] });
    qc.invalidateQueries({ queryKey: ['reconciliation'] });
  };

  const payMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/payments', payload)),
    onSuccess: (p) => {
      toast.success(`Payment ${p.paymentNumber} recorded and allocated`);
      setPayOpen(false);
      invalidateInvoiceRelated();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openPayModal = (invoice) => {
    setPayForm({
      method: 'CASH',
      amount: String(Number(invoice.outstandingAmount)),
      referenceNumber: '',
      upiTransactionRef: '',
      collectedAt: todayIstIso(),
      recipientPhone: '',
      sendReceiptNotification: false,
      notes: '',
    });
    setPayOpen(true);
  };

  const handleRecordPayment = () => {
    const amt = Number(payForm.amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Payment amount must be greater than zero');
      return;
    }
    if (amt > Number(inv.outstandingAmount)) {
      toast.error(`Amount cannot exceed invoice balance (${formatINRPrecise(inv.outstandingAmount)})`);
      return;
    }
    if (payForm.method === 'UPI' && !payForm.upiTransactionRef.trim()) {
      toast.error('UPI UTR reference is required for manual verification');
      return;
    }
    const collectedIso = safeIsoFromDateInput(payForm.collectedAt);
    if (!collectedIso) {
      toast.error('Please enter a valid payment date');
      return;
    }
    payMut.mutate({
      farmerId: inv.farmerId,
      farmerNameSnapshot: inv.farmerNameSnapshot,
      villageId: inv.villageId || null,
      villageNameSnapshot: inv.villageNameSnapshot || null,
      method: payForm.method,
      amount: amt,
      referenceNumber: payForm.referenceNumber.trim() || null,
      upiTransactionRef: payForm.method === 'UPI' ? payForm.upiTransactionRef.trim() : null,
      isManualVerification: true,
      collectedAt: collectedIso,
      recipientPhone: payForm.recipientPhone.trim() || null,
      sendReceiptNotification: payForm.sendReceiptNotification,
      notes: payForm.notes.trim() || null,
      allocations: [{ invoiceId: inv.id, amount: amt }],
    });
  };

  const adjMut = useMutation({
    mutationFn: (payload) => unwrap(api.post(`/finance/invoices/${id}/adjustments`, payload)),
    onSuccess: () => {
      toast.success('Adjustment recorded and balance updated');
      setAdjOpen(false);
      setAdjForm({ direction: 'CREDIT', amount: '', reason: '' });
      invalidateInvoiceRelated();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const cancelMut = useMutation({
    mutationFn: (reason) => unwrap(api.post(`/finance/invoices/${id}/cancel`, { reason })),
    onSuccess: () => {
      toast.success('Invoice cancelled; verified sources unlocked for re-billing');
      setCancelOpen(false);
      setCancelReason('');
      invalidateInvoiceRelated();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const inv = query.data;

  return (
    <div>
      <PageHeader
        title={inv ? `Invoice ${inv.invoiceNumber}` : 'Invoice Details'}
        subtitle={inv ? `${inv.farmerNameSnapshot} · ${inv.villageNameSnapshot || 'Indore'}` : ''}
        badge={inv ? <StatusBadge status={inv.status} /> : null}
        actions={
          <>
            <Button variant="outline" icon={ArrowLeft} onClick={() => navigate('/finance/invoices')}>
              Back
            </Button>
            {inv && inv.status !== 'CANCELLED' && inv.billingType !== 'ADJUSTMENT' && (
              <>
                {canRecordPayment && Number(inv.outstandingAmount) > 0 && (
                  <Button icon={IndianRupee} onClick={() => openPayModal(inv)}>
                    Record Payment
                  </Button>
                )}
                <Button variant="outline" icon={FileMinus2} onClick={() => setAdjOpen(true)}>
                  Adjust
                </Button>
                {Number(inv.paidAmount) === 0 && (
                  <Button variant="outline" icon={Ban} onClick={() => setCancelOpen(true)}>
                    Cancel
                  </Button>
                )}
              </>
            )}
            <Button icon={Printer} onClick={() => window.print()}>
              Print / PDF
            </Button>
          </>
        }
      />

      {query.isLoading && <LoadingSkeleton rows={6} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {inv && (
        <div className="space-y-5">
          {/* Printable Invoice Card */}
          <div className="print-card rounded-card border border-border bg-card p-6 lg:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
              <div>
                <h2 className="text-[20px] font-semibold text-sidebar">
                  {inv.businessProfile?.companyName || 'Dharti Agri Rentals'}
                </h2>
                <p className="mt-0.5 text-[13px] text-muted">
                  {inv.businessProfile?.address || 'Indore Region, Madhya Pradesh'}
                </p>
                <p className="text-[12px] text-muted">Farmer Rental Invoice ({inv.billingType})</p>
              </div>
              <div className="text-right text-[13px]">
                <p className="font-mono text-[15px] font-semibold text-ink">{inv.invoiceNumber}</p>
                <p className="mt-1 text-muted">Issued: {formatDateIST(inv.issuedAt)}</p>
                {inv.dueDate && <p className="text-muted">Due: {formatDateIST(inv.dueDate)}</p>}
                {inv.expectedMandiDate && (
                  <p className="text-muted">Expected Mandi: {formatDateIST(inv.expectedMandiDate)}</p>
                )}
              </div>
            </div>

            <div className="my-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-btn bg-app-bg p-3.5 text-[13px]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Bill To</p>
                <p className="mt-1 font-semibold text-ink">{inv.farmerNameSnapshot}</p>
                <p className="text-muted">ID: {inv.farmerId}</p>
                <p className="text-muted">Village: {inv.villageNameSnapshot || '—'}</p>
              </div>
              <div className="rounded-btn bg-app-bg p-3.5 text-[13px]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Tax Treatment Snapshot</p>
                <p className="mt-1 font-medium text-ink">
                  Applied GST Rate: {Number(inv.taxRate)}%{' '}
                  {inv.isTaxExemptApplied ? '(Eligible Agri Hire — Configurable)' : '(Configured Rate)'}
                </p>
                <p className="text-[12px] text-muted">
                  Verify applicable tax laws before production use.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-border text-[14px]">
                <thead>
                  <tr className="bg-app-bg text-[12px] font-semibold uppercase tracking-wide text-muted">
                    <th className="px-3 py-2.5 text-left">Service / Description</th>
                    <th className="px-3 py-2.5 text-left">Source Ref</th>
                    <th className="px-3 py-2.5 text-left">Equipment</th>
                    <th className="px-3 py-2.5 text-right">Qty</th>
                    <th className="px-3 py-2.5 text-right">Rate</th>
                    <th className="px-3 py-2.5 text-right">Discount</th>
                    <th className="px-3 py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {inv.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-3 font-medium text-ink">
                        {it.serviceName}
                        {it.groupRateApplied && (
                          <span className="ml-2 text-[11px] text-primary">(Group rate)</span>
                        )}
                      </td>
                      <td className="px-3 py-3 font-mono text-[12px] text-muted">
                        {it.sourceType} {it.sourceId ? `· ${it.sourceId}` : ''}
                      </td>
                      <td className="px-3 py-3 text-[12px] text-muted">
                        {[it.primaryEquipmentCode, it.attachmentEquipmentCode].filter(Boolean).join(' + ') || '—'}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        {Number(it.quantity)} {it.billingUnit.toLowerCase()}
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatINRPrecise(it.unitRate)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatINRPrecise(it.discountAmount)}</td>
                      <td className="px-3 py-3 text-right font-medium tabular-nums">{formatINRPrecise(it.lineTotal)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-6 flex justify-end">
              <div className="w-full max-w-xs space-y-2 text-[14px]">
                <div className="flex justify-between text-muted">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{formatINRPrecise(inv.subtotal)}</span>
                </div>
                {Number(inv.additionalChargesTotal) > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>Additional Charges</span>
                    <span className="tabular-nums">{formatINRPrecise(inv.additionalChargesTotal)}</span>
                  </div>
                )}
                {Number(inv.discountAmount) > 0 && (
                  <div className="flex justify-between text-muted">
                    <span>Discounts</span>
                    <span className="tabular-nums">−{formatINRPrecise(inv.discountAmount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-muted">
                  <span>GST ({Number(inv.taxRate)}%)</span>
                  <span className="tabular-nums">{formatINRPrecise(inv.taxAmount)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-[16px] font-semibold text-ink">
                  <span>Total Invoice</span>
                  <span className="tabular-nums">{formatINRPrecise(inv.totalAmount)}</span>
                </div>
                <div className="flex justify-between text-success">
                  <span>Confirmed Payments</span>
                  <span className="tabular-nums">{formatINRPrecise(inv.paidAmount)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-[15px] font-semibold text-danger">
                  <span>Outstanding Balance</span>
                  <span className="tabular-nums">{formatINRPrecise(inv.outstandingAmount)}</span>
                </div>
              </div>
            </div>

            {inv.depositLiabilities?.length > 0 && (
              <div className="mt-5 rounded-btn border border-info/25 bg-[#eff6ff] p-3 text-[13px] text-ink">
                <strong>Refundable Security Deposit Liability (not revenue):</strong>{' '}
                {inv.depositLiabilities.map((d) => `${d.txnNumber} (${formatINRPrecise(d.amount)})`).join(', ')}
              </div>
            )}

            {inv.notes && (
              <p className="mt-4 border-t border-border pt-3 text-[13px] text-muted">
                <strong>Notes:</strong> {inv.notes}
              </p>
            )}
          </div>

          {/* Payment Allocations & Adjustments */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 no-print">
            <div className="rounded-card border border-border bg-card p-card">
              <h3 className="mb-3 text-[15px] font-semibold text-ink">Payment Allocations</h3>
              {inv.allocations.length === 0 ? (
                <p className="text-[13px] text-muted">No confirmed payments allocated yet.</p>
              ) : (
                <div className="space-y-2 text-[13px]">
                  {inv.allocations.map((a) => (
                    <div key={a.id} className="flex items-center justify-between rounded-btn border border-border p-3">
                      <div>
                        <p className="font-medium text-ink">
                          {a.payment.paymentNumber} · {a.payment.method}
                        </p>
                        <p className="text-[12px] text-muted">{formatDateIST(a.allocatedAt)}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-semibold text-ink">{formatINRPrecise(a.amount)}</p>
                        <StatusBadge status={a.status} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-card border border-border bg-card p-card">
              <h3 className="mb-3 text-[15px] font-semibold text-ink">Adjustments & Notes History</h3>
              {inv.adjustments.length === 0 ? (
                <p className="text-[13px] text-muted">No adjustments recorded against this invoice.</p>
              ) : (
                <div className="space-y-2 text-[13px]">
                  {inv.adjustments.map((a) => (
                    <div key={a.id} className="flex items-center justify-between rounded-btn border border-border p-3">
                      <div>
                        <p className="font-medium text-ink">{a.invoiceNumber}</p>
                        <p className="text-[12px] text-muted">{a.notes}</p>
                      </div>
                      <p className="font-semibold text-ink">{formatINRPrecise(a.totalAmount)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <Modal
        open={payOpen}
        onClose={() => setPayOpen(false)}
        title={`Record Payment — ${inv?.invoiceNumber || ''}`}
        description={`Outstanding balance: ${formatINRPrecise(inv?.outstandingAmount || 0)}. Payment allocates directly to this invoice and updates the Digital Khata.`}
        footer={
          <>
            <Button variant="outline" disabled={payMut.isPending} onClick={() => setPayOpen(false)}>
              Cancel
            </Button>
            <Button loading={payMut.isPending} onClick={handleRecordPayment}>
              Confirm & Mark Paid
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Payment Method"
              required
              value={payForm.method}
              onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI (Manual Verified UTR)' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
              ]}
            />
            <Input
              label="Amount Received (₹)"
              type="number"
              step="0.01"
              required
              helperText={`Max: ${formatINRPrecise(inv?.outstandingAmount || 0)}`}
              value={payForm.amount}
              onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Payment Date"
              type="date"
              required
              value={payForm.collectedAt}
              onChange={(e) => setPayForm({ ...payForm, collectedAt: e.target.value })}
            />
            {payForm.method === 'UPI' ? (
              <Input
                label="UPI UTR Reference"
                required
                placeholder="412345678901"
                value={payForm.upiTransactionRef}
                onChange={(e) => setPayForm({ ...payForm, upiTransactionRef: e.target.value })}
              />
            ) : (
              <Input
                label="Receipt / Reference # (Optional)"
                value={payForm.referenceNumber}
                onChange={(e) => setPayForm({ ...payForm, referenceNumber: e.target.value })}
              />
            )}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Farmer Phone (Optional)"
              value={payForm.recipientPhone}
              onChange={(e) => setPayForm({ ...payForm, recipientPhone: e.target.value })}
            />
            <label className="flex items-center gap-2 pt-6 text-[13px] text-ink">
              <input
                type="checkbox"
                className="accent-[#287A50]"
                checked={payForm.sendReceiptNotification}
                onChange={(e) => setPayForm({ ...payForm, sendReceiptNotification: e.target.checked })}
              />
              Send Hindi receipt (SIMULATED)
            </label>
          </div>
          <Textarea
            label="Notes (Optional)"
            rows={2}
            value={payForm.notes}
            onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
          />
        </div>
      </Modal>

      <Modal
        open={adjOpen}
        onClose={() => {
          setAdjOpen(false);
          setAdjForm({ direction: 'CREDIT', amount: '', reason: '' });
        }}
        title="Record Invoice Adjustment"
        description="Creates an immutable Debit or Credit Note linked to this invoice and updates the Digital Khata."
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              disabled={adjMut.isPending}
              onClick={() => {
                setAdjOpen(false);
                setAdjForm({ direction: 'CREDIT', amount: '', reason: '' });
              }}
            >
              Cancel
            </Button>
            <Button
              loading={adjMut.isPending}
              onClick={() => adjMut.mutate({ ...adjForm, amount: Number(adjForm.amount) })}
            >
              Apply Adjustment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Adjustment Direction"
            value={adjForm.direction}
            onChange={(e) => setAdjForm({ ...adjForm, direction: e.target.value })}
            options={[
              { value: 'CREDIT', label: 'Credit Note (Reduce bill)' },
              { value: 'DEBIT', label: 'Debit Note (Increase bill)' },
            ]}
          />
          <Input
            label="Amount (₹)"
            type="number"
            step="0.01"
            required
            value={adjForm.amount}
            onChange={(e) => setAdjForm({ ...adjForm, amount: e.target.value })}
          />
          <Textarea
            label="Reason"
            required
            value={adjForm.reason}
            onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={cancelOpen}
        onClose={() => {
          setCancelOpen(false);
          setCancelReason('');
        }}
        title="Cancel Invoice"
        message="This will reverse the ledger debit and release linked jobs so they can be re-billed cleanly."
        confirmLabel="Cancel Invoice"
        loading={cancelMut.isPending}
        onConfirm={() => cancelMut.mutate(cancelReason)}
      >
        <Textarea
          label="Cancellation Reason"
          required
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}
