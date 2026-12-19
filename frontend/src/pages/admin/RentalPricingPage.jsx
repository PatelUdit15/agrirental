import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, IndianRupee, History, ShieldCheck } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  Button,
  DataTable,
  StatusBadge,
  Modal,
  Input,
  Select,
  Textarea,
  StatCard,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST, formatINR, humanizeEnum, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const EMPTY_CREATE = {
  name: '',
  billingUnit: 'PER_ACRE',
  standardRate: '',
  defaultDepositAmount: '',
  includesOperator: true,
  includesFuel: false,
  defaultSetupMinutes: '15',
  productivityPerHour: '',
  effectiveFrom: todayIstIso(),
  description: '',
  changeReason: '',
};

export default function RentalPricingPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['admin:settings:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_CREATE);

  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    standardRate: '',
    defaultDepositAmount: '',
    includesOperator: true,
    includesFuel: false,
    defaultSetupMinutes: '15',
    effectiveFrom: todayIstIso(),
    changeReason: '',
  });

  const query = useQuery({
    queryKey: ['pricing-services'],
    queryFn: () => unwrap(api.get('/admin/pricing/services')),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/admin/pricing/services', payload)),
    onSuccess: () => {
      toast.success('New rental service & pricing added');
      setCreateOpen(false);
      setCreateForm(EMPTY_CREATE);
      qc.invalidateQueries({ queryKey: ['pricing-services'] });
      qc.invalidateQueries({ queryKey: ['pricing-groups'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.put(`/admin/pricing/services/${id}`, payload)),
    onSuccess: () => {
      toast.success('Rental rate updated and recorded in pricing history');
      setEditing(null);
      qc.invalidateQueries({ queryKey: ['pricing-services'] });
      qc.invalidateQueries({ queryKey: ['pricing-groups'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openEdit = (svc) => {
    setEditing(svc);
    setForm({
      standardRate: svc.standardRate !== null ? String(svc.standardRate) : '',
      defaultDepositAmount: svc.defaultDepositAmount !== null ? String(svc.defaultDepositAmount) : '',
      includesOperator: Boolean(svc.includesOperator),
      includesFuel: Boolean(svc.includesFuel),
      defaultSetupMinutes: String(svc.defaultSetupMinutes ?? 15),
      effectiveFrom: todayIstIso(),
      changeReason: '',
    });
  };

  const handleCreate = () => {
    if (!createForm.name.trim()) {
      toast.error('Service name is required');
      return;
    }
    if (!Number(createForm.standardRate) || Number(createForm.standardRate) <= 0) {
      toast.error('Standard rate must be greater than 0');
      return;
    }
    const effIso = safeIsoFromDateInput(createForm.effectiveFrom);
    if (!effIso) {
      toast.error('Please choose a valid effective date');
      return;
    }
    createMut.mutate({
      name: createForm.name.trim(),
      billingUnit: createForm.billingUnit,
      standardRate: Number(createForm.standardRate),
      defaultDepositAmount: createForm.defaultDepositAmount === '' ? null : Number(createForm.defaultDepositAmount),
      includesOperator: createForm.includesOperator,
      includesFuel: createForm.includesFuel,
      defaultSetupMinutes: Number(createForm.defaultSetupMinutes || 15),
      productivityPerHour: createForm.productivityPerHour === '' ? null : Number(createForm.productivityPerHour),
      effectiveFrom: effIso,
      description: createForm.description.trim() || null,
      changeReason: createForm.changeReason.trim() || 'Initial rental pricing added',
    });
  };

  const handleSave = () => {
    if (!Number(form.standardRate) || Number(form.standardRate) <= 0) {
      toast.error('Standard rate must be greater than 0');
      return;
    }
    if (form.changeReason.trim().length < 3) {
      toast.error('Please enter a reason for this price change (audit trail)');
      return;
    }
    const effIso = safeIsoFromDateInput(form.effectiveFrom);
    if (!effIso) {
      toast.error('Please choose a valid effective date');
      return;
    }
    updateMut.mutate({
      id: editing.id,
      payload: {
        standardRate: Number(form.standardRate),
        defaultDepositAmount: form.defaultDepositAmount === '' ? null : Number(form.defaultDepositAmount),
        includesOperator: form.includesOperator,
        includesFuel: form.includesFuel,
        defaultSetupMinutes: Number(form.defaultSetupMinutes || 0),
        effectiveFrom: effIso,
        changeReason: form.changeReason.trim(),
      },
    });
  };

  const items = query.data?.items || [];
  const history = query.data?.history || [];
  const tax = query.data?.policies?.taxConfig || {};
  const payroll = query.data?.policies?.payrollConfig || {};

  return (
    <div>
      <PageHeader
        title="Rental Pricing & Rate History"
        subtitle="Add or update rental service pricing — confirmed bookings retain their historical agreed rate untouched"
        actions={
          canWrite && (
            <Button
              icon={Plus}
              onClick={() => {
                setCreateForm({ ...EMPTY_CREATE, effectiveFrom: todayIstIso() });
                setCreateOpen(true);
              }}
            >
              Add Rental Pricing
            </Button>
          )
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          title="Agri Machine Hire GST"
          value={`${tax.agriculturalHireGstRate ?? 0}%`}
          subtitle={tax.defaultExemptEligibleAgriHire ? 'Configurable exemption enabled' : 'Standard taxable'}
          icon={ShieldCheck}
          tone="success"
        />
        <StatCard
          title="Small Tools / Ancillary GST"
          value={`${tax.smallToolsGstRate ?? 0}% / ${tax.additionalChargesGstRate ?? 0}%`}
          subtitle="Never exempts unrelated items indiscriminately"
          icon={IndianRupee}
          tone="info"
        />
        <StatCard
          title="Default Operator Wage"
          value={payroll.defaultHourlyWage ? `${formatINR(payroll.defaultHourlyWage)}/hr` : 'Configurable'}
          subtitle={`Overtime ×${payroll.overtimeMultiplier ?? 1.5}`}
          icon={IndianRupee}
        />
      </div>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <div className="space-y-6">
          <section>
            <h2 className="mb-2 text-[16px] font-semibold text-ink">Standard Rental Services</h2>
            <DataTable
              loading={query.isLoading}
              data={items}
              emptyTitle="No rental services found"
              columns={[
                { key: 'name', label: 'Service Name' },
                { key: 'billingUnit', label: 'Billing Unit', render: (r) => humanizeEnum(r.billingUnit) },
                {
                  key: 'standardRate',
                  label: 'Standard Rate',
                  align: 'right',
                  render: (r) => (r.standardRate !== null ? formatINR(r.standardRate) : <StatusBadge status="PENDING" label="Not Configured" tone="warning" />),
                },
                {
                  key: 'defaultDepositAmount',
                  label: 'Security Deposit',
                  align: 'right',
                  render: (r) => (r.defaultDepositAmount ? formatINR(r.defaultDepositAmount) : '—'),
                },
                {
                  key: 'includes',
                  label: 'Inclusions',
                  render: (r) => [r.includesOperator ? 'Operator' : null, r.includesFuel ? 'Diesel' : null].filter(Boolean).join(' + ') || 'Machine / Tool only',
                },
                { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
                ...(canWrite
                  ? [
                      {
                        key: 'actions',
                        label: '',
                        align: 'right',
                        render: (r) => (
                          <Button variant="outline" size="sm" icon={Pencil} onClick={() => openEdit(r)}>
                            Update Rate
                          </Button>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          </section>

          <section>
            <div className="mb-2 flex items-center gap-2">
              <History className="h-4 w-4 text-primary" />
              <h2 className="text-[16px] font-semibold text-ink">Effective-Dated Rate Change History</h2>
            </div>
            <DataTable
              loading={query.isLoading}
              data={history}
              emptyTitle="No rate change history recorded yet"
              columns={[
                { key: 'effectiveFrom', label: 'Effective From (IST)', render: (r) => formatDateTimeIST(r.effectiveFrom) },
                { key: 'serviceName', label: 'Service' },
                { key: 'previousRate', label: 'Previous Rate', align: 'right', render: (r) => (r.previousRate !== null ? formatINR(r.previousRate) : 'Baseline') },
                { key: 'newRate', label: 'New Rate', align: 'right', render: (r) => formatINR(r.newRate) },
                { key: 'billingUnit', label: 'Unit', render: (r) => humanizeEnum(r.billingUnit) },
                { key: 'changeReason', label: 'Reason', render: (r) => r.changeReason || '—' },
                { key: 'changedByEmail', label: 'Changed By', render: (r) => r.changedByEmail || 'System' },
              ]}
            />
          </section>
        </div>
      )}

      {/* Add Rental Pricing Modal */}
      <Modal
        open={createOpen}
        onClose={() => { setCreateOpen(false); setCreateForm(EMPTY_CREATE); }}
        title="Add Rental Service & Pricing"
        description="Creates a configurable rental service with its initial effective-dated rate snapshot."
        footer={
          <>
            <Button variant="outline" onClick={() => { setCreateOpen(false); setCreateForm(EMPTY_CREATE); }}>Cancel</Button>
            <Button loading={createMut.isPending} onClick={handleCreate}>Save Rental Pricing</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Service Name" required placeholder="Laser Land Leveler" value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} />
            <Select
              label="Billing Unit"
              required
              value={createForm.billingUnit}
              onChange={(e) => setCreateForm({ ...createForm, billingUnit: e.target.value })}
              options={['PER_HOUR', 'PER_ACRE', 'PER_DAY'].map((u) => ({ value: u, label: humanizeEnum(u) }))}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label={`Standard Rate (₹ / ${humanizeEnum(createForm.billingUnit)})`} type="number" step="0.01" required value={createForm.standardRate} onChange={(e) => setCreateForm({ ...createForm, standardRate: e.target.value })} />
            <Input label="Security Deposit (₹, Optional)" type="number" step="0.01" value={createForm.defaultDepositAmount} onChange={(e) => setCreateForm({ ...createForm, defaultDepositAmount: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Effective From" type="date" required value={createForm.effectiveFrom} onChange={(e) => setCreateForm({ ...createForm, effectiveFrom: e.target.value })} />
            <Input label="Setup Buffer (min)" type="number" value={createForm.defaultSetupMinutes} onChange={(e) => setCreateForm({ ...createForm, defaultSetupMinutes: e.target.value })} />
            <Input label="Productivity (acres/hr)" type="number" step="0.1" value={createForm.productivityPerHour} onChange={(e) => setCreateForm({ ...createForm, productivityPerHour: e.target.value })} />
          </div>
          <div className="flex flex-wrap gap-5 text-[13px] text-ink">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#287A50]" checked={createForm.includesOperator} onChange={(e) => setCreateForm({ ...createForm, includesOperator: e.target.checked })} />
              Includes Operator
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#287A50]" checked={createForm.includesFuel} onChange={(e) => setCreateForm({ ...createForm, includesFuel: e.target.checked })} />
              Includes Diesel
            </label>
          </div>
          <Textarea label="Description (Optional)" rows={2} value={createForm.description} onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })} />
          <Input label="Notes / Initial Rate Reason" placeholder="Standard season rate" value={createForm.changeReason} onChange={(e) => setCreateForm({ ...createForm, changeReason: e.target.value })} />
        </div>
      </Modal>

      {/* Edit Rate Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={`Update Rate — ${editing?.name || ''}`}
        description="Creates a new pricing history record. Confirmed bookings keep their original agreed rate."
        footer={
          <>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
            <Button loading={updateMut.isPending} onClick={handleSave}>Save Rate Update</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label={`Standard Rate (₹ / ${humanizeEnum(editing?.billingUnit)})`} type="number" step="0.01" required value={form.standardRate} onChange={(e) => setForm({ ...form, standardRate: e.target.value })} />
            <Input label="Default Security Deposit (₹)" type="number" step="0.01" value={form.defaultDepositAmount} onChange={(e) => setForm({ ...form, defaultDepositAmount: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Effective From" type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
            <Input label="Default Setup Buffer (min)" type="number" value={form.defaultSetupMinutes} onChange={(e) => setForm({ ...form, defaultSetupMinutes: e.target.value })} />
          </div>
          <div className="flex flex-wrap gap-5 text-[13px] text-ink">
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#287A50]" checked={form.includesOperator} onChange={(e) => setForm({ ...form, includesOperator: e.target.checked })} />
              Includes Operator
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" className="accent-[#287A50]" checked={form.includesFuel} onChange={(e) => setForm({ ...form, includesFuel: e.target.checked })} />
              Includes Diesel
            </label>
          </div>
          <Textarea label="Reason for Rate Change" required rows={2} placeholder="Seasonal revision / diesel adjustment..." value={form.changeReason} onChange={(e) => setForm({ ...form, changeReason: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
