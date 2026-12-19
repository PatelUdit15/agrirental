import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Plus, ArrowLeft, CheckCircle2, AlertTriangle, Wrench, Boxes, Activity } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  Input,
  Select,
  Textarea,
  StatCard,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

const fmtHrs = (v) => (v == null ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })} hrs`);

export function MechanicDashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['mechanic-dashboard'],
    queryFn: () => unwrap(api.get('/mechanic/dashboard')),
  });

  if (isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (error) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;
  const k = data.kpis;

  return (
    <div>
      <PageHeader
        title="Mechanic Dashboard"
        subtitle="Breakdowns, active repairs, pending spare parts, and engine-hour preventive maintenance."
        actions={<Link to="/mechanic/repairs"><Button size="sm">Open Repair Queue</Button></Link>}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="New Breakdowns" value={k.newBreakdowns} icon={AlertTriangle} tone="danger" />
        <StatCard title="Assigned / Active Repairs" value={k.assignedRepairs + k.activeRepairs} icon={Wrench} tone="info" />
        <StatCard title="Waiting for Parts" value={k.pendingSpareParts} icon={Boxes} tone="warning" />
        <StatCard title="Overdue Maintenance" value={k.overdueMaintenance} subtitle={`${k.upcomingMaintenance} upcoming`} icon={Activity} tone={k.overdueMaintenance > 0 ? 'danger' : 'success'} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div>
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Priority Preventive Maintenance</h2>
          <DataTable
            data={data.priorityMaintenance}
            emptyTitle="No overdue or upcoming maintenance alerts"
            columns={[
              { key: 'equipmentCode', label: 'Machine', render: (r) => <div><div className="font-medium">{r.equipmentCode}</div><div className="text-[12px] text-muted">{r.equipmentName}</div></div> },
              { key: 'currentEngineHours', label: 'Current / Due', render: (r) => `${r.currentEngineHours} / ${r.nextDueHours} hrs` },
              { key: 'remainingHours', label: 'Variance', render: (r) => (r.overdueHours > 0 ? <span className="font-medium text-danger">{r.overdueHours} hrs overdue</span> : `${r.remainingHours} hrs left`) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        </div>
        <div>
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Recent Repair Tasks</h2>
          <DataTable
            data={data.recentRepairs}
            emptyTitle="No repair tasks found"
            columns={[
              { key: 'repairCode', label: 'Repair', render: (r) => <Link to={`/mechanic/repairs/${r.id}`} className="font-medium text-primary hover:underline">{r.repairCode}</Link> },
              { key: 'machine', label: 'Equipment', render: (r) => r.breakdownReport?.equipment?.equipmentCode || '—' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'createdAt', label: 'Opened', render: (r) => formatDateTimeIST(r.createdAt) },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

export function MaintenanceSchedulesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [completeTarget, setCompleteTarget] = useState(null);
  const [serviceForm, setServiceForm] = useState({ meterReadingAtService: '', workPerformed: '', labourCost: '0', partsCost: '0' });
  const [form, setForm] = useState({ equipmentId: '', maintenanceType: 'PREVENTIVE', title: '', intervalHours: '250', assignedMechanic: '' });

  const q = useQuery({ queryKey: ['maintenance-schedules'], queryFn: () => unwrap(api.get('/maintenance/schedules')) });
  const eqQ = useQuery({ queryKey: ['equipment-all'], queryFn: () => unwrap(api.get('/equipment', { params: { limit: 50 } })) });
  const mechQ = useQuery({ queryKey: ['adapter-mechanics'], queryFn: () => unwrap(api.get('/adapters/mechanics')) });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/maintenance/schedules', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-schedules'] });
      toast.success('Preventive maintenance schedule created');
      setOpen(false);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const completeMut = useMutation({
    mutationFn: async ({ schedule, payload }) => {
      const rec = await unwrap(
        api.post('/maintenance/records', {
          equipmentId: schedule.equipmentId,
          scheduleId: schedule.id,
          maintenanceType: schedule.maintenanceType,
          assignedMechanicName: schedule.assignedMechanic || null,
          meterReadingAtService: Number(payload.meterReadingAtService),
          labourCost: Number(payload.labourCost || 0),
          partsCost: Number(payload.partsCost || 0),
        })
      );
      return unwrap(
        api.post(`/maintenance/records/${rec.id}/complete`, {
          meterReadingAtService: Number(payload.meterReadingAtService),
          workPerformed: payload.workPerformed,
          labourCost: Number(payload.labourCost || 0),
          partsCost: Number(payload.partsCost || 0),
          safetyCheckApproved: true,
        })
      );
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['maintenance-schedules'] });
      qc.invalidateQueries({ queryKey: ['maintenance-records'] });
      qc.invalidateQueries({ queryKey: ['equipment'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Service completed & next due engine hours updated');
      setCompleteTarget(null);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const eqList = (eqQ.data?.items || []).filter((e) => e.category !== 'PORTABLE_TOOL');
  const mechanics = mechQ.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Preventive Maintenance"
        subtitle="Engine-hour based service scheduling with automatic upcoming and overdue alerts."
        actions={
          <div className="flex gap-2">
            <Link to="/maintenance/history"><Button variant="outline">Service History</Button></Link>
            <Button icon={Plus} onClick={() => setOpen(true)}>Add Schedule</Button>
          </div>
        }
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'scheduleCode', label: 'Code', render: (r) => <span className="font-semibold">{r.scheduleCode}</span> },
          { key: 'machine', label: 'Machine', render: (r) => `${r.equipment?.equipmentCode} — ${r.equipment?.name}` },
          { key: 'title', label: 'Service Task' },
          { key: 'lastServiceHours', label: 'Last / Interval', render: (r) => `${r.lastServiceHours} / +${r.intervalHours} hrs` },
          { key: 'nextDueHours', label: 'Next Due', render: (r) => `${r.nextDueHours} hrs` },
          { key: 'currentEngineHours', label: 'Current Meter', render: (r) => fmtHrs(r.currentEngineHours) },
          { key: 'variance', label: 'Variance', render: (r) => (r.overdueHours > 0 ? <span className="font-semibold text-danger">{r.overdueHours} hrs overdue</span> : `${r.remainingHours} hrs left`) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'action',
            label: '',
            align: 'right',
            render: (r) => (
              <Button
                variant="secondary"
                size="sm"
                icon={CheckCircle2}
                onClick={() => {
                  setCompleteTarget(r);
                  setServiceForm({
                    meterReadingAtService: String(r.currentEngineHours),
                    workPerformed: `Completed ${r.title}`,
                    labourCost: '0',
                    partsCost: '0',
                  });
                }}
              >
                Complete Service
              </Button>
            ),
          },
        ]}
      />
      <Modal open={open} onClose={() => setOpen(false)} title="New Maintenance Schedule" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate({ ...form, intervalHours: Number(form.intervalHours) });
          }}
          className="space-y-4"
        >
          <Select label="Equipment" required placeholder="Select..." value={form.equipmentId} onChange={(e) => setForm({ ...form, equipmentId: e.target.value })} options={eqList.map((e) => ({ value: e.id, label: `${e.equipmentCode} — ${e.name}` }))} />
          <Select label="Maintenance Type" value={form.maintenanceType} onChange={(e) => setForm({ ...form, maintenanceType: e.target.value })} options={[{ value: 'PREVENTIVE', label: 'Preventive' }, { value: 'ROUTINE_SERVICE', label: 'Routine Service' }, { value: 'SAFETY_CHECK', label: 'Safety Check' }]} />
          <Input label="Title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="250-Hr Full Engine Service" />
          <Input label="Service Interval (hrs)" type="number" required value={form.intervalHours} onChange={(e) => setForm({ ...form, intervalHours: e.target.value })} />
          {mechanics.length ? (
            <Select label="Assigned Mechanic" placeholder="Select mechanic..." value={form.assignedMechanic} onChange={(e) => setForm({ ...form, assignedMechanic: e.target.value })} options={mechanics.map((m) => ({ value: m.name, label: m.name }))} />
          ) : (
            <Input label="Assigned Mechanic" value={form.assignedMechanic} onChange={(e) => setForm({ ...form, assignedMechanic: e.target.value })} />
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={mut.isPending}>Create Schedule</Button>
          </div>
        </form>
      </Modal>
      <Modal open={Boolean(completeTarget)} onClose={() => setCompleteTarget(null)} title={`Complete Service — ${completeTarget?.equipment?.equipmentCode || ''}`} size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            completeMut.mutate({ schedule: completeTarget, payload: serviceForm });
          }}
          className="space-y-4"
        >
          <Input label="Service Meter Reading (hrs)" type="number" step="0.01" required value={serviceForm.meterReadingAtService} onChange={(e) => setServiceForm({ ...serviceForm, meterReadingAtService: e.target.value })} />
          <Textarea label="Work Performed" required value={serviceForm.workPerformed} onChange={(e) => setServiceForm({ ...serviceForm, workPerformed: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Labour Cost (₹)" type="number" min="0" value={serviceForm.labourCost} onChange={(e) => setServiceForm({ ...serviceForm, labourCost: e.target.value })} />
            <Input label="Parts Cost (₹)" type="number" min="0" value={serviceForm.partsCost} onChange={(e) => setServiceForm({ ...serviceForm, partsCost: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setCompleteTarget(null)}>Cancel</Button>
            <Button type="submit" loading={completeMut.isPending}>Confirm Completed</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function MaintenanceHistoryPage() {
  const q = useQuery({ queryKey: ['maintenance-records'], queryFn: () => unwrap(api.get('/maintenance/records')) });
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader title="Maintenance History" subtitle="Completed and scheduled preventive service records." />
      <DataTable
        loading={q.isLoading}
        data={q.data?.items || []}
        emptyTitle="No maintenance service records yet"
        columns={[
          { key: 'maintenanceCode', label: 'Code', render: (r) => <span className="font-semibold">{r.maintenanceCode}</span> },
          { key: 'equipment', label: 'Machine', render: (r) => r.equipment?.equipmentCode },
          { key: 'maintenanceType', label: 'Type', render: (r) => humanizeEnum(r.maintenanceType) },
          { key: 'meterReadingAtService', label: 'Meter', render: (r) => fmtHrs(r.meterReadingAtService) },
          { key: 'totalCost', label: 'Total Cost', render: (r) => formatINR(r.totalCost) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'completedAt', label: 'Completed', render: (r) => formatDateTimeIST(r.completedAt) },
        ]}
      />
    </div>
  );
}

export function BreakdownsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ equipmentId: '', breakdownCategory: 'Belt / Drive', description: '', severity: 'HIGH', locationText: '', assignedMechanicName: '' });

  const q = useQuery({ queryKey: ['breakdowns'], queryFn: () => unwrap(api.get('/breakdowns')) });
  const eqQ = useQuery({ queryKey: ['equipment-heavy-brk'], queryFn: () => unwrap(api.get('/equipment', { params: { limit: 50 } })) });
  const mechQ = useQuery({ queryKey: ['adapter-mechanics'], queryFn: () => unwrap(api.get('/adapters/mechanics')) });

  const mut = useMutation({
    mutationFn: (p) => unwrap(api.post('/breakdowns', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['breakdowns'] });
      qc.invalidateQueries({ queryKey: ['repairs'] });
      qc.invalidateQueries({ queryKey: ['equipment'] });
      qc.invalidateQueries({ queryKey: ['inventory-dashboard'] });
      toast.success('Breakdown reported, machine blocked & mechanic notified');
      setOpen(false);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;
  const nonTools = (eqQ.data?.items || []).filter((e) => e.category !== 'PORTABLE_TOOL');
  const mechanics = mechQ.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Breakdown Management"
        subtitle="Track every reported breakdown's status, assigned mechanic, diagnosis, work done, cost, and resolution."
        actions={<Button variant="danger" icon={Plus} onClick={() => setOpen(true)}>Report Breakdown</Button>}
      />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'breakdownCode', label: 'Code', render: (r) => <span className="font-semibold">{r.breakdownCode}</span> },
          { key: 'equipment', label: 'Equipment', render: (r) => `${r.equipment?.equipmentCode} — ${r.equipment?.name}` },
          { key: 'description', label: 'Issue', render: (r) => <div><div>{r.description}</div>{r.breakdownCategory && <div className="text-[11px] text-muted">{r.breakdownCategory}</div>}</div> },
          { key: 'severity', label: 'Severity', render: (r) => <StatusBadge status={r.severity} /> },
          {
            key: 'status',
            label: 'Repair Status',
            render: (r) => (r.repairTask ? <StatusBadge status={r.repairTask.status} /> : <StatusBadge status="REPORTED" />),
          },
          {
            key: 'workDone',
            label: 'Work Done / Diagnosis',
            render: (r) => (
              <div className="max-w-[240px] whitespace-normal text-[12px]">
                {r.repairTask?.workPerformed || r.repairTask?.diagnosis || r.repairTask?.requiredPartsNote || 'Awaiting mechanic update'}
              </div>
            ),
          },
          { key: 'cost', label: 'Cost', render: (r) => (r.repairTask ? formatINR(r.repairTask.totalCost) : '—') },
          { key: 'resolved', label: 'Resolved?', render: (r) => (r.resolvedAt ? <StatusBadge status="ACTIVE" label={formatDateTimeIST(r.resolvedAt)} /> : <StatusBadge status="PENDING" label="Open" />) },
          {
            key: 'repair',
            label: 'Action',
            align: 'right',
            render: (r) =>
              r.repairTask ? (
                <Link to={`/mechanic/repairs/${r.repairTask.id}`}>
                  <Button variant="outline" size="sm">Open Repair</Button>
                </Link>
              ) : (
                '—'
              ),
          },
        ]}
      />
      <Modal open={open} onClose={() => setOpen(false)} title="Report Equipment Breakdown">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            mut.mutate(form);
          }}
          className="space-y-4"
        >
          <Select label="Machine" required placeholder="Select machine..." value={form.equipmentId} onChange={(e) => setForm({ ...form, equipmentId: e.target.value })} options={nonTools.map((e) => ({ value: e.id, label: `${e.equipmentCode} — ${e.name}` }))} />
          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Breakdown Category"
              value={form.breakdownCategory}
              onChange={(e) => setForm({ ...form, breakdownCategory: e.target.value })}
              options={[
                { value: 'Belt / Drive', label: 'Belt / Drive' },
                { value: 'Engine', label: 'Engine' },
                { value: 'Hydraulics', label: 'Hydraulics' },
                { value: 'Electrical', label: 'Electrical' },
                { value: 'Tyre / Wheel', label: 'Tyre / Wheel' },
                { value: 'Attachment / Blade', label: 'Attachment / Blade' },
                { value: 'Other', label: 'Other' },
              ]}
            />
            <Select label="Severity" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })} options={[{ value: 'LOW', label: 'Low' }, { value: 'MEDIUM', label: 'Medium' }, { value: 'HIGH', label: 'High' }, { value: 'CRITICAL', label: 'Critical' }]} />
          </div>
          <Textarea label="Breakdown Description" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          <Input label="Location" value={form.locationText} onChange={(e) => setForm({ ...form, locationText: e.target.value })} />
          {mechanics.length ? (
            <Select label="Assign Mechanic" placeholder="Select mechanic..." value={form.assignedMechanicName} onChange={(e) => setForm({ ...form, assignedMechanicName: e.target.value })} options={mechanics.map((m) => ({ value: m.name, label: m.name }))} />
          ) : (
            <Input label="Assign Mechanic" value={form.assignedMechanicName} onChange={(e) => setForm({ ...form, assignedMechanicName: e.target.value })} />
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="danger" type="submit" loading={mut.isPending}>Report & Block Machine</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function RepairsListPage() {
  const q = useQuery({ queryKey: ['repairs'], queryFn: () => unwrap(api.get('/repairs')) });
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader title="Repair Tasks" subtitle="Lifecycle: REPORTED → ASSIGNED → IN_PROGRESS → WAITING_FOR_PARTS → REPAIRED → CLOSED" />
      <DataTable
        loading={q.isLoading}
        data={q.data || []}
        columns={[
          { key: 'repairCode', label: 'Repair', render: (r) => <Link to={`/mechanic/repairs/${r.id}`} className="font-semibold text-primary hover:underline">{r.repairCode}</Link> },
          { key: 'equipment', label: 'Machine', render: (r) => r.breakdownReport?.equipment?.equipmentCode },
          { key: 'assignedMechanicName', label: 'Mechanic', render: (r) => r.assignedMechanicName || 'Unassigned' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'totalCost', label: 'Cost', render: (r) => formatINR(r.totalCost) },
          { key: 'safety', label: 'Safety Check', render: (r) => (r.safetyCheckApproved ? <StatusBadge status="ACTIVE" label="Approved" /> : <StatusBadge status="PENDING" label="Pending" />) },
        ]}
      />
    </div>
  );
}

export function RepairDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ['repair', id], queryFn: () => unwrap(api.get(`/repairs/${id}`)) });
  const partsQ = useQuery({ queryKey: ['spare-parts'], queryFn: () => unwrap(api.get('/spare-parts')) });

  const rep = q.data;
  const [form, setForm] = useState({ status: '', diagnosis: '', workPerformed: '', labourCost: '0', safetyCheckApproved: false });
  const [partForm, setPartForm] = useState({ sparePartId: '', quantity: '1', reason: 'Consumed during repair' });

  useEffect(() => {
    if (!rep?.id) return;
    setForm({
      status: rep.status || '',
      diagnosis: rep.diagnosis || '',
      workPerformed: rep.workPerformed || '',
      labourCost: rep.labourCost !== null && rep.labourCost !== undefined ? String(rep.labourCost) : '0',
      safetyCheckApproved: Boolean(rep.safetyCheckApproved),
    });
  }, [rep?.id]);

  const updateMut = useMutation({
    mutationFn: (p) => unwrap(api.patch(`/repairs/${id}`, p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repair', id] });
      qc.invalidateQueries({ queryKey: ['repairs'] });
      qc.invalidateQueries({ queryKey: ['equipment'] });
      qc.invalidateQueries({ queryKey: ['mechanic-dashboard'] });
      toast.success('Repair task updated');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const consumeMut = useMutation({
    mutationFn: (p) => unwrap(api.post('/stock-movements', p)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['repair', id] });
      qc.invalidateQueries({ queryKey: ['spare-parts'] });
      toast.success('Spare part consumed & linked to repair');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const parts = partsQ.data?.items || [];
  const nextOptions = [rep.status, ...(rep.allowedNextStatuses || [])];

  return (
    <div>
      <Link to="/mechanic/repairs" className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Repair Tasks
      </Link>
      <PageHeader title={`Repair ${rep.repairCode} — ${rep.breakdownReport?.equipment?.equipmentCode}`} subtitle={rep.breakdownReport?.description} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="space-y-4 rounded-card border border-border bg-card p-card lg:col-span-2">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold">Current Status</span>
            <StatusBadge status={rep.status} />
          </div>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div><span className="text-muted">Labour Cost:</span> <span className="font-semibold">{formatINR(rep.labourCost)}</span></div>
            <div><span className="text-muted">Parts Cost:</span> <span className="font-semibold">{formatINR(rep.partsCost)}</span></div>
            <div><span className="text-muted">Total Cost:</span> <span className="font-semibold">{formatINR(rep.totalCost)}</span></div>
            <div><span className="text-muted">Safety Approval:</span> <span className="font-semibold">{rep.safetyCheckApproved ? 'Approved' : 'Pending'}</span></div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              updateMut.mutate({
                status: form.status || rep.status,
                diagnosis: form.diagnosis,
                workPerformed: form.workPerformed,
                labourCost: form.labourCost !== '' ? Number(form.labourCost) : 0,
                safetyCheckApproved: form.safetyCheckApproved || rep.safetyCheckApproved,
              });
            }}
            className="space-y-4 border-t border-border pt-4"
          >
            <Select label="Transition Status" value={form.status || rep.status} onChange={(e) => setForm({ ...form, status: e.target.value })} options={nextOptions.map((s) => ({ value: s, label: humanizeEnum(s) }))} />
            <Textarea label="Diagnosis" value={form.diagnosis} onChange={(e) => setForm({ ...form, diagnosis: e.target.value })} />
            <Textarea label="Work Performed" value={form.workPerformed} onChange={(e) => setForm({ ...form, workPerformed: e.target.value })} />
            <Input label="Labour Cost (₹)" type="number" value={form.labourCost} onChange={(e) => setForm({ ...form, labourCost: e.target.value })} />
            <label className="flex items-center gap-2 text-[13px] font-medium text-ink">
              <input
                type="checkbox"
                checked={form.safetyCheckApproved || rep.safetyCheckApproved}
                disabled={rep.safetyCheckApproved}
                onChange={(e) => setForm({ ...form, safetyCheckApproved: e.target.checked })}
                className="h-4 w-4 accent-primary"
              />
              Approve safety check (required before closing repair & releasing machine)
            </label>
            <Button type="submit" icon={CheckCircle2} loading={updateMut.isPending} disabled={rep.status === 'CLOSED'}>
              Save Repair Update
            </Button>
          </form>
        </div>

        <div className="h-fit space-y-4 rounded-card border border-border bg-card p-card">
          <h3 className="text-[14px] font-semibold">Issue Spare Part to Repair</h3>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              consumeMut.mutate({ sparePartId: partForm.sparePartId, movementType: 'REPAIR_CONSUMPTION', quantity: Number(partForm.quantity), repairTaskId: rep.id, reason: partForm.reason });
            }}
            className="space-y-3"
          >
            <Select label="Spare Part" required placeholder="Select part..." value={partForm.sparePartId} onChange={(e) => setPartForm({ ...partForm, sparePartId: e.target.value })} options={parts.map((p) => ({ value: p.id, label: `${p.partCode} — ${p.name} (${p.currentStock} ${p.unit})` }))} />
            <Input label="Quantity" type="number" step="0.01" min="0.01" required value={partForm.quantity} onChange={(e) => setPartForm({ ...partForm, quantity: e.target.value })} />
            <Button variant="secondary" type="submit" className="w-full" loading={consumeMut.isPending} disabled={rep.status === 'CLOSED'}>
              Consume Part
            </Button>
          </form>

          <div className="border-t border-border pt-3">
            <div className="mb-2 text-[12px] font-semibold text-muted">Parts Consumed</div>
            {rep.stockMovements?.length ? (
              <ul className="space-y-1.5 text-[12px]">
                {rep.stockMovements.map((m) => (
                  <li key={m.id} className="flex justify-between">
                    <span>{m.sparePart?.name} × {m.quantity}</span>
                    <span className="font-medium">{formatINR(m.totalCost)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-[12px] text-muted">No parts issued yet.</div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
