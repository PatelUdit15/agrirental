import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import { PageHeader, DataTable, StatusBadge, Button, Modal, Select, Input, ErrorState } from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINRPrecise, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const getInitialForm = () => ({ paymentMethod: 'BANK_TRANSFER', paymentRef: '', paidAt: todayIstIso() });

export default function EmiSchedulePage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [target, setTarget] = useState(null);
  const [form, setForm] = useState(getInitialForm);

  const closeModal = () => {
    setTarget(null);
    setForm(getInitialForm());
  };

  const query = useQuery({
    queryKey: ['all-emis'],
    queryFn: () => unwrap(api.get('/finance/loans/emis/schedule')),
  });

  const payMut = useMutation({
    mutationFn: ({ loanId, installmentId, payload }) =>
      unwrap(api.post(`/finance/loans/${loanId}/installments/${installmentId}/pay`, payload)),
    onSuccess: () => {
      toast.success('EMI paid — principal reduced liability, interest recorded as operating expense');
      closeModal();
      qc.invalidateQueries({ queryKey: ['all-emis'] });
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
      qc.invalidateQueries({ queryKey: ['equipment-performance'] });
      qc.invalidateQueries({ queryKey: ['seasonal-comparison'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  return (
    <div>
      <PageHeader
        title="EMI Schedule & Reminders"
        subtitle="Consolidated view of upcoming, overdue, and paid installments across all equipment loans"
      />
      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyTitle="No loan EMI installments scheduled"
          columns={[
            { key: 'loanNumber', label: 'Loan #' },
            { key: 'equipmentNameSnapshot', label: 'Equipment' },
            { key: 'installmentNumber', label: '#' },
            { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
            { key: 'principalComponent', label: 'Principal', align: 'right', render: (r) => formatINRPrecise(r.principalComponent) },
            { key: 'interestComponent', label: 'Interest Exp.', align: 'right', render: (r) => formatINRPrecise(r.interestComponent) },
            { key: 'totalEmi', label: 'Total EMI', align: 'right', render: (r) => formatINRPrecise(r.totalEmi) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.effectiveStatus || r.status} /> },
            {
              key: 'actions',
              label: '',
              align: 'right',
              render: (r) =>
                r.status !== 'PAID' ? (
                  <Button
                    size="sm"
                    icon={CheckCircle2}
                    onClick={() => {
                      setForm(getInitialForm());
                      setTarget(r);
                    }}
                  >
                    Pay
                  </Button>
                ) : null,
            },
          ]}
        />
      )}

      <Modal
        open={Boolean(target)}
        onClose={closeModal}
        title={`Pay EMI #${target?.installmentNumber || ''} (${target?.loanNumber || ''})`}
        description={target ? `Principal ${formatINRPrecise(target.principalComponent)} ↓ liability · Interest ${formatINRPrecise(target.interestComponent)} → LOAN_INTEREST expense.` : ''}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closeModal} disabled={payMut.isPending}>Cancel</Button>
            <Button
              loading={payMut.isPending}
              onClick={() => {
                const paidAtIso = safeIsoFromDateInput(form.paidAt);
                if (!paidAtIso) {
                  toast.error('Please select a valid payment date');
                  return;
                }
                payMut.mutate({ loanId: target.loanId, installmentId: target.id, payload: { ...form, paidAt: paidAtIso } });
              }}
            >
              Confirm Paid
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select label="Method" value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })} options={['BANK_TRANSFER', 'UPI', 'CASH'].map((m) => ({ value: m, label: m }))} />
          <Input label="Payment Reference" required value={form.paymentRef} onChange={(e) => setForm({ ...form, paymentRef: e.target.value })} />
          <Input label="Paid Date" type="date" required value={form.paidAt} onChange={(e) => setForm({ ...form, paidAt: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
