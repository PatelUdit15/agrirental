import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, RotateCcw } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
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
import { extractErrorMessage, formatDateIST, formatINRPrecise } from '../../utils/format.js';

export default function PaymentsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [methodFilter, setMethodFilter] = useState('');
  const [recordOpen, setRecordOpen] = useState(false);
  const [reverseTarget, setReverseTarget] = useState(null);
  const [reverseReason, setReverseReason] = useState('');

  const [form, setForm] = useState({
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
  });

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
  const openInvQuery = useQuery({
    queryKey: ['open-invoices-for-payment', form.farmerId],
    queryFn: () =>
      unwrap(api.get('/finance/invoices', { params: { farmerId: form.farmerId, limit: 50 } })),
    enabled: recordOpen && Boolean(form.farmerId.trim()),
  });

  const recordMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/payments', payload)),
    onSuccess: (p) => {
      toast.success(`Payment ${p.paymentNumber} recorded (${p.status})`);
      setRecordOpen(false);
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['khata'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const reverseMut = useMutation({
    mutationFn: ({ id, reason }) => unwrap(api.post(`/finance/payments/${id}/reverse`, { reason })),
    onSuccess: () => {
      toast.success('Payment reversed and invoice balances recalculated');
      setReverseTarget(null);
      setReverseReason('');
      qc.invalidateQueries({ queryKey: ['payments'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['khata'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const handleRecord = () => {
    const allocations =
      form.method !== 'CREDIT_HARVEST' && form.invoiceId && Number(form.allocationAmount) > 0
        ? [{ invoiceId: form.invoiceId, amount: Number(form.allocationAmount) }]
        : [];
    recordMut.mutate({
      farmerId: form.farmerId,
      farmerNameSnapshot: form.farmerNameSnapshot,
      villageNameSnapshot: form.villageNameSnapshot || null,
      method: form.method,
      amount: Number(form.amount),
      referenceNumber: form.referenceNumber || null,
      upiTransactionRef: form.method === 'UPI' ? form.upiTransactionRef : null,
      isManualVerification: true,
      expectedMandiDate: form.expectedMandiDate ? new Date(form.expectedMandiDate).toISOString() : null,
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
        title="Payments & Receipts"
        subtitle="Cash, manually verified UPI references, partial payments, harvest credit commitments, allocations, and authorized reversals"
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
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (row) =>
                  row.status !== 'REVERSED' ? (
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
                  ) : null,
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
        onClose={() => setRecordOpen(false)}
        title="Record Payment / Credit Commitment"
        description="UPI payments require a unique UTR reference. Invoices are marked PAID only when confirmed allocations cover the total."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setRecordOpen(false)}>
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
              onChange={(e) => setForm({ ...form, farmerId: e.target.value })}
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
              onChange={(e) => setForm({ ...form, amount: e.target.value, allocationAmount: e.target.value })}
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
                onChange={(e) => setForm({ ...form, allocationAmount: e.target.value })}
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

      <ConfirmDialog
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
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
