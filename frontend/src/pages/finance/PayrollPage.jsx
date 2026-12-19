import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, CheckCircle2, Wallet, Trash2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  StatusBadge,
  Modal,
  Input,
  Select,
  Textarea,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const EMPTY_OP = {
  operatorId: '',
  operatorNameSnapshot: '',
  approvedPayableHours: '',
  reportedEngineHours: '',
  hourlyWage: '',
  overtimeHours: '0',
  allowancesAmount: '0',
  deductionsAmount: '0',
  adjustmentAmount: '0',
  adjustmentReason: '',
};

const getInitialPayrollForm = () => ({
  periodLabel: '',
  periodStart: todayIstIso(),
  periodEnd: todayIstIso(),
  notes: '',
  items: [{ ...EMPTY_OP }],
});

const INITIAL_PAY_FORM = { paymentMethod: 'BANK_TRANSFER', paymentRef: '' };

export default function PayrollPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [payTarget, setPayTarget] = useState(null);
  const [payForm, setPayForm] = useState({ ...INITIAL_PAY_FORM });

  const [form, setForm] = useState(getInitialPayrollForm);

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm(getInitialPayrollForm());
  };

  const closePayModal = () => {
    setPayTarget(null);
    setPayForm({ ...INITIAL_PAY_FORM });
  };

  const query = useQuery({
    queryKey: ['payroll'],
    queryFn: () => unwrap(api.get('/finance/payroll')),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/payroll', payload)),
    onSuccess: () => {
      toast.success('Payroll draft generated from approved payable hours');
      closeCreateModal();
      qc.invalidateQueries({ queryKey: ['payroll'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const approveMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/finance/payroll/${id}/approve`)),
    onSuccess: () => {
      toast.success('Payroll approved');
      qc.invalidateQueries({ queryKey: ['payroll'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const payMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.post(`/finance/payroll/${id}/pay`, payload)),
    onSuccess: () => {
      toast.success('Payroll paid & recorded in OPERATOR_WAGES expenses');
      closePayModal();
      qc.invalidateQueries({ queryKey: ['payroll'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['equipment-performance'] });
      qc.invalidateQueries({ queryKey: ['seasonal-comparison'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const updateItem = (idx, field, val) => {
    setForm((p) => ({
      ...p,
      items: p.items.map((it, i) => (i === idx ? { ...it, [field]: val } : it)),
    }));
  };

  return (
    <div>
      <PageHeader
        title="Operator Payroll"
        subtitle="Computed strictly from Ritesh's approved payable hours (raw engine hours are never auto-paid)"
        actions={
          <Button icon={Plus} onClick={() => setCreateOpen(true)}>
            Create Payroll Run
          </Button>
        }
      />

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyTitle="No payroll runs created yet"
          emptyDescription="Create a payroll run using approved payable working hours and configured hourly wages."
          columns={[
            { key: 'payrollNumber', label: 'Payroll #' },
            { key: 'periodLabel', label: 'Period Label' },
            { key: 'dates', label: 'Dates (IST)', render: (r) => `${formatDateIST(r.periodStart)} – ${formatDateIST(r.periodEnd)}` },
            { key: 'operators', label: 'Operators', align: 'right', render: (r) => r.items?.length || 0 },
            { key: 'totalPayableHours', label: 'Payable Hrs', align: 'right', render: (r) => Number(r.totalPayableHours).toFixed(2) },
            { key: 'totalNetAmount', label: 'Net Payable', align: 'right', render: (r) => formatINR(r.totalNetAmount) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            {
              key: 'actions',
              label: 'Actions',
              align: 'right',
              render: (r) => (
                <div className="inline-flex gap-1.5">
                  {r.status === 'DRAFT' && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={CheckCircle2}
                      loading={approveMut.isPending && approveMut.variables === r.id}
                      onClick={() => approveMut.mutate(r.id)}
                    >
                      Approve
                    </Button>
                  )}
                  {r.status === 'APPROVED' && (
                    <Button size="sm" icon={Wallet} onClick={() => { setPayTarget(r); setPayForm({ paymentMethod: 'BANK_TRANSFER', paymentRef: '' }); }}>
                      Mark Paid
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      <Modal
        open={createOpen}
        onClose={closeCreateModal}
        title="Create Operator Payroll Run"
        description="Enter manager-approved payable hours separately from reported engine hours."
        size="xl"
        footer={
          <>
            <Button variant="outline" onClick={closeCreateModal} disabled={createMut.isPending}>Cancel</Button>
            <Button
              loading={createMut.isPending}
              onClick={() => {
                const startIso = safeIsoFromDateInput(form.periodStart);
                const endIso = safeIsoFromDateInput(form.periodEnd);
                if (!startIso || !endIso) {
                  toast.error('Please select valid period start and end dates');
                  return;
                }
                const invalidIdx = form.items.findIndex((it) => !(Number(it.approvedPayableHours) > 0));
                if (invalidIdx !== -1) {
                  toast.error(`Row ${invalidIdx + 1}: Approved payable hours must be greater than 0`);
                  return;
                }
                createMut.mutate({
                  periodLabel: form.periodLabel,
                  periodStart: startIso,
                  periodEnd: endIso,
                  notes: form.notes.trim() || null,
                  items: form.items.map((it) => ({
                    operatorId: it.operatorId,
                    operatorNameSnapshot: it.operatorNameSnapshot,
                    approvedPayableHours: Number(it.approvedPayableHours),
                    reportedEngineHours: it.reportedEngineHours ? Number(it.reportedEngineHours) : null,
                    hourlyWage: it.hourlyWage ? Number(it.hourlyWage) : undefined,
                    overtimeHours: Number(it.overtimeHours || 0),
                    allowancesAmount: Number(it.allowancesAmount || 0),
                    deductionsAmount: Number(it.deductionsAmount || 0),
                    adjustmentAmount: Number(it.adjustmentAmount || 0),
                    adjustmentReason: it.adjustmentReason.trim() || null,
                    hoursSourceType: 'APPROVED_PAYABLE',
                  })),
                });
              }}
            >
              Create Draft
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Period Label" required placeholder="March 2026" value={form.periodLabel} onChange={(e) => setForm({ ...form, periodLabel: e.target.value })} />
            <Input label="Period Start" type="date" required value={form.periodStart} onChange={(e) => setForm({ ...form, periodStart: e.target.value })} />
            <Input label="Period End" type="date" required value={form.periodEnd} onChange={(e) => setForm({ ...form, periodEnd: e.target.value })} />
          </div>

          <div className="space-y-3 rounded-card border border-border bg-app-bg p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-ink">Operators</h3>
              <Button variant="secondary" size="sm" icon={Plus} onClick={() => setForm((p) => ({ ...p, items: [...p.items, { ...EMPTY_OP }] }))}>
                Add Operator
              </Button>
            </div>
            {form.items.map((it, idx) => (
              <div key={idx} className="space-y-2 rounded-btn border border-border bg-card p-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <Input label="Operator ID" placeholder="OP-001" value={it.operatorId} onChange={(e) => updateItem(idx, 'operatorId', e.target.value)} />
                  <Input label="Name" placeholder="Operator Name" value={it.operatorNameSnapshot} onChange={(e) => updateItem(idx, 'operatorNameSnapshot', e.target.value)} />
                  <Input label="Payable Hrs*" type="number" step="0.5" value={it.approvedPayableHours} onChange={(e) => updateItem(idx, 'approvedPayableHours', e.target.value)} />
                  <Input label="Hourly Wage (₹)*" type="number" step="1" value={it.hourlyWage} onChange={(e) => updateItem(idx, 'hourlyWage', e.target.value)} />
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Input label="Overtime Hrs" type="number" step="0.5" value={it.overtimeHours} onChange={(e) => updateItem(idx, 'overtimeHours', e.target.value)} />
                  <Input label="Allowances (₹)" type="number" value={it.allowancesAmount} onChange={(e) => updateItem(idx, 'allowancesAmount', e.target.value)} />
                  <Input label="Deductions (₹)" type="number" value={it.deductionsAmount} onChange={(e) => updateItem(idx, 'deductionsAmount', e.target.value)} />
                  <div className="flex items-end gap-2">
                    <Input label="Adj (+/- ₹)" type="number" value={it.adjustmentAmount} onChange={(e) => updateItem(idx, 'adjustmentAmount', e.target.value)} />
                    {form.items.length > 1 && (
                      <button
                        type="button"
                        className="mb-2 rounded p-2 text-danger hover:bg-[#fef2f2]"
                        onClick={() => setForm((p) => ({ ...p, items: p.items.filter((_, i) => i !== idx) }))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>
                <Input
                  label="Adjustment Reason (Optional)"
                  placeholder="e.g., Bonus for extended harvest shift or advance recovery"
                  value={it.adjustmentReason}
                  onChange={(e) => updateItem(idx, 'adjustmentReason', e.target.value)}
                />
              </div>
            ))}
          </div>

          <Textarea
            label="Payroll Run Notes (Optional)"
            rows={2}
            placeholder="Additional notes for this payroll period..."
            value={form.notes}
            onChange={(e) => setForm({ ...form, notes: e.target.value })}
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(payTarget)}
        onClose={closePayModal}
        title={`Pay Payroll ${payTarget?.payrollNumber || ''}`}
        description={`Total net payout: ${formatINR(payTarget?.totalNetAmount)}. Automatically creates an OPERATOR_WAGES operating expense.`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closePayModal} disabled={payMut.isPending}>Cancel</Button>
            <Button loading={payMut.isPending} onClick={() => payMut.mutate({ id: payTarget.id, payload: payForm })}>
              Confirm Paid
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Payment Method"
            value={payForm.paymentMethod}
            onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
            options={['BANK_TRANSFER', 'UPI', 'CASH'].map((m) => ({ value: m, label: m.replace(/_/g, ' ') }))}
          />
          <Input
            label="Payment Reference"
            required
            placeholder="NEFT / UTR / Voucher #"
            value={payForm.paymentRef}
            onChange={(e) => setPayForm({ ...payForm, paymentRef: e.target.value })}
          />
        </div>
      </Modal>
    </div>
  );
}
