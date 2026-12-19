import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { Plus, Bell, ArrowLeft } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateIST, formatDateTimeIST, extractErrorMessage, todayIstIso } from '../../utils/format.js';

function istDayStartMs(dateStr) {
  if (!dateStr) return NaN;
  const trimmed = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return Date.parse(`${trimmed}T00:00:00Z`);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return NaN;
  const istDay = new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  return Date.parse(`${istDay}T00:00:00Z`);
}
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  Pagination,
  Input,
  Select,
  Textarea,
  StatCard,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export function PortableToolsPage() {
  const q = useQuery({ queryKey: ['tools'], queryFn: () => unwrap(api.get('/tools')) });
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader
        title="Portable Tool Inventory"
        subtitle="Individually tracked battery sprayers & water pumps (₹300/day + ₹1,000 refundable deposit)."
        actions={<Link to="/tool-rentals/checkout"><Button icon={Plus}>Checkout Tool</Button></Link>}
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'equipmentCode', label: 'Tool Code', render: (r) => <span className="font-semibold text-primary">{r.equipmentCode}</span> },
          { key: 'name', label: 'Tool' },
          { key: 'rate', label: 'Rate / Deposit', render: (r) => `${formatINR(r.dailyRate || 300)}/day · ${formatINR(r.securityDeposit || 1000)}` },
          { key: 'condition', label: 'Condition', render: (r) => <StatusBadge status={r.condition} /> },
          { key: 'availability', label: 'Availability', render: (r) => <StatusBadge status={r.availability} /> },
          {
            key: 'custody',
            label: 'Current Custody',
            render: (r) =>
              r.activeRental ? (
                <div>
                  <div className="font-medium">{r.activeRental.farmerNameSnapshot}</div>
                  <div className="text-[12px] text-muted">Due {formatDateIST(r.activeRental.expectedReturnAt)}</div>
                </div>
              ) : (
                'In Store'
              ),
          },
          {
            key: 'action',
            label: '',
            align: 'right',
            render: (r) =>
              r.activeRental ? (
                <Link to={`/tool-rentals/${r.activeRental.id}/return`}>
                  <Button variant="outline" size="sm">Return</Button>
                </Link>
              ) : null,
          },
        ]}
      />
    </div>
  );
}

export function ToolRentalsPage() {
  const [page, setPage] = useState(1);
  const q = useQuery({
    queryKey: ['tool-rentals', page],
    queryFn: () => unwrap(api.get('/tool-rentals', { params: { page, limit: 15 } })),
  });
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const items = q.data?.items || [];
  const meta = q.data?.meta;

  return (
    <div>
      <PageHeader
        title="Tool Rentals"
        subtitle="Track checkout, return inspections, late charges, and deposit settlements."
        actions={
          <div className="flex gap-2">
            <Link to="/tool-rentals/overdue"><Button variant="outline">Overdue Queue</Button></Link>
            <Link to="/tool-rentals/checkout"><Button icon={Plus}>New Checkout</Button></Link>
          </div>
        }
      />
      <DataTable
        loading={q.isLoading}
        data={items}
        columns={[
          { key: 'rentalCode', label: 'Rental', render: (r) => <span className="font-semibold">{r.rentalCode}</span> },
          { key: 'tool', label: 'Tool', render: (r) => `${r.equipment?.equipmentCode} — ${r.equipment?.name}` },
          { key: 'farmer', label: 'Farmer', render: (r) => <div><div className="font-medium">{r.farmerNameSnapshot}</div><div className="text-[12px] text-muted">{r.farmerVillageSnapshot || r.farmerId}</div></div> },
          { key: 'dates', label: 'Checkout → Due', render: (r) => `${formatDateIST(r.checkedOutAt)} → ${formatDateIST(r.expectedReturnAt)}` },
          { key: 'charges', label: 'Rental / Deposit', render: (r) => `${formatINR(r.plannedRentalCharge)} / ${formatINR(r.securityDepositAmount)}` },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'action',
            label: '',
            align: 'right',
            render: (r) =>
              r.status !== 'RETURNED' ? (
                <Link to={`/tool-rentals/${r.id}/return`}>
                  <Button variant="secondary" size="sm">Return & Settle</Button>
                </Link>
              ) : (
                <span className="text-[12px] text-muted">Refund {formatINR(r.depositRefund)}</span>
              ),
          },
        ]}
      />
      {meta && <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} limit={meta.limit} onPageChange={setPage} />}
    </div>
  );
}

