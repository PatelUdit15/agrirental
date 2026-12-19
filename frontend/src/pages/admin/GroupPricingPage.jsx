import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Pencil, Users } from 'lucide-react';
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
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, humanizeEnum, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const EMPTY_FORM = {
  groupId: '',
  serviceId: '',
  agreedRate: '',
  billingUnit: 'PER_ACRE',
  effectiveFrom: todayIstIso(),
  effectiveTo: '',
  notes: '',
  isActive: true,
};

export default function GroupPricingPage() {
  const { user } = useAuth();
  const canWrite = hasPermission(user, ['admin:settings:write']);
  const toast = useToast();
  const qc = useQueryClient();

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);

  const query = useQuery({
    queryKey: ['pricing-groups'],
    queryFn: () => unwrap(api.get('/admin/pricing/groups')),
  });

  const saveMut = useMutation({
    mutationFn: ({ id, payload }) =>
      id
        ? unwrap(api.patch(`/admin/pricing/groups/${id}`, payload))
        : unwrap(api.post('/admin/pricing/groups', payload)),
    onSuccess: () => {
      toast.success(editing ? 'Group negotiated rate updated' : 'Group negotiated rate added');
      setModalOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      qc.invalidateQueries({ queryKey: ['pricing-groups'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const items = query.data?.items || [];
  const groups = query.data?.groups || [];
  const services = query.data?.services || [];

  const handleSave = () => {
    if (!editing && (!form.groupId || !form.serviceId)) {
      toast.error('Select a farmer group and rental service');
      return;
    }
    if (!Number(form.agreedRate) || Number(form.agreedRate) <= 0) {
      toast.error('Agreed rate must be greater than 0');
      return;
    }
    const fromIso = safeIsoFromDateInput(form.effectiveFrom);
    if (!fromIso) {
      toast.error('Provide a valid effective start date');
      return;
    }
    const toIso = form.effectiveTo ? safeIsoFromDateInput(form.effectiveTo) : null;
    if (form.effectiveTo && !toIso) {
      toast.error('Invalid effective end date');
      return;
    }
    const payload = editing
      ? { agreedRate: Number(form.agreedRate), billingUnit: form.billingUnit, effectiveFrom: fromIso, effectiveTo: toIso, notes: form.notes.trim() || null, isActive: form.isActive }
      : { groupId: form.groupId, serviceId: form.serviceId, agreedRate: Number(form.agreedRate), billingUnit: form.billingUnit, effectiveFrom: fromIso, effectiveTo: toIso, notes: form.notes.trim() || null, isActive: form.isActive };
    saveMut.mutate({ id: editing?.id || null, payload });
  };

  return (
    <div>
      <PageHeader
        title="Farmer Group Negotiated Pricing"
        subtitle="Manage negotiated group rates with effective dates — reuses live farmer_groups and group_rates tables"
        actions={
          canWrite && (
            <Button
              icon={Plus}
              onClick={() => {
                setEditing(null);
                setForm({
                  ...EMPTY_FORM,
                  groupId: groups[0]?.id || '',
                  serviceId: services[0]?.id || '',
                  billingUnit: services[0]?.billingUnit || 'PER_ACRE',
                });
                setModalOpen(true);
              }}
            >
              Add Group Rate
            </Button>
          )
        }
      />

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={items}
          emptyIcon={Users}
          emptyTitle="No negotiated group rates configured"
          columns={[
            { key: 'groupName', label: 'Farmer Group' },
            { key: 'villageName', label: 'Village', render: (r) => r.villageName || '—' },
            { key: 'serviceName', label: 'Service' },
            { key: 'standardRate', label: 'Standard Rate', align: 'right', render: (r) => (r.standardRate !== null ? formatINR(r.standardRate) : '—') },
            { key: 'agreedRate', label: 'Negotiated Rate', align: 'right', render: (r) => <strong>{formatINR(r.agreedRate)}</strong> },
            { key: 'billingUnit', label: 'Unit', render: (r) => humanizeEnum(r.billingUnit) },
            { key: 'effectiveFrom', label: 'From', render: (r) => formatDateIST(r.effectiveFrom) },
            { key: 'effectiveTo', label: 'To', render: (r) => formatDateIST(r.effectiveTo) },
            { key: 'isActive', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'ACTIVE' : 'INACTIVE'} /> },
            ...(canWrite
              ? [
                  {
                    key: 'actions',
                    label: '',
                    align: 'right',
                    render: (r) => (
                      <Button
                        variant="outline"
                        size="sm"
                        icon={Pencil}
                        onClick={() => {
                          setEditing(r);
                          setForm({
                            groupId: r.groupId,
                            serviceId: r.serviceId,
                            agreedRate: String(r.agreedRate),
                            billingUnit: r.billingUnit,
                            effectiveFrom: r.effectiveFrom ? new Date(r.effectiveFrom).toISOString().slice(0, 10) : todayIstIso(),
                            effectiveTo: r.effectiveTo ? new Date(r.effectiveTo).toISOString().slice(0, 10) : '',
                            notes: r.notes || '',
                            isActive: Boolean(r.isActive),
                          });
                          setModalOpen(true);
                        }}
                      >
                        Edit
                      </Button>
                    ),
                  },
                ]
              : []),
          ]}
        />
      )}

      <Modal
        open={modalOpen}
        onClose={() => { setModalOpen(false); setEditing(null); setForm(EMPTY_FORM); }}
        title={editing ? `Edit Group Rate — ${editing.groupName}` : 'Add Negotiated Group Rate'}
        footer={
          <>
            <Button variant="outline" onClick={() => { setModalOpen(false); setEditing(null); setForm(EMPTY_FORM); }}>Cancel</Button>
            <Button loading={saveMut.isPending} onClick={handleSave}>{editing ? 'Save Changes' : 'Create Rate'}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Farmer Group"
              required
              disabled={Boolean(editing)}
              value={form.groupId}
              onChange={(e) => setForm({ ...form, groupId: e.target.value })}
              options={groups.map((g) => ({ value: g.id, label: `${g.name}${g.villageName ? ` (${g.villageName})` : ''}` }))}
            />
            <Select
              label="Rental Service"
              required
              disabled={Boolean(editing)}
              value={form.serviceId}
              onChange={(e) => {
                const svc = services.find((s) => s.id === e.target.value);
                setForm({ ...form, serviceId: e.target.value, billingUnit: svc?.billingUnit || form.billingUnit });
              }}
              options={services.map((s) => ({ value: s.id, label: `${s.name}${s.standardRate ? ` (Std ₹${s.standardRate})` : ''}` }))}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Negotiated Rate (₹)" type="number" step="0.01" required value={form.agreedRate} onChange={(e) => setForm({ ...form, agreedRate: e.target.value })} />
            <Select
              label="Billing Unit"
              value={form.billingUnit}
              onChange={(e) => setForm({ ...form, billingUnit: e.target.value })}
              options={['PER_HOUR', 'PER_ACRE', 'PER_DAY'].map((u) => ({ value: u, label: humanizeEnum(u) }))}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Effective From" type="date" required value={form.effectiveFrom} onChange={(e) => setForm({ ...form, effectiveFrom: e.target.value })} />
            <Input label="Effective To (Optional)" type="date" value={form.effectiveTo} onChange={(e) => setForm({ ...form, effectiveTo: e.target.value })} />
          </div>
          <Textarea label="Negotiation Notes" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" className="accent-[#287A50]" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
            Active negotiated rate
          </label>
        </div>
      </Modal>
    </div>
  );
}
