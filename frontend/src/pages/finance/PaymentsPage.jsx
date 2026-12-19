import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw, CheckCircle2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  FilterBar,
  SearchInput,
  Select,
  DataTable,
  Pagination,
  StatusBadge,
  Modal,
  Input,
  Textarea,
  ConfirmDialog,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINRPrecise, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const INITIAL_PAYMENT_FORM = {
  farmerId: '',
  farmerNameSnapshot: '',
  villageNameSnapshot: '',
  method: 'CASH',
  amount: '',
  referenceNumber: '',
  upiTransactionRef: '',
  expectedMandiDate: '',
  recipientPhone: '',
  sendReceiptNotification: false,
  invoiceId: '',
  allocationAmount: '',
  notes: '',
};

export default function PaymentsPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['finance:payments:write']);
  const toast = useToast();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [recordOpen, setRecordOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [confirmForm, setConfirmForm] = useState({
    method: 'CASH',
    referenceNumber: '',
    upiTransactionRef: '',
    collectedAt: todayIstIso(),
    invoiceId: '',
    allocationAmount: '',
    notes: '',
  });

  const [form, setForm] = useState({ ...INITIAL_PAYMENT_FORM });
  const [allocationTouched, setAllocationTouched] = useState(false);

  const closeRecordModal = () => {
    setRecordOpen(false);
    setForm({ ...INITIAL_PAYMENT_FORM });
    setAllocationTouched(false);
  };

  const invalidatePaymentRelated = () => {
    qc.invalidateQueries({ queryKey: ['payments'] });
    qc.invalidateQueries({ queryKey: ['invoices'] });
    qc.invalidateQueries({ queryKey: ['khata'] });
    qc.invalidateQueries({ queryKey: ['receivables'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
    qc.invalidateQueries({ queryKey: ['owner-summary'] });
    qc.invalidateQueries({ queryKey: ['reconciliation'] });
  };

  const query = useQuery({
    queryKey: ['payments', page, search, methodFilter],
    queryFn: () =>
      unwrap(
        api.get('/finance/payments', {
          params: { page, limit: 20, search: search || undefined, method: methodFilter || undefined },
        })
      ),
  });

  // Load open invoices for optional allocation helper
  const trimmedFarmerId = form.farmerId.trim();
  const openInvQuery = useQuery({
    queryKey: ['open-invoices-for-payment', trimmedFarmerId],
    queryFn: () =>
      unwrap(api.get('/finance/invoices', { params: { farmerId: trimmedFarmerId, limit: 50 } })),
    enabled: recordOpen && Boolean(trimmedFarmerId),
  });

  const recordMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/payments', payload)),
    onSuccess: (p) => {
      toast.success(`Payment ${p.paymentNumber} recorded (${p.status})`);
      closeRecordModal();
      invalidatePaymentRelated();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const reverseMut = useMutation({
    mutationFn: ({ id, reason }) => unwrap(api.post(`/finance/payments/${id}/reverse`, { reason })),
    onSuccess: () => {
      toast.success('Payment reversed and invoice balances recalculated');
      setReverseTarget(null);
      setReverseReason('');
      invalidatePaymentRelated();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const confirmOpenInvQuery = useQuery({
    queryKey: ['open-invoices-for-confirm', confirmTarget?.farmerId],
    queryFn: () =>
      unwrap(api.get('/finance/invoices', { params: { farmerId: confirmTarget.farmerId, limit: 50 } })),
    enabled: Boolean(confirmTarget?.farmerId),
  });

  const confirmMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.post(`/finance/payments/${id}/confirm`, payload)),
    onSuccess: (p) => {
      toast.success(`Payment ${p.paymentNumber} confirmed`);
      setConfirmTarget(null);
      invalidatePaymentRelated();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openConfirmModal = (row) => {
    setConfirmTarget(row);
    setConfirmForm({
      method: row.method === 'UPI' || row.method === 'BANK_TRANSFER' ? row.method : 'CASH',
      referenceNumber: row.referenceNumber || '',
      upiTransactionRef: row.upiTransactionRef || '',
      collectedAt: todayIstIso(),
      invoiceId: '',
      allocationAmount: String(Number(row.amount)),
      notes: '',
    });
  };

  const handleConfirm = () => {
    if (confirmForm.method === 'UPI' && !confirmForm.upiTransactionRef.trim()) {
      toast.error('UPI UTR reference is required to confirm payment');
      return;
    }
    const collectedIso = safeIsoFromDateInput(confirmForm.collectedAt);
    if (!collectedIso) {
      toast.error('Please enter a valid confirmation date');
      return;
    }
    const allocations =
      confirmForm.invoiceId && Number(confirmForm.allocationAmount) > 0
        ? [{ invoiceId: confirmForm.invoiceId, amount: Number(confirmForm.allocationAmount) }]
        : [];
    confirmMut.mutate({
      id: confirmTarget.id,
      payload: {
        method: confirmForm.method,
        referenceNumber: confirmForm.referenceNumber.trim() || null,
        upiTransactionRef: confirmForm.method === 'UPI' ? confirmForm.upiTransactionRef.trim() : null,
        collectedAt: collectedIso,
        notes: confirmForm.notes.trim() || null,
        allocations,
      },
    });
  };

  const handleRecord = () => {
    const allocations =
      form.method !== 'CREDIT_HARVEST' && form.invoiceId && Number(form.allocationAmount) > 0
        ? [{ invoiceId: form.invoiceId, amount: Number(form.allocationAmount) }]
        : [];
    recordMut.mutate({
      farmerId: form.farmerId.trim(),
      farmerNameSnapshot: form.farmerNameSnapshot,
      villageNameSnapshot: form.villageNameSnapshot || null,
      method: form.method,
      amount: Number(form.amount),
      referenceNumber: form.referenceNumber || null,
      upiTransactionRef: form.method === 'UPI' ? form.upiTransactionRef : null,
      isManualVerification: true,
      expectedMandiDate: safeIsoFromDateInput(form.expectedMandiDate),
      recipientPhone: form.recipientPhone || null,
      sendReceiptNotification: form.sendReceiptNotification,
      notes: form.notes || null,
      allocations,
    });
  };

  const farmerOpenInvoices = (openInvQuery.data?.items || []).filter(
    (i) => Number(i.outstandingAmount) > 0 && i.status !== 'CANCELLED'
  );

  return (
    <div>
      <PageHeader
        title="Payments, Receipts & Advances"
        subtitle="Cash, manually verified UPI references, partial payments, advance/farmer credit balances, harvest credit commitments, and reversals"
        actions={
          <Button icon={Plus} onClick={() => setRecordOpen(true)}>
            Record Payment
          </Button>
        }
      />

      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          placeholder="Search receipt #, farmer, UTR..."
        />
        <div className="w-48">
          <Select
            value={methodFilter}
            onChange={(e) => {
              setMethodFilter(e.target.value);
              setPage(1);
            }}
            placeholder="All Methods"
            options={['CASH', 'UPI', 'CREDIT_HARVEST', 'BANK_TRANSFER'].map((m) => ({
              value: m,
              label: m.replace(/_/g, ' '),
            }))}
          />
        </div>
      </FilterBar>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <>
          <DataTable
            loading={query.isLoading}
            data={query.data?.items || []}
            emptyTitle="No payments recorded yet"
            emptyDescription="Record cash, verified UPI, bank transfer, or harvest credit entries."
            columns={[
              { key: 'paymentNumber', label: 'Receipt #' },
              { key: 'farmerNameSnapshot', label: 'Farmer' },
              { key: 'method', label: 'Method', render: (r) => <StatusBadge status={r.method} /> },
              { key: 'ref', label: 'Ref / UTR', render: (r) => r.upiTransactionRef || r.referenceNumber || '—' },
              { key: 'collectedAt', label: 'Date (IST)', render: (r) => formatDateIST(r.collectedAt) },
              { key: 'amount', label: 'Amount', align: 'right', render: (r) => formatINRPrecise(r.amount) },
              { key: 'allocatedAmount', label: 'Allocated', align: 'right', render: (r) => formatINRPrecise(r.allocatedAmount) },
              {
                key: 'unallocatedAmount',
                label: 'Advance / Credit',
                align: 'right',
                render: (r) =>
                  Number(r.unallocatedAmount) > 0 ? (
                    <span className="font-medium text-primary">{formatINRPrecise(r.unallocatedAmount)}</span>
                  ) : (
                    '—'
                  ),
              },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (row) => (
                  <div className="inline-flex items-center gap-1">
                    {canWrite && row.status === 'PENDING' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={CheckCircle2}
                        onClick={(e) => {
                          e.stopPropagation();
                          openConfirmModal(row);
                        }}
                      >
                        Confirm Paid
                      </Button>
                    )}
                    {row.status !== 'REVERSED' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={RotateCcw}
                        onClick={(e) => {
                          e.stopPropagation();
                          setReverseTarget(row);
                          setReverseReason('');
                        }}
                      >
                        Reverse
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
          <Pagination
            page={query.data?.pagination?.page || 1}
            totalPages={query.data?.pagination?.totalPages || 1}
            total={query.data?.pagination?.total || 0}
            limit={query.data?.pagination?.limit || 20}
            onPageChange={setPage}
          />
        </>
      )}

      <Modal
        open={recordOpen}
        onClose={closeRecordModal}
        title="Record Payment / Credit Commitment"
        description="UPI payments require a unique UTR reference. Invoices are marked PAID only when confirmed allocations cover the total."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={closeRecordModal} disabled={recordMut.isPending}>
              Cancel
            </Button>
            <Button loading={recordMut.isPending} onClick={handleRecord}>
              Save Payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label="Farmer ID"
              required
              placeholder="FRM-1001"
              value={form.farmerId}
              onChange={(e) => setForm({ ...form, farmerId: e.target.value, invoiceId: '' })}
            />
            <Input
              label="Farmer Name"
              required
              placeholder="Ramesh Patel"
              value={form.farmerNameSnapshot}
              onChange={(e) => setForm({ ...form, farmerNameSnapshot: e.target.value })}
            />
            <Input
              label="Village"
              placeholder="Village A"
              value={form.villageNameSnapshot}
              onChange={(e) => setForm({ ...form, villageNameSnapshot: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Select
              label="Payment Method"
              required
              value={form.method}
              onChange={(e) => setForm({ ...form, method: e.target.value })}
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI (Manual Verified Ref)' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
                { value: 'CREDIT_HARVEST', label: 'Credit After Crop Sale' },
              ]}
            />
            <Input
              label="Amount (₹)"
              type="number"
              step="0.01"
              required
              value={form.amount}
              onChange={(e) => {
                const nextAmt = e.target.value;
                setForm((prev) => ({
                  ...prev,
                  amount: nextAmt,
                  allocationAmount: allocationTouched ? prev.allocationAmount : nextAmt,
                }));
              }}
            />
            {form.method === 'UPI' ? (
              <Input
                label="UPI UTR Reference"
                required
                placeholder="412345678901"
                value={form.upiTransactionRef}
                onChange={(e) => setForm({ ...form, upiTransactionRef: e.target.value })}
              />
            ) : form.method === 'CREDIT_HARVEST' ? (
              <Input
                label="Expected Mandi Date"
                type="date"
                value={form.expectedMandiDate}
                onChange={(e) => setForm({ ...form, expectedMandiDate: e.target.value })}
              />
            ) : (
              <Input
                label="Receipt / Ref #"
                value={form.referenceNumber}
                onChange={(e) => setForm({ ...form, referenceNumber: e.target.value })}
              />
            )}
          </div>

          {form.method !== 'CREDIT_HARVEST' && (
            <div className="grid grid-cols-1 gap-4 rounded-btn border border-border bg-app-bg p-3.5 sm:grid-cols-2">
              <Select
                label="Allocate to Open Invoice (Optional)"
                placeholder="Leave unallocated or select invoice"
                value={form.invoiceId}
                onChange={(e) => setForm({ ...form, invoiceId: e.target.value })}
                options={farmerOpenInvoices.map((inv) => ({
                  value: inv.id,
                  label: `${inv.invoiceNumber} — Due ${formatINRPrecise(inv.outstandingAmount)}`,
                }))}
              />
              <Input
                label="Allocation Amount (₹)"
                type="number"
                step="0.01"
                value={form.allocationAmount}
                onChange={(e) => {
                  setAllocationTouched(true);
                  setForm({ ...form, allocationAmount: e.target.value });
                }}
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Farmer Phone (for Hindi receipt)"
              value={form.recipientPhone}
              onChange={(e) => setForm({ ...form, recipientPhone: e.target.value })}
            />
            <label className="flex items-center gap-2 pt-6 text-[13px] text-ink">
              <input
                type="checkbox"
                className="accent-[#287A50]"
                checked={form.sendReceiptNotification}
                onChange={(e) => setForm({ ...form, sendReceiptNotification: e.target.checked })}
              />
              Send Hindi payment receipt (SIMULATED adapter)
            </label>
          </div>
          <Textarea label="Notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>

      <Modal
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        title={`Confirm Payment — ${confirmTarget?.paymentNumber || ''}`}
        description={
          confirmTarget
            ? `Confirm receipt of ${formatINRPrecise(confirmTarget.amount)} from ${confirmTarget.farmerNameSnapshot}. Optionally allocate it directly to an open invoice.`
            : ''
        }
        footer={
          <>
            <Button variant="outline" disabled={confirmMut.isPending} onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button loading={confirmMut.isPending} onClick={handleConfirm}>
              Confirm Payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Received Via"
              required
              value={confirmForm.method}
              onChange={(e) => setConfirmForm({ ...confirmForm, method: e.target.value })}
              options={[
                { value: 'CASH', label: 'Cash' },
                { value: 'UPI', label: 'UPI (Manual Verified UTR)' },
                { value: 'BANK_TRANSFER', label: 'Bank Transfer' },
              ]}
            />
            <Input
              label="Confirmation Date"
              type="date"
              required
              value={confirmForm.collectedAt}
              onChange={(e) => setConfirmForm({ ...confirmForm, collectedAt: e.target.value })}
            />
          </div>
          {confirmForm.method === 'UPI' ? (
            <Input
              label="UPI UTR Reference"
              required
              placeholder="412345678901"
              value={confirmForm.upiTransactionRef}
              onChange={(e) => setConfirmForm({ ...confirmForm, upiTransactionRef: e.target.value })}
            />
          ) : (
            <Input
              label="Receipt / Reference # (Optional)"
              value={confirmForm.referenceNumber}
              onChange={(e) => setConfirmForm({ ...confirmForm, referenceNumber: e.target.value })}
            />
          )}
          <div className="grid grid-cols-1 gap-4 rounded-btn border border-border bg-app-bg p-3.5 sm:grid-cols-2">
            <Select
              label="Allocate to Open Invoice (Optional)"
              placeholder="Leave as Advance / Credit"
              value={confirmForm.invoiceId}
              onChange={(e) => setConfirmForm({ ...confirmForm, invoiceId: e.target.value })}
              options={(confirmOpenInvQuery.data?.items || [])
                .filter((i) => Number(i.outstandingAmount) > 0 && i.status !== 'CANCELLED')
                .map((inv) => ({
                  value: inv.id,
                  label: `${inv.invoiceNumber} — Due ${formatINRPrecise(inv.outstandingAmount)}`,
                }))}
            />
            <Input
              label="Allocation Amount (₹)"
              type="number"
              step="0.01"
              value={confirmForm.allocationAmount}
              onChange={(e) => setConfirmForm({ ...confirmForm, allocationAmount: e.target.value })}
            />
          </div>
          <Textarea
            label="Notes (Optional)"
            rows={2}
            value={confirmForm.notes}
            onChange={(e) => setConfirmForm({ ...confirmForm, notes: e.target.value })}
          />
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(reverseTarget)}
        onClose={() => {
          setReverseTarget(null);
          setReverseReason('');
        }}
        title={`Reverse Payment ${reverseTarget?.paymentNumber || ''}`}
        message="This writes an immutable reversal transaction and restores outstanding balances on linked invoices."
        confirmLabel="Reverse Payment"
        loading={reverseMut.isPending}
        onConfirm={() => reverseMut.mutate({ id: reverseTarget.id, reason: reverseReason })}
      >
        <Textarea
          label="Authorized Reversal Reason"
          required
          value={reverseReason}
          onChange={(e) => setReverseReason(e.target.value)}
        />
      </ConfirmDialog>
    </div>
  );
}
