import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ShieldAlert, CheckCircle2, Wallet, RefreshCw } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  Button,
  DataTable,
  Modal,
  Input,
  Select,
  Textarea,
  StatusBadge,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, formatINRPrecise, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const INITIAL_SETTLE_FORM = {
  toolRentalId: '',
  toolRentalCode: '',
  farmerId: '',
  farmerNameSnapshot: '',
  villageNameSnapshot: '',
  equipmentCodeSnapshot: '',
  equipmentNameSnapshot: 'Battery Sprayer',
  normalRentalCharge: '600',
  lateRentalCharge: '900',
  approvedDamageCharge: '400',
  depositCollected: '1000',
  priorRentalPaid: '0',
  createRentalInvoice: true,
  notes: '',
};

const getInitialRefundForm = () => ({
  refundMethod: 'CASH',
  refundReference: '',
  refundedAt: todayIstIso(),
  reason: '',
});

export default function DepositsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [settleOpen, setSettleOpen] = useState(false);
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundForm, setRefundForm] = useState(getInitialRefundForm);

  const [form, setForm] = useState({ ...INITIAL_SETTLE_FORM });

  const closeSettleModal = () => {
    setSettleOpen(false);
    setForm({ ...INITIAL_SETTLE_FORM });
  };

  const closeRefundModal = () => {
    setRefundTarget(null);
    setRefundForm(getInitialRefundForm());
  };

  const query = useQuery({
    queryKey: ['finance-deposits'],
    queryFn: () => unwrap(api.get('/finance/deposits')),
  });

  const settleMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/deposits/settle', payload)),
    onSuccess: (res) => {
      toast.success(
        `Deposit settled (${res.settlement.settlementNumber}). Refund due: ${formatINR(res.settlement.depositRefundDue)}.`
      );
      closeSettleModal();
      qc.invalidateQueries({ queryKey: ['finance-deposits'] });
      qc.invalidateQueries({ queryKey: ['invoices'] });
      qc.invalidateQueries({ queryKey: ['khata'] });
      qc.invalidateQueries({ queryKey: ['receivables'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const refundMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.post(`/finance/deposits/${id}/confirm-refund`, payload)),
    onSuccess: (res) => {
      toast.success(`Refund of ${formatINR(res.depositRefundConfirmed)} confirmed!`);
      closeRefundModal();
      qc.invalidateQueries({ queryKey: ['finance-deposits'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openFromUpstream = (t) => {
    const depVal = t.depositAmountCollected ?? t.securityDepositAmount ?? 1000;
    setForm({
      toolRentalId: t.id,
      toolRentalCode: t.rentalCode || '',
      farmerId: t.farmerId || '',
      farmerNameSnapshot: t.farmerNameSnapshot || '',
      villageNameSnapshot: t.farmerVillageSnapshot || '',
      equipmentCodeSnapshot: t.equipmentCode || '',
      equipmentNameSnapshot: t.equipmentName || 'Portable Tool',
      normalRentalCharge: String(t.plannedRentalCharge ?? 0),
      lateRentalCharge: String(t.lateRentalCharge ?? 0),
      approvedDamageCharge: String(t.approvedDamageCharge ?? 0),
      depositCollected: String(depVal),
      priorRentalPaid: '0',
      createRentalInvoice: true,
      notes: '',
    });
    setSettleOpen(true);
  };

  const summary = query.data?.summary || {};
  const unsettled = query.data?.unsettledUpstream || [];

  // Live preview of mandatory deposit settlement math
  const normal = Number(form.normalRentalCharge || 0);
  const late = Number(form.lateRentalCharge || 0);
  const damage = Number(form.approvedDamageCharge || 0);
  const dep = Number(form.depositCollected || 0);
  const prior = Number(form.priorRentalPaid || 0);
  const deduction = Math.min(dep, damage);
  const refundDue = Math.max(0, dep - deduction);
  const excessDamage = Math.max(0, damage - deduction);
  const remainingPayable = Math.max(0, normal + late + excessDamage - prior);

  return (
    <div>
      <PageHeader
        title="Portable Tool Deposits & Settlements"
        subtitle="Refundable deposits are tracked strictly as LIABILITIES (never rental revenue). Approved damage is deducted once without double counting."
        actions={
          <Button icon={Plus} onClick={() => setSettleOpen(true)}>
            Settle Tool Deposit
          </Button>
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Deposits Currently Held"
          value={formatINR(summary.depositsHeld)}
          subtitle="Liability (excluded from revenue)"
          icon={Wallet}
          tone="info"
        />
        <StatCard
          title="Pending Refund Payouts"
          value={formatINR(summary.pendingRefunds)}
          subtitle="Awaiting financial confirmation"
          icon={ShieldAlert}
          tone={summary.pendingRefunds > 0 ? 'warning' : 'default'}
        />
        <StatCard
          title="Approved Damage Deducted"
          value={formatINR(summary.totalDeducted)}
          subtitle="Deducted directly from deposit"
          icon={RefreshCw}
        />
        <StatCard
          title="Refunds Confirmed"
          value={formatINR(summary.totalRefunded)}
          subtitle="Verified payout transactions"
          icon={CheckCircle2}
          tone="success"
        />
      </div>

      {unsettled.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-2 text-[15px] font-semibold text-ink">
            Unsettled Tool Rentals from Rohit Module ({unsettled.length})
          </h2>
          <DataTable
            data={unsettled}
            columns={[
              { key: 'rentalCode', label: 'Rental #' },
              { key: 'equipmentName', label: 'Tool', render: (r) => `${r.equipmentName || 'Tool'} (${r.equipmentCode || '—'})` },
              { key: 'farmerNameSnapshot', label: 'Farmer' },
              { key: 'plannedRentalCharge', label: 'Normal', align: 'right', render: (r) => formatINR(r.plannedRentalCharge) },
              { key: 'lateRentalCharge', label: 'Late', align: 'right', render: (r) => formatINR(r.lateRentalCharge) },
              { key: 'approvedDamageCharge', label: 'Damage', align: 'right', render: (r) => formatINR(r.approvedDamageCharge) },
              { key: 'securityDepositAmount', label: 'Deposit', align: 'right', render: (r) => formatINR(r.depositAmountCollected ?? r.securityDepositAmount) },
              { key: 'status', label: 'Physical Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'action',
                label: '',
                align: 'right',
                render: (r) => (
                  <Button size="sm" onClick={() => openFromUpstream(r)}>
                    Settle Financially
                  </Button>
                ),
              },
            ]}
          />
        </div>
      )}

      <h2 className="mb-2 text-[15px] font-semibold text-ink">Authoritative Deposit Ledger & Settlements</h2>
      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyTitle="No deposit settlements recorded yet"
          emptyDescription="Select an unsettled tool rental from Rohit's module above or settle manually."
          columns={[
            { key: 'settlementNumber', label: 'Settlement #' },
            { key: 'toolRentalCode', label: 'Tool Rental', render: (r) => r.toolRentalCode || r.toolRentalId },
            { key: 'farmerNameSnapshot', label: 'Farmer' },
            { key: 'totalCharges', label: 'Total Charges', align: 'right', render: (r) => formatINR(r.totalCharges) },
            { key: 'depositCollected', label: 'Deposit', align: 'right', render: (r) => formatINR(r.depositCollected) },
            { key: 'depositDeduction', label: 'Deducted', align: 'right', render: (r) => formatINR(r.depositDeduction) },
            { key: 'depositRefundDue', label: 'Refund Due', align: 'right', render: (r) => formatINR(r.depositRefundDue) },
            { key: 'remainingRentalPayable', label: 'Rental Payable', align: 'right', render: (r) => formatINR(r.remainingRentalPayable) },
            { key: 'settledAt', label: 'Settled', render: (r) => formatDateIST(r.settledAt) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            {
              key: 'actions',
              label: '',
              align: 'right',
              render: (r) =>
                r.status === 'SETTLED_PENDING_REFUND' ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setRefundTarget(r);
                      setRefundForm(getInitialRefundForm());
                    }}
                  >
                    Confirm Refund
                  </Button>
                ) : null,
            },
          ]}
        />
      )}

      {/* Settle Modal */}
      <Modal
        open={settleOpen}
        onClose={closeSettleModal}
        title="Settle Portable Tool Deposit"
        description="Deducts approved damage once from deposit liability; bills normal + late + excess damage without double counting."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={closeSettleModal} disabled={settleMut.isPending}>Cancel</Button>
            <Button
              loading={settleMut.isPending}
              onClick={() =>
                settleMut.mutate({
                  ...form,
                  normalRentalCharge: normal,
                  lateRentalCharge: late,
                  approvedDamageCharge: damage,
                  depositCollected: dep,
                  priorRentalPaid: prior,
                })
              }
            >
              Complete Settlement
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input label="Tool Rental ID" required value={form.toolRentalId} onChange={(e) => setForm({ ...form, toolRentalId: e.target.value })} />
            <Input label="Rental Code" value={form.toolRentalCode} onChange={(e) => setForm({ ...form, toolRentalCode: e.target.value })} />
            <Input label="Tool Name" value={form.equipmentNameSnapshot} onChange={(e) => setForm({ ...form, equipmentNameSnapshot: e.target.value })} />
            <Input label="Farmer ID" required value={form.farmerId} onChange={(e) => setForm({ ...form, farmerId: e.target.value })} />
            <Input label="Farmer Name" required value={form.farmerNameSnapshot} onChange={(e) => setForm({ ...form, farmerNameSnapshot: e.target.value })} />
            <Input label="Village" value={form.villageNameSnapshot} onChange={(e) => setForm({ ...form, villageNameSnapshot: e.target.value })} />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Input label="Normal Rental (₹)" type="number" value={form.normalRentalCharge} onChange={(e) => setForm({ ...form, normalRentalCharge: e.target.value })} />
            <Input label="Late Charge (₹)" type="number" value={form.lateRentalCharge} onChange={(e) => setForm({ ...form, lateRentalCharge: e.target.value })} />
            <Input label="Damage (₹)" type="number" value={form.approvedDamageCharge} onChange={(e) => setForm({ ...form, approvedDamageCharge: e.target.value })} />
            <Input label="Deposit Held (₹)" type="number" value={form.depositCollected} onChange={(e) => setForm({ ...form, depositCollected: e.target.value })} />
            <Input label="Prior Paid (₹)" type="number" value={form.priorRentalPaid} onChange={(e) => setForm({ ...form, priorRentalPaid: e.target.value })} />
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-card border border-border bg-app-bg p-4 text-[13px] sm:grid-cols-4">
            <div>
              <p className="text-muted">Total Charges</p>
              <p className="text-[16px] font-semibold text-ink">{formatINRPrecise(normal + late + damage)}</p>
            </div>
            <div>
              <p className="text-muted">Deposit Deduction</p>
              <p className="text-[16px] font-semibold text-warning">{formatINRPrecise(deduction)}</p>
            </div>
            <div>
              <p className="text-muted">Deposit Refund Due</p>
              <p className="text-[16px] font-semibold text-success">{formatINRPrecise(refundDue)}</p>
            </div>
            <div>
              <p className="text-muted">Remaining Rental Payable</p>
              <p className="text-[16px] font-semibold text-danger">{formatINRPrecise(remainingPayable)}</p>
            </div>
          </div>

          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input
              type="checkbox"
              className="accent-[#287A50]"
              checked={form.createRentalInvoice}
              onChange={(e) => setForm({ ...form, createRentalInvoice: e.target.checked })}
            />
            Generate invoice for normal + late + excess damage (never double-counts deducted damage)
          </label>
          <Textarea label="Notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </div>
      </Modal>

      {/* Confirm Refund Modal */}
      <Modal
        open={Boolean(refundTarget)}
        onClose={closeRefundModal}
        title={`Confirm Refund — ${refundTarget?.settlementNumber || ''}`}
        description={`Actual payout confirmation for ${formatINRPrecise(refundTarget?.depositRefundDue || 0)}.`}
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closeRefundModal} disabled={refundMut.isPending}>Cancel</Button>
            <Button
              loading={refundMut.isPending}
              onClick={() => {
                const refundedAtIso = safeIsoFromDateInput(refundForm.refundedAt);
                if (!refundedAtIso) {
                  toast.error('Please select a valid refund date');
                  return;
                }
                refundMut.mutate({
                  id: refundTarget.id,
                  payload: {
                    ...refundForm,
                    refundedAt: refundedAtIso,
                    reason: refundForm.reason.trim() || null,
                  },
                });
              }}
            >
              Confirm Refund Paid
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Refund Method"
            value={refundForm.refundMethod}
            onChange={(e) => setRefundForm({ ...refundForm, refundMethod: e.target.value })}
            options={['CASH', 'UPI', 'BANK_TRANSFER'].map((m) => ({ value: m, label: m.replace(/_/g, ' ') }))}
          />
          <Input
            label="Financial Reference / Voucher #"
            required
            placeholder="CASH-VCH-01 / UTR"
            value={refundForm.refundReference}
            onChange={(e) => setRefundForm({ ...refundForm, refundReference: e.target.value })}
          />
          <Input label="Refund Date" type="date" required value={refundForm.refundedAt} onChange={(e) => setRefundForm({ ...refundForm, refundedAt: e.target.value })} />
          <Textarea
            label="Reason / Remarks (Optional)"
            rows={2}
            placeholder="e.g., Refunded directly to farmer at counter"
            value={refundForm.reason}
            onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })}
          />
        </div>
      </Modal>
    </div>
  );
}