export function ToolCheckoutPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const toolsQ = useQuery({ queryKey: ['tools'], queryFn: () => unwrap(api.get('/tools')) });
  const farmersQ = useQuery({ queryKey: ['adapter-farmers'], queryFn: () => unwrap(api.get('/adapters/farmers')) });

  const defaultDue = todayIstIso(2);
  const [form, setForm] = useState({
    equipmentId: '',
    farmerId: '',
    expectedReturnAt: defaultDue,
    dailyRate: '300',
    securityDeposit: '1000',
    conditionGrade: 'GOOD',
    conditionNotes: 'Tank intact, working normally',
    preExistingDamage: '',
    depositConfirmed: true,
    depositPaymentRef: '',
    farmerAcknowledged: true,
    checklist: { tankCondition: 'OK', batteryCondition: 'OK', sprayNozzle: 'OK', pipeCondition: 'OK', leakage: 'NONE', motorOperation: 'OK' },
  });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/tool-rentals/checkout', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tools'] });
      qc.invalidateQueries({ queryKey: ['tool-rentals'] });
      qc.invalidateQueries({ queryKey: ['tool-deposits'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Tool checked out & deposit liability recorded');
      navigate('/tool-rentals');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const availableTools = (toolsQ.data || []).filter((t) => t.availability === 'AVAILABLE');
  const farmers = farmersQ.data?.items || [];

  return (
    <div className="max-w-2xl">
      <Link to="/tool-rentals" className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Tool Rentals
      </Link>
      <PageHeader title="Tool Checkout" subtitle="Security deposit is recorded as a refundable liability, never rental revenue." />
      <div className="rounded-card border border-border bg-card p-card">
        {farmersQ.isError && (
          <div className="mb-4">
            <ErrorState
              title="Could not load farmers list"
              message={extractErrorMessage(farmersQ.error)}
              onRetry={() => farmersQ.refetch()}
            />
          </div>
        )}
        <div className="mb-4 rounded-btn border border-info/25 bg-[#dbeafe]/50 px-3 py-2 text-[12px] text-info">
          Farmer dropdown reads live from Udit's <code>public.farmers</code> table ({farmers.length} active farmer(s)).
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate({
              ...form,
              dailyRate: Number(form.dailyRate),
              securityDeposit: Number(form.securityDeposit),
            });
          }}
          className="space-y-4"
        >
          <Select
            label="Available Tool"
            required
            placeholder="Select tool..."
            value={form.equipmentId}
            onChange={(e) => {
              const selectedTool = availableTools.find((t) => t.id === e.target.value);
              setForm({
                ...form,
                equipmentId: e.target.value,
                dailyRate: selectedTool ? String(selectedTool.dailyRate ?? 300) : form.dailyRate,
                securityDeposit: selectedTool ? String(selectedTool.securityDeposit ?? 1000) : form.securityDeposit,
              });
            }}
            options={availableTools.map((t) => ({ value: t.id, label: `${t.equipmentCode} — ${t.name}` }))}
          />
          <Select label="Farmer" required placeholder="Select farmer..." value={form.farmerId} onChange={(e) => setForm({ ...form, farmerId: e.target.value })} options={farmers.map((f) => ({ value: f.id, label: `${f.name}${f.village ? ` (${f.village})` : ''} — ${f.phone}` }))} />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Expected Return Date" type="date" required value={form.expectedReturnAt} onChange={(e) => setForm({ ...form, expectedReturnAt: e.target.value })} />
            <Input label="Daily Rate (₹)" type="number" required value={form.dailyRate} onChange={(e) => setForm({ ...form, dailyRate: e.target.value })} />
            <Input label="Security Deposit (₹)" type="number" required value={form.securityDeposit} onChange={(e) => setForm({ ...form, securityDeposit: e.target.value })} />
          </div>
          <Select label="Checkout Condition" value={form.conditionGrade} onChange={(e) => setForm({ ...form, conditionGrade: e.target.value })} options={[{ value: 'GOOD', label: 'Good' }, { value: 'MINOR_WEAR', label: 'Minor Wear' }]} />
          <Input label="Pre-existing Damage (if any — will NOT be charged to farmer)" value={form.preExistingDamage} onChange={(e) => setForm({ ...form, preExistingDamage: e.target.value })} placeholder="Leave blank if undamaged" />
          <div className="rounded-btn border border-border bg-app-bg p-3">
            <div className="mb-2 text-[12px] font-semibold text-ink">Pre-Checkout Inspection Checklist</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {Object.entries(form.checklist).map(([key, val]) => (
                <Select
                  key={key}
                  label={key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())}
                  value={val}
                  onChange={(e) => setForm({ ...form, checklist: { ...form.checklist, [key]: e.target.value } })}
                  options={[{ value: 'OK', label: 'OK' }, { value: 'NONE', label: 'None / Clean' }, { value: 'MINOR_WEAR', label: 'Minor Wear' }, { value: 'ISSUE', label: 'Issue Noted' }]}
                />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Deposit Receipt / Payment Ref (Daksh Finance)" value={form.depositPaymentRef} onChange={(e) => setForm({ ...form, depositPaymentRef: e.target.value })} placeholder="e.g. DEP-RCPT-1001" />
            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="flex items-center gap-2 text-[12px] font-medium text-ink">
                <input type="checkbox" checked={form.depositConfirmed} onChange={(e) => setForm({ ...form, depositConfirmed: e.target.checked })} className="h-4 w-4 accent-primary" />
                Deposit collection verified (required)
              </label>
              <label className="flex items-center gap-2 text-[12px] font-medium text-ink">
                <input type="checkbox" checked={form.farmerAcknowledged} onChange={(e) => setForm({ ...form, farmerAcknowledged: e.target.checked })} className="h-4 w-4 accent-primary" />
                Farmer acknowledged terms & condition
              </label>
            </div>
          </div>
          <Textarea label="Inspection Notes" value={form.conditionNotes} onChange={(e) => setForm({ ...form, conditionNotes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Link to="/tool-rentals"><Button variant="outline">Cancel</Button></Link>
            <Button type="submit" loading={mut.isPending}>Confirm Checkout</Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ToolReturnPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['tool-rental', id], queryFn: () => unwrap(api.get(`/tool-rentals/${id}`)) });

  const [form, setForm] = useState({
    actualReturnAt: todayIstIso(),
    conditionGrade: 'GOOD',
    damageFound: false,
    approvedDamageCharge: '0',
    damageApproved: true,
    previouslyPaidAmount: '0',
    conditionNotes: '',
  });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post(`/tool-rentals/${id}/return`, p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tool-rentals'] });
      qc.invalidateQueries({ queryKey: ['tools'] });
      qc.invalidateQueries({ queryKey: ['tool-deposits'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Tool returned & deposit settlement calculated');
      navigate('/tool-rentals');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={5} />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const r = q.data;

  const dueMs = istDayStartMs(r.expectedReturnAt);
  const retMs = istDayStartMs(form.actualReturnAt);
  const lateDays =
    Number.isFinite(dueMs) && Number.isFinite(retMs)
      ? Math.max(0, Math.floor((retMs - dueMs) / (24 * 60 * 60 * 1000)))
      : 0;
  const lateCharge = lateDays * Number(r.lateDailyRateSnapshot);
  const damage = Number(form.approvedDamageCharge || 0);
  const previouslyPaid = Number(form.previouslyPaidAmount || 0);
  const deposit = Number(r.securityDepositAmount);
  const deduction = Math.min(deposit, damage);
  const refund = deposit - deduction;
  const excessDamage = Math.max(0, damage - deposit);
  const remainingRental = Math.max(0, Number(r.plannedRentalCharge) + lateCharge - previouslyPaid);
  const checkoutInsp = r.inspections?.find((i) => i.stage === 'CHECKOUT');

  return (
    <div className="max-w-3xl">
      <Link to="/tool-rentals" className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Tool Rentals
      </Link>
      <PageHeader title={`Return & Settlement — ${r.rentalCode}`} subtitle={`${r.equipment?.name} (${r.equipment?.equipmentCode}) · ${r.farmerNameSnapshot}`} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <div className="rounded-card border border-border bg-card p-card lg:col-span-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              mut.mutate({
                ...form,
                approvedDamageCharge: Number(form.approvedDamageCharge || 0),
                damageFound: form.damageFound || ['DAMAGED', 'NEEDS_REPAIR', 'UNUSABLE'].includes(form.conditionGrade),
              });
            }}
            className="space-y-4"
          >
            <Input label="Actual Return Date" type="date" required value={form.actualReturnAt} onChange={(e) => setForm({ ...form, actualReturnAt: e.target.value })} />
            <Select
              label="Return Condition Grade"
              value={form.conditionGrade}
              onChange={(e) => setForm({ ...form, conditionGrade: e.target.value, damageFound: ['DAMAGED', 'NEEDS_REPAIR', 'UNUSABLE'].includes(e.target.value) })}
              options={[
                { value: 'GOOD', label: 'Good' },
                { value: 'MINOR_WEAR', label: 'Minor Wear' },
                { value: 'DAMAGED', label: 'Damaged (blocks reuse)' },
                { value: 'NEEDS_REPAIR', label: 'Needs Repair (blocks reuse)' },
                { value: 'UNUSABLE', label: 'Unusable' },
              ]}
            />
            <Input label="Approved Damage Charge (₹)" type="number" min="0" value={form.approvedDamageCharge} onChange={(e) => setForm({ ...form, approvedDamageCharge: e.target.value })} />
            <Input label="Previously Paid Rental Amount (₹)" type="number" min="0" value={form.previouslyPaidAmount} onChange={(e) => setForm({ ...form, previouslyPaidAmount: e.target.value })} />
            {damage > 0 && (
              <label className="flex items-center gap-2 text-[12px] font-medium text-ink">
                <input type="checkbox" checked={form.damageApproved} onChange={(e) => setForm({ ...form, damageApproved: e.target.checked })} className="h-4 w-4 accent-primary" />
                Damage charge authorized for deposit deduction
              </label>
            )}
            <Textarea label="Inspection Notes" value={form.conditionNotes} onChange={(e) => setForm({ ...form, conditionNotes: e.target.value })} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => navigate('/tool-rentals')}>Cancel</Button>
              <Button type="submit" loading={mut.isPending}>Complete Return & Settle</Button>
            </div>
          </form>
        </div>

        <div className="h-fit space-y-2.5 rounded-card border border-border bg-card p-card lg:col-span-2">
          <div className="text-[14px] font-semibold text-ink">Settlement Preview</div>
          <p className="text-[11px] text-muted">Final amounts are strictly computed on the backend.</p>
          <div className="flex justify-between border-t border-border pt-2 text-[13px]"><span>Planned Rental ({r.plannedDays}d)</span><span>{formatINR(r.plannedRentalCharge)}</span></div>
          <div className="flex justify-between text-[13px]"><span>Late Rental ({lateDays}d)</span><span>{formatINR(lateCharge)}</span></div>
          <div className="flex justify-between text-[13px]"><span>Approved Damage</span><span>{formatINR(damage)}</span></div>
          <div className="flex justify-between border-t border-border pt-2 text-[13px]"><span>Deposit Held</span><span>{formatINR(deposit)}</span></div>
          <div className="flex justify-between text-[13px] text-danger"><span>Damage Deduction</span><span>-{formatINR(deduction)}</span></div>
          <div className="flex justify-between text-[14px] font-semibold text-success"><span>Deposit Refund</span><span>{formatINR(refund)}</span></div>
          {refund > 0 && <div className="text-[11px] text-warning">Refund Status: Pending Daksh Finance confirmation</div>}
          <div className="flex justify-between border-t border-border pt-2 text-[13px] font-medium"><span>Remaining Rental Payable</span><span>{formatINR(remainingRental)}</span></div>
          {excessDamage > 0 && <div className="flex justify-between text-[12px] font-medium text-danger"><span>Excess Damage Due</span><span>{formatINR(excessDamage)}</span></div>}
          {checkoutInsp?.preExistingDamage && (
            <div className="mt-2 rounded-btn border border-warning/30 bg-[#fef3c7]/50 p-2 text-[11px] text-ink">
              <strong>Pre-existing checkout damage:</strong> {checkoutInsp.preExistingDamage} (do NOT charge farmer again).
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function OverdueToolsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['overdue-tools'], queryFn: () => unwrap(api.get('/tool-rentals/overdue')) });

  const remindMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/tool-rentals/${id}/remind`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['overdue-tools'] });
      toast.success('Hindi return reminder logged (simulated adapter)');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader title="Overdue Tools" subtitle="Track late returns, send simulated Hindi reminders, and settle returns." />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        emptyTitle="No overdue portable tools"
        columns={[
          { key: 'tool', label: 'Tool', render: (r) => <span className="font-semibold">{r.equipment?.equipmentCode}</span> },
          { key: 'farmer', label: 'Farmer', render: (r) => <div><div className="font-medium">{r.farmerNameSnapshot}</div><div className="text-[12px] text-muted">{r.farmerPhoneSnapshot}</div></div> },
          { key: 'expectedReturnAt', label: 'Due Date', render: (r) => formatDateIST(r.expectedReturnAt) },
          { key: 'overdueDays', label: 'Overdue', render: (r) => <span className="font-semibold text-danger">{r.overdueDays} day(s)</span> },
          { key: 'estLate', label: 'Est. Late Charge', render: (r) => formatINR(r.estimatedLateCharges) },
          { key: 'deposit', label: 'Deposit Held', render: (r) => formatINR(r.securityDepositAmount) },
          { key: 'lastReminderAt', label: 'Last Reminder', render: (r) => formatDateTimeIST(r.lastReminderAt) },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" icon={Bell} onClick={() => remindMut.mutate(r.id)} loading={remindMut.isPending && remindMut.variables === r.id}>Remind</Button>
                <Link to={`/tool-rentals/${r.id}/return`}><Button size="sm">Return</Button></Link>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

export function ToolDepositsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [refundRef, setRefundRef] = useState('');
  const [refundNotes, setRefundNotes] = useState('');

  const q = useQuery({ queryKey: ['deposits'], queryFn: () => unwrap(api.get('/deposits')) });
  const confirmMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.post(`/deposits/${id}/confirm-refund`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['deposits'] });
      qc.invalidateQueries({ queryKey: ['tool-rentals'] });
      toast.success('Refund payout confirmed & recorded');
      setConfirmTarget(null);
      setRefundRef('');
      setRefundNotes('');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });
  if (q.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const { items, summary } = q.data;

  return (
    <div>
      <PageHeader title="Security Deposits (Liability Ledger)" subtitle="Track whether refundable deposits are held, pending payout, or confirmed refunded to the farmer." />
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Total Collected" value={formatINR(summary.totalCollected)} />
        <StatCard title="Currently Held" value={formatINR(summary.totalHeld)} tone="warning" />
        <StatCard title="Damage Deducted" value={formatINR(summary.totalDeducted)} tone="danger" />
        <StatCard title="Total Refunded" value={formatINR(summary.totalRefunded)} tone="success" />
      </div>
      <DataTable
        data={items}
        columns={[
          { key: 'depositCode', label: 'Deposit Code', render: (r) => <span className="font-semibold">{r.depositCode}</span> },
          { key: 'rental', label: 'Rental', render: (r) => r.toolRental?.rentalCode },
          { key: 'tool', label: 'Tool', render: (r) => r.toolRental?.equipment?.equipmentCode },
          { key: 'farmer', label: 'Farmer', render: (r) => r.toolRental?.farmerNameSnapshot || r.farmerId },
          { key: 'collected', label: 'Collected', render: (r) => formatINR(r.amountCollected) },
          { key: 'deducted', label: 'Deducted', render: (r) => formatINR(r.amountDeducted) },
          { key: 'refunded', label: 'Refund Due', render: (r) => formatINR(r.amountRefunded) },
          { key: 'balanceHeld', label: 'Held', render: (r) => formatINR(r.balanceHeld) },
          { key: 'status', label: 'Deposit Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'refundStatus',
            label: 'Refund Paid?',
            render: (r) => {
              const rs = r.toolRental?.refundStatus || 'NOT_REQUIRED';
              if (rs === 'CONFIRMED') {
                return (
                  <div>
                    <StatusBadge status="ACTIVE" label="Paid & Confirmed" />
                    <div className="text-[11px] text-muted">{formatDateTimeIST(r.toolRental?.refundConfirmedAt)}</div>
                  </div>
                );
              }
              if (rs === 'PENDING_FINANCE') {
                return <StatusBadge status="PENDING" label="Pending Payout" />;
              }
              return <span className="text-[12px] text-muted">{r.status === 'HELD' ? 'Tool Out' : 'N/A'}</span>;
            },
          },
          {
            key: 'action',
            label: '',
            align: 'right',
            render: (r) =>
              r.toolRental?.refundStatus === 'PENDING_FINANCE' ? (
                <Button size="sm" onClick={() => setConfirmTarget(r)}>
                  Confirm Refund Paid
                </Button>
              ) : null,
          },
        ]}
      />
      <Modal open={Boolean(confirmTarget)} onClose={() => setConfirmTarget(null)} title={`Confirm Refund — ${confirmTarget?.depositCode || ''}`} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            confirmMut.mutate({ id: confirmTarget.id, payload: { refundReference: refundRef || null, notes: refundNotes || null } });
          }}
          className="space-y-4"
        >
          <p className="text-[13px] text-muted">
            Confirm that <strong className="text-ink">{formatINR(confirmTarget?.amountRefunded)}</strong> has been refunded to{' '}
            <strong className="text-ink">{confirmTarget?.toolRental?.farmerNameSnapshot}</strong>.
          </p>
          <Input label="UPI / Cash / Bank Reference" value={refundRef} onChange={(e) => setRefundRef(e.target.value)} placeholder="e.g. UPI-REF-12345 or CASH" />
          <Textarea label="Notes" value={refundNotes} onChange={(e) => setRefundNotes(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmTarget(null)}>Cancel</Button>
            <Button type="submit" loading={confirmMut.isPending}>Mark Refund Paid</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
