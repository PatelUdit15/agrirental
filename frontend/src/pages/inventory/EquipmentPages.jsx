import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Plus, Trash2, ArrowLeft, Gauge, Pencil } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateIST, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  Pagination,
  FilterBar,
  SearchInput,
  Select,
  Input,
  Textarea,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

const fmtHrs = (v) => (v == null ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })} hrs`);

const INITIAL_EQUIPMENT_FORM = {
  equipmentCode: '',
  name: '',
  category: 'HEAVY_MACHINE',
  equipmentTypeId: '',
  manufacturer: '',
  model: '',
  serialOrRegistrationNo: '',
  currentEngineHours: '0',
  maintenanceIntervalHours: '250',
  notes: '',
};

const INITIAL_METER_FORM = { newHours: '', source: 'MANUAL_READING', isCorrection: false, reason: '' };
const INITIAL_TYPE_FORM = { code: '', name: '', category: 'HEAVY_MACHINE', defaultIntervalHrs: '250', defaultDailyRate: '', defaultDeposit: '' };
const INITIAL_COMPAT_FORM = { primaryTypeId: '', attachmentTypeId: '', notes: '' };

export function EquipmentListPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [condition, setCondition] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({});
  const [condTarget, setCondTarget] = useState(null);
  const [condForm, setCondForm] = useState({ condition: 'ACTIVE', reason: '' });
  const [form, setForm] = useState({ ...INITIAL_EQUIPMENT_FORM });

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm({ ...INITIAL_EQUIPMENT_FORM });
  };

  const typesQ = useQuery({ queryKey: ['equipment-types'], queryFn: () => unwrap(api.get('/equipment-types')) });
  const listQ = useQuery({
    queryKey: ['equipment', page, search, category, condition],
    queryFn: () =>
      unwrap(
        api.get('/equipment', {
          params: { page, limit: 15, search: search || undefined, category: category || undefined, condition: condition || undefined },
        })
      ),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/equipment', payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Equipment registered successfully');
      closeCreateModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const editMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.patch(`/equipment/${id}`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment'] });
      toast.success('Equipment updated');
      setEditTarget(null);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const condMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.patch(`/equipment/${id}/condition`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Equipment condition updated');
      setCondTarget(null);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const types = typesQ.data || [];
  const items = listQ.data?.items || [];
  const meta = listQ.data?.meta;

  return (
    <div>
      <PageHeader
        title="Equipment Master"
        subtitle="Baseline fleet: 8 tractors, 5 seed drills, 2 combine harvesters, 2 straw reapers, plus configurable attachments & tools."
        actions={<Button icon={Plus} onClick={() => setCreateOpen(true)}>Register Equipment</Button>}
      />

      <FilterBar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search code, name, model..." className="w-full sm:w-64" />
        <Select
          value={category}
          onChange={(e) => { setCategory(e.target.value); setPage(1); }}
          className="w-44"
          placeholder="All Categories"
          options={[
            { value: 'HEAVY_MACHINE', label: 'Heavy Machine' },
            { value: 'ATTACHMENT', label: 'Attachment' },
            { value: 'PORTABLE_TOOL', label: 'Portable Tool' },
          ]}
        />
        <Select
          value={condition}
          onChange={(e) => { setCondition(e.target.value); setPage(1); }}
          className="w-48"
          placeholder="All Conditions"
          options={[
            { value: 'ACTIVE', label: 'Active' },
            { value: 'UNDER_MAINTENANCE', label: 'Under Maintenance' },
            { value: 'BREAKDOWN', label: 'Breakdown' },
            { value: 'RETIRED', label: 'Retired' },
          ]}
        />
      </FilterBar>

      {listQ.error ? (
        <ErrorState message={extractErrorMessage(listQ.error)} onRetry={listQ.refetch} />
      ) : (
        <>
          <DataTable
            loading={listQ.isLoading}
            data={items}
            columns={[
              {
                key: 'equipmentCode',
                label: 'Code',
                render: (r) => (
                  <Link to={`/equipment/${r.id}`} className="font-semibold text-primary hover:underline">
                    {r.equipmentCode}
                  </Link>
                ),
              },
              { key: 'name', label: 'Name' },
              { key: 'type', label: 'Type', render: (r) => r.equipmentType?.name || '—' },
              { key: 'category', label: 'Category', render: (r) => humanizeEnum(r.category) },
              { key: 'currentEngineHours', label: 'Engine Meter', render: (r) => (r.category === 'PORTABLE_TOOL' ? '—' : fmtHrs(r.currentEngineHours)) },
              { key: 'condition', label: 'Condition', render: (r) => <StatusBadge status={r.condition} /> },
              { key: 'reservationStatus', label: 'Availability', render: (r) => <StatusBadge status={r.reservationStatus} /> },
              {
                key: 'maintenance',
                label: 'Service',
                render: (r) =>
                  r.maintenanceInfo ? (
                    <StatusBadge
                      status={r.maintenanceInfo.status}
                      label={r.maintenanceInfo.overdueHours > 0 ? `${r.maintenanceInfo.overdueHours}h Overdue` : humanizeEnum(r.maintenanceInfo.status)}
                    />
                  ) : (
                    '—'
                  ),
              },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (r) => (
                  <div className="flex justify-end gap-1.5">
                    <Button
                      variant="outline"
                      size="sm"
                      icon={Pencil}
                      onClick={() => {
                        setEditTarget(r);
                        setEditForm({
                          name: r.name || '',
                          manufacturer: r.manufacturer || '',
                          model: r.model || '',
                          serialOrRegistrationNo: r.serialOrRegistrationNo || '',
                          maintenanceIntervalHours: r.maintenanceIntervalHours ?? '',
                          dailyRate: r.dailyRate ?? '',
                          securityDeposit: r.securityDeposit ?? '',
                          notes: r.notes || '',
                        });
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setCondTarget(r);
                        setCondForm({ condition: r.condition, reason: '' });
                      }}
                    >
                      Status
                    </Button>
                  </div>
                ),
              },
            ]}
          />
          {meta && <Pagination page={meta.page} totalPages={meta.totalPages} total={meta.total} limit={meta.limit} onPageChange={setPage} />}
        </>
      )}

      <Modal open={createOpen} onClose={closeCreateModal} title="Register Physical Equipment" size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMut.mutate({
              ...form,
              currentEngineHours: Number(form.currentEngineHours || 0),
              maintenanceIntervalHours: form.maintenanceIntervalHours ? Number(form.maintenanceIntervalHours) : null,
            });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Equipment Code" required value={form.equipmentCode} onChange={(e) => setForm({ ...form, equipmentCode: e.target.value })} placeholder="e.g. EQ-TR-009" />
            <Input label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Tractor 09" />
            <Select
              label="Category"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              options={[
                { value: 'HEAVY_MACHINE', label: 'Heavy Machine' },
                { value: 'ATTACHMENT', label: 'Attachment' },
                { value: 'PORTABLE_TOOL', label: 'Portable Tool' },
              ]}
            />
            <Select
              label="Equipment Type"
              required
              placeholder="Select type..."
              value={form.equipmentTypeId}
              onChange={(e) => setForm({ ...form, equipmentTypeId: e.target.value })}
              options={types.map((t) => ({ value: t.id, label: t.name }))}
            />
            <Input label="Manufacturer" value={form.manufacturer} onChange={(e) => setForm({ ...form, manufacturer: e.target.value })} />
            <Input label="Model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            <Input label="Registration / Serial No." value={form.serialOrRegistrationNo} onChange={(e) => setForm({ ...form, serialOrRegistrationNo: e.target.value })} />
            <Input label="Current Engine Hours" type="number" step="0.01" value={form.currentEngineHours} onChange={(e) => setForm({ ...form, currentEngineHours: e.target.value })} />
            <Input label="Maintenance Interval (hrs)" type="number" value={form.maintenanceIntervalHours} onChange={(e) => setForm({ ...form, maintenanceIntervalHours: e.target.value })} />
          </div>
          <Textarea label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeCreateModal} disabled={createMut.isPending}>Cancel</Button>
            <Button type="submit" loading={createMut.isPending}>Register Asset</Button>
          </div>
        </form>
      </Modal>
      <Modal open={Boolean(editTarget)} onClose={() => setEditTarget(null)} title={`Edit Equipment — ${editTarget?.equipmentCode || ''}`} size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            editMut.mutate({
              id: editTarget.id,
              payload: {
                name: editForm.name,
                manufacturer: editForm.manufacturer || null,
                model: editForm.model || null,
                serialOrRegistrationNo: editForm.serialOrRegistrationNo || null,
                maintenanceIntervalHours: editForm.maintenanceIntervalHours !== '' ? Number(editForm.maintenanceIntervalHours) : null,
                dailyRate: editForm.dailyRate !== '' ? Number(editForm.dailyRate) : null,
                securityDeposit: editForm.securityDeposit !== '' ? Number(editForm.securityDeposit) : null,
                notes: editForm.notes || null,
              },
            });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Name" required value={editForm.name || ''} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            <Input label="Manufacturer" value={editForm.manufacturer || ''} onChange={(e) => setEditForm({ ...editForm, manufacturer: e.target.value })} />
            <Input label="Model" value={editForm.model || ''} onChange={(e) => setEditForm({ ...editForm, model: e.target.value })} />
            <Input label="Registration / Serial No." value={editForm.serialOrRegistrationNo || ''} onChange={(e) => setEditForm({ ...editForm, serialOrRegistrationNo: e.target.value })} />
            <Input label="Maintenance Interval (hrs)" type="number" value={editForm.maintenanceIntervalHours ?? ''} onChange={(e) => setEditForm({ ...editForm, maintenanceIntervalHours: e.target.value })} />
            <Input label="Daily Rate (₹, for tools)" type="number" value={editForm.dailyRate ?? ''} onChange={(e) => setEditForm({ ...editForm, dailyRate: e.target.value })} />
            <Input label="Security Deposit (₹, for tools)" type="number" value={editForm.securityDeposit ?? ''} onChange={(e) => setEditForm({ ...editForm, securityDeposit: e.target.value })} />
          </div>
          <Textarea label="Notes" value={editForm.notes || ''} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button type="submit" loading={editMut.isPending}>Save Changes</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(condTarget)} onClose={() => setCondTarget(null)} title={`Change Condition — ${condTarget?.equipmentCode || ''}`} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            condMut.mutate({ id: condTarget.id, payload: condForm });
          }}
          className="space-y-4"
        >
          <Select
            label="Operational Condition"
            value={condForm.condition}
            onChange={(e) => setCondForm({ ...condForm, condition: e.target.value })}
            options={[
              { value: 'ACTIVE', label: 'Active (Available if unbooked)' },
              { value: 'UNDER_MAINTENANCE', label: 'Under Maintenance' },
              { value: 'BREAKDOWN', label: 'Breakdown' },
              { value: 'RETIRED', label: 'Retired (Preserves history)' },
            ]}
          />
          <Textarea label="Reason (required)" required value={condForm.reason} onChange={(e) => setCondForm({ ...condForm, reason: e.target.value })} placeholder="Reason for condition change..." />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCondTarget(null)}>Cancel</Button>
            <Button type="submit" loading={condMut.isPending}>Update Condition</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function EquipmentDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [meterOpen, setMeterOpen] = useState(false);
  const [meterForm, setMeterForm] = useState({ ...INITIAL_METER_FORM });

  const closeMeterModal = () => {
    setMeterOpen(false);
    setMeterForm({ ...INITIAL_METER_FORM });
  };

  const q = useQuery({ queryKey: ['equipment', id], queryFn: () => unwrap(api.get(`/equipment/${id}`)) });

  const meterMut = useMutation({
    mutationFn: (payload) => unwrap(api.post(`/equipment/${id}/meter-readings`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment', id] });
      toast.success('Engine meter reading updated');
      closeMeterModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const eq = q.data;

  return (
    <div>
      <Link to="/equipment" className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Equipment
      </Link>
      <PageHeader
        title={`${eq.name} (${eq.equipmentCode})`}
        subtitle={`${eq.equipmentType?.name || ''} · ${eq.manufacturer || ''} ${eq.model || ''}`}
        actions={
          eq.category !== 'PORTABLE_TOOL' && (
            <Button icon={Gauge} onClick={() => { setMeterForm({ ...meterForm, newHours: String(eq.currentEngineHours) }); setMeterOpen(true); }}>
              Update Engine Meter
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <div className="rounded-card border border-border bg-card p-card">
          <div className="text-[12px] text-muted">Operational Condition</div>
          <div className="mt-2"><StatusBadge status={eq.condition} /></div>
        </div>
        <div className="rounded-card border border-border bg-card p-card">
          <div className="text-[12px] text-muted">Reservation Status</div>
          <div className="mt-2"><StatusBadge status={eq.reservationStatus} /></div>
        </div>
        <div className="rounded-card border border-border bg-card p-card">
          <div className="text-[12px] text-muted">Engine Hours</div>
          <div className="mt-1 text-[20px] font-semibold text-ink">{fmtHrs(eq.currentEngineHours)}</div>
          <div className="text-[12px] text-muted">Last service: {fmtHrs(eq.lastServiceEngineHours)}</div>
        </div>
        <div className="rounded-card border border-border bg-card p-card">
          <div className="text-[12px] text-muted">Next Service</div>
          <div className="mt-1 text-[20px] font-semibold text-ink">{eq.maintenanceInfo ? `${eq.maintenanceInfo.nextDueHours} hrs` : 'N/A'}</div>
          {eq.maintenanceInfo && <div className="mt-1"><StatusBadge status={eq.maintenanceInfo.status} /></div>}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Engine Meter History</h2>
          <DataTable
            data={eq.meterHistory}
            emptyTitle="No meter readings recorded yet"
            columns={[
              { key: 'recordedAt', label: 'Recorded', render: (r) => formatDateTimeIST(r.recordedAt) },
              { key: 'previousHours', label: 'Prev', render: (r) => fmtHrs(r.previousHours) },
              { key: 'newHours', label: 'New', render: (r) => <span className="font-medium">{fmtHrs(r.newHours)}</span> },
              { key: 'source', label: 'Source', render: (r) => humanizeEnum(r.source) },
            ]}
          />
        </div>
        <div>
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Fuel Filling Logs</h2>
          <DataTable
            data={eq.fuelLogs}
            emptyTitle="No fuel fills logged"
            columns={[
              { key: 'filledAt', label: 'Date', render: (r) => formatDateIST(r.filledAt) },
              { key: 'litres', label: 'Litres', render: (r) => `${r.litres} L` },
              { key: 'totalCost', label: 'Cost', render: (r) => formatINR(r.totalCost) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        </div>
      </div>

      <Modal open={meterOpen} onClose={closeMeterModal} title="Record Engine Meter Reading" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            meterMut.mutate({ ...meterForm, newHours: Number(meterForm.newHours) });
          }}
          className="space-y-4"
        >
          <Input label="New Engine Hours" type="number" step="0.01" required value={meterForm.newHours} onChange={(e) => setMeterForm({ ...meterForm, newHours: e.target.value })} />
          <Select
            label="Source"
            value={meterForm.source}
            onChange={(e) => setMeterForm({ ...meterForm, source: e.target.value, isCorrection: ['APPROVED_CORRECTION', 'METER_REPLACEMENT'].includes(e.target.value) })}
            options={[
              { value: 'MANUAL_READING', label: 'Manual Reading' },
              { value: 'JOB_VERIFIED', label: 'Verified Job Reading' },
              { value: 'APPROVED_CORRECTION', label: 'Approved Correction' },
              { value: 'METER_REPLACEMENT', label: 'Meter Replacement / Reset' },
            ]}
          />
          <Textarea label="Reason / Notes" value={meterForm.reason} onChange={(e) => setMeterForm({ ...meterForm, reason: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeMeterModal} disabled={meterMut.isPending}>Cancel</Button>
            <Button type="submit" loading={meterMut.isPending}>Save Reading</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function EquipmentTypesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [editTarget, setEditTarget] = useState(null);
  const [form, setForm] = useState({ ...INITIAL_TYPE_FORM });

  const closeTypeModal = () => {
    setOpen(false);
    setEditTarget(null);
    setForm({ ...INITIAL_TYPE_FORM });
  };

  const q = useQuery({ queryKey: ['equipment-types'], queryFn: () => unwrap(api.get('/equipment-types')) });
  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/equipment-types', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment-types'] });
      toast.success('Equipment type created');
      closeTypeModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });
  const editMut = useMutation({
    mutationFn: ({ id, p }) => unwrap(api.patch(`/equipment-types/${id}`, p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment-types'] });
      toast.success('Equipment type updated');
      setEditTarget(null);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader
        title="Equipment Types"
        subtitle="Master categories for tractors, attachments, harvesters, and portable tools."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Add Type</Button>}
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'code', label: 'Code', render: (r) => <span className="font-medium">{r.code}</span> },
          { key: 'name', label: 'Name' },
          { key: 'category', label: 'Category', render: (r) => humanizeEnum(r.category) },
          { key: 'defaultIntervalHrs', label: 'Service Interval', render: (r) => (r.defaultIntervalHrs ? `${r.defaultIntervalHrs} hrs` : '—') },
          { key: 'defaultDailyRate', label: 'Default Rate', render: (r) => (r.defaultDailyRate ? `${formatINR(r.defaultDailyRate)}/day` : '—') },
          { key: 'defaultDeposit', label: 'Default Deposit', render: (r) => (r.defaultDeposit ? formatINR(r.defaultDeposit) : '—') },
          { key: 'count', label: 'Assets', render: (r) => r._count?.equipment ?? 0 },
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
                  setEditTarget(r);
                  setForm({
                    code: r.code,
                    name: r.name,
                    category: r.category,
                    defaultIntervalHrs: r.defaultIntervalHrs ?? '',
                    defaultDailyRate: r.defaultDailyRate ?? '',
                    defaultDeposit: r.defaultDeposit ?? '',
                  });
                }}
              >
                Edit
              </Button>
            ),
          },
        ]}
      />
      <Modal open={open || Boolean(editTarget)} onClose={closeTypeModal} title={editTarget ? `Edit Type — ${editTarget.code}` : 'New Equipment Type'} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const payload = {
              ...form,
              defaultIntervalHrs: form.defaultIntervalHrs !== '' ? Number(form.defaultIntervalHrs) : null,
              defaultDailyRate: form.defaultDailyRate !== '' ? Number(form.defaultDailyRate) : null,
              defaultDeposit: form.defaultDeposit !== '' ? Number(form.defaultDeposit) : null,
            };
            if (editTarget) editMut.mutate({ id: editTarget.id, p: payload });
            else mut.mutate(payload);
          }}
          className="space-y-4"
        >
          <Input label="Code" required value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} />
          <Input label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Select label="Category" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} options={[{ value: 'HEAVY_MACHINE', label: 'Heavy Machine' }, { value: 'ATTACHMENT', label: 'Attachment' }, { value: 'PORTABLE_TOOL', label: 'Portable Tool' }]} />
          <Input label="Default Service Interval (hrs)" type="number" value={form.defaultIntervalHrs} onChange={(e) => setForm({ ...form, defaultIntervalHrs: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Daily Rate (₹)" type="number" value={form.defaultDailyRate} onChange={(e) => setForm({ ...form, defaultDailyRate: e.target.value })} />
            <Input label="Security Deposit (₹)" type="number" value={form.defaultDeposit} onChange={(e) => setForm({ ...form, defaultDeposit: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeTypeModal} disabled={mut.isPending}>Cancel</Button>
            <Button type="submit" loading={mut.isPending}>Create</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function EquipmentCompatibilityPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ ...INITIAL_COMPAT_FORM });

  const closeCompatModal = () => {
    setOpen(false);
    setForm({ ...INITIAL_COMPAT_FORM });
  };

  const q = useQuery({ queryKey: ['equipment-compatibility'], queryFn: () => unwrap(api.get('/equipment-compatibility')) });
  const typesQ = useQuery({ queryKey: ['equipment-types'], queryFn: () => unwrap(api.get('/equipment-types')) });

  const addMut = useMutation({
    mutationFn: (p) => unwrap(api.post('/equipment-compatibility', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment-compatibility'] });
      toast.success('Compatibility rule added');
      closeCompatModal();
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });
  const delMut = useMutation({
    mutationFn: (id) => unwrap(api.delete(`/equipment-compatibility/${id}`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['equipment-compatibility'] });
      toast.success('Rule removed');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const types = typesQ.data || [];

  return (
    <div>
      <PageHeader
        title="Tractor & Attachment Compatibility"
        subtitle="Defines which attachments fit which tractors (e.g., Tractor + Seed Drill, Tractor + Rotavator) so bookings never pair incompatible machines."
        actions={<Button icon={Plus} onClick={() => setOpen(true)}>Add Rule</Button>}
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'primary', label: 'Primary Machine', render: (r) => <span className="font-medium">{r.primaryType?.name}</span> },
          { key: 'attachment', label: 'Compatible Attachment', render: (r) => r.attachmentType?.name },
          { key: 'notes', label: 'Notes', render: (r) => r.notes || '—' },
          {
            key: 'actions',
            label: '',
            align: 'right',
            render: (r) => (
              <Button variant="ghost" size="sm" onClick={() => delMut.mutate(r.id)}>
                <Trash2 className="h-4 w-4 text-danger" />
              </Button>
            ),
          },
        ]}
      />
      <Modal open={open} onClose={closeCompatModal} title="Add Compatibility Rule" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            addMut.mutate(form);
          }}
          className="space-y-4"
        >
          <Select label="Primary Machine Type" required placeholder="Select..." value={form.primaryTypeId} onChange={(e) => setForm({ ...form, primaryTypeId: e.target.value })} options={types.filter((t) => t.category === 'HEAVY_MACHINE').map((t) => ({ value: t.id, label: t.name }))} />
          <Select label="Attachment Type" required placeholder="Select..." value={form.attachmentTypeId} onChange={(e) => setForm({ ...form, attachmentTypeId: e.target.value })} options={types.filter((t) => t.category === 'ATTACHMENT').map((t) => ({ value: t.id, label: t.name }))} />
          <Textarea label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={closeCompatModal} disabled={addMut.isPending}>Cancel</Button>
            <Button type="submit" loading={addMut.isPending}>Save Rule</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
