import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHeader, DataTable, StatusBadge, Button, Modal, Select, Input, ErrorState } from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINRPrecise, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const getInitialForm = () => ({ refundMethod: 'CASH', refundReference: '', refundedAt: todayIstIso() });

export default function RefundsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [target, setTarget] = useState(null);
  const [form, setForm] = useState(getInitialForm);

  const closeModal = () => {
    setTarget(null);
    setForm(getInitialForm());
  };

  const query = useQuery({
    queryKey: ['finance-deposits'],
    queryFn: () => unwrap(api.get('/finance/deposits')),
  });

  const refundMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.post(`/finance/deposits/${id}/confirm-refund`, payload)),
    onSuccess: () => {
      toast.success('Deposit refund payout confirmed');
      closeModal();
      qc.invalidateQueries({ queryKey: ['finance-deposits'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const rows = (query.data?.items || []).filter((e) => ['SETTLED_PENDING_REFUND', 'REFUNDED'].includes(e.status));

  return (
    <div>
      <PageHeader
        title="Security Deposit Refunds"
        subtitle="Dedicated financial payout confirmation queue. Refunds are marked completed only after confirmed payout reference."
      />
      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={rows}
          emptyTitle="No pending or completed deposit refunds"
          columns={[
            { key: 'settlementNumber', label: 'Settlement #' },
            { key: 'toolRentalCode', label: 'Rental #', render: (r) => r.toolRentalCode || r.toolRentalId },
            { key: 'farmerNameSnapshot', label: 'Farmer' },
            { key: 'depositRefundDue', label: 'Refund Due', align: 'right', render: (r) => formatINRPrecise(r.depositRefundDue) },
            { key: 'depositRefundConfirmed', label: 'Confirmed', align: 'right', render: (r) => formatINRPrecise(r.depositRefundConfirmed) },
            { key: 'refundReference', label: 'Reference', render: (r) => r.refundReference || '—' },
            { key: 'refundedAt', label: 'Paid Date', render: (r) => formatDateIST(r.refundedAt) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            {
              key: 'actions',
              label: '',
              align: 'right',
              render: (r) =>
                r.status === 'SETTLED_PENDING_REFUND' ? (
                  <Button
                    size="sm"
                    onClick={() => {
                      setForm(getInitialForm());
                      setTarget(r);
                    }}
                  >
                    Confirm Payout
                  </Button>
                ) : null,
            },
          ]}
        />
      )}

      <Modal
        open={Boolean(target)}
        onClose={closeModal}
        title={`Confirm Refund Payout — ${target?.settlementNumber || ''}`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closeModal} disabled={refundMut.isPending}>Cancel</Button>
            <Button
              loading={refundMut.isPending}
              onClick={() => {
                const refundedAtIso = safeIsoFromDateInput(form.refundedAt);
                if (!refundedAtIso) {
                  toast.error('Please select a valid refund date');
                  return;
                }
                refundMut.mutate({ id: target.id, payload: { ...form, refundedAt: refundedAtIso } });
              }}
            >
              Confirm Paid
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select label="Method" value={form.refundMethod} onChange={(e) => setForm({ ...form, refundMethod: e.target.value })} options={['CASH', 'UPI', 'BANK_TRANSFER'].map((m) => ({ value: m, label: m }))} />
          <Input label="Payout Reference" required value={form.refundReference} onChange={(e) => setForm({ ...form, refundReference: e.target.value })} />
          <Input label="Refund Date" type="date" required value={form.refundedAt} onChange={(e) => setForm({ ...form, refundedAt: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
