import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Tractor, AlertTriangle, UserCog, CalendarOff, ListOrdered, CloudRain, Plus, ShieldAlert, CheckCircle2 } from 'lucide-react';
import { api, formatIST, toLocalDateTimeInput } from '../../../lib/api.js';
import {
  PageHeader, StatCard, ChartCard, DataTable, Button, Input, Select, Textarea,
  Modal, StatusBadge, LoadingSkeleton, ErrorState, EmptyState, useToast,
} from '../../../adapters/shared-ui/index.js';

// 14. /fleet-manager/dashboard
export function FleetManagerDashboardPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard-fleet-manager'],
    queryFn: async () => (await api.get('/dashboards/fleet-manager')).data.data,
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={error.message} onRetry={refetch} />;

  const k = data?.kpis || {};
  return (
    <div>
      <PageHeader title="Fleet Manager Dashboard" subtitle="Equipment availability (Rohit adapter), active operators, blocks and rescheduling queue." />
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard title="Total Equipment" value={k.totalEquipment ?? 0} icon={Tractor} tone="primary" />
        <StatCard title="Available Now" value={k.availableEquipment ?? 0} icon={CheckCircle2} tone="success" />
        <StatCard title="Breakdowns / Maint." value={(k.breakdownCount || 0) + (k.maintenanceCount || 0)} icon={AlertTriangle} tone="danger" />
        <StatCard title="Active Operators" value={k.activeOperators ?? 0} icon={UserCog} tone="info" />
        <StatCard title="Active Leaves" value={k.activeLeaves ?? 0} icon={CalendarOff} tone="warning" />
        <StatCard title="Active Allocations" value={k.activeAllocations ?? 0} icon={Tractor} tone="info" />
        <StatCard title="Reschedule Required" value={k.rescheduleRequired ?? 0} icon={CloudRain} tone="danger" />
        <StatCard title="Waitlisted Queue" value={k.waitlisted ?? 0} icon={ListOrdered} tone="warning" />
      </div>

      <ChartCard title="Equipment Fleet Status" subtitle="Read model synchronized from Rohit's equipment master contract">
        <DataTable
          columns={[
            { key: 'code', label: 'Code', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
            { key: 'name', label: 'Machine' },
            { key: 'resourceKind', label: 'Type' },
            { key: 'compatibilityTag', label: 'Compatibility', render: (r) => r.compatibilityTag || 'ANY' },
            { key: 'engineHours', label: 'Engine Hours', render: (r) => `${Number(r.engineHours)} h` },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
          data={data?.equipment || []}
        />
      </ChartCard>
    </div>
  );
}

// 15. /schedule
export function ScheduleCalendarPage() {
  const [resourceFilter, setResourceFilter] = useState('');
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['scheduling-calendar', resourceFilter],
    queryFn: async () => (await api.get('/scheduling/calendar', { params: { resourceType: resourceFilter || undefined } })).data.data,
  });

  if (isLoading) return <LoadingSkeleton />;
  if (isError) return <ErrorState message={error.message} onRetry={refetch} />;

  return (
    <div>
      <PageHeader
        title="Scheduling Calendar & Timeline"
        subtitle="Active allocations, maintenance blocks, breakdown blocks, operator leaves and travel buffers."
        actions={
          <Select value={resourceFilter} onChange={(e) => setResourceFilter(e.target.value)} className="w-48">
            <option value="">All Resources</option>
            <option value="EQUIPMENT">Equipment Only</option>
            <option value="OPERATOR">Operators Only</option>
          </Select>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <ChartCard title="Active Resource Allocations (Next 7 Days)">
            <DataTable
              columns={[
                { key: 'resource', label: 'Resource', render: (r) => <span className="font-medium">{r.resourceLabel || r.resourceId.slice(0, 8)}</span> },
                { key: 'type', label: 'Block Type', render: (r) => <StatusBadge status={r.allocationType === 'BOOKING' ? 'CONFIRMED' : r.allocationType} label={r.allocationType} /> },
                { key: 'booking', label: 'Booking / Farmer', render: (r) => r.booking ? <Link to={`/bookings/${r.booking.id}`} className="text-[#287A50] hover:underline">{r.booking.code} · {r.booking.farmer?.fullName}</Link> : r.notes || '—' },
                { key: 'start', label: 'Start (IST)', render: (r) => formatIST(r.startTime) },
                { key: 'end', label: 'End (IST)', render: (r) => formatIST(r.endTime) },
              ]}
              data={data?.allocations || []}
              emptyTitle="No active allocations in this window"
              emptyDescription="Confirm bookings, approve leave or report breakdowns to see live resource blocks."
            />
          </ChartCard>
        </div>

        <ChartCard title="Waitlist Panel" subtitle="Ordered by fair priority & original request time">
          {(data?.waitlist || []).length === 0 ? (
            <EmptyState title="Waitlist is empty" />
          ) : (
            <div className="space-y-2">
              {data.waitlist.map((w) => (
                <div key={w.id} className="p-3 rounded-[8px] border border-[#E2E8E0] bg-[#F6F8F4]/60 text-[13px]">
                  <div className="flex justify-between font-medium">
                    <Link to={`/bookings/${w.bookingId}`} className="text-[#287A50] hover:underline">#{w.effectiveRank} · {w.booking?.code}</Link>
                    <StatusBadge status="WAITLISTED" />
                  </div>
                  <div className="text-[#64748B] mt-1">{w.booking?.farmer?.fullName} · {w.booking?.service?.name}</div>
                  {w.waitlistReason && <div className="text-[12px] text-[#D97706] mt-1">{w.waitlistReason}</div>}
                </div>
              ))}
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

// 16. /waitlist
export function WaitlistPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [score, setScore] = useState('10');
  const [reason, setReason] = useState('');

  const q = useQuery({ queryKey: ['queue'], queryFn: async () => (await api.get('/queue')).data.data.items });

  const overrideMut = useMutation({
    mutationFn: () => api.post(`/queue/${overrideTarget.id}/override-priority`, { priorityScore: Number(score), reason }),
    onSuccess: () => { showToast('Priority override recorded with audit log'); setOverrideTarget(null); setReason(''); qc.invalidateQueries({ queryKey: ['queue'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader title="Fair Booking Queue & Waitlist" subtitle="Default FCFS ordering by original request timestamp. Overrides require an authorized reason and audit trail." />
      <DataTable
        columns={[
          { key: 'rank', label: 'Rank', render: (r) => <span className="font-semibold">#{r.effectiveRank}</span> },
          { key: 'booking', label: 'Booking', render: (r) => <Link to={`/bookings/${r.bookingId}`} className="font-medium text-[#287A50] hover:underline">{r.booking?.code}</Link> },
          { key: 'farmer', label: 'Farmer', render: (r) => r.booking?.farmer?.fullName },
          { key: 'service', label: 'Service', render: (r) => r.booking?.service?.name },
          { key: 'requested', label: 'Original Request (IST)', render: (r) => formatIST(r.originalRequestAt) },
          { key: 'score', label: 'Priority Score', render: (r) => r.priorityScore > 0 ? <span className="font-semibold text-[#D97706]">{r.priorityScore} (Override)</span> : '0 (FCFS)' },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'action', label: 'Action',
            render: (r) => (
              <Button variant="outline" size="sm" onClick={() => { setOverrideTarget(r); setScore(String(r.priorityScore || 10)); }}>
                <ShieldAlert className="w-3.5 h-3.5" /> Override
              </Button>
            ),
          },
        ]}
        data={q.data || []}
        emptyTitle="Queue is currently clear"
      />

      <Modal open={Boolean(overrideTarget)} onClose={() => setOverrideTarget(null)} title="Authorized Priority Override" footer={<><Button variant="outline" onClick={() => setOverrideTarget(null)}>Cancel</Button><Button onClick={() => overrideMut.mutate()} disabled={reason.trim().length < 5}>Record Override</Button></>}>
        <div className="space-y-3">
          <p className="text-[13px] text-[#64748B]">Booking: <strong>{overrideTarget?.booking?.code}</strong>. All overrides are permanently logged to Daksh's audit_logs table.</p>
          <Input label="Priority Score (higher = earlier)" type="number" value={score} onChange={(e) => setScore(e.target.value)} />
          <Textarea label="Mandatory Justification Reason *" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Explain why this exception is authorized..." />
        </div>
      </Modal>
    </div>
  );
}

// 17. /operators
export function OperatorsPage() {
  const q = useQuery({ queryKey: ['operators'], queryFn: async () => (await api.get('/operators')).data.data.items });
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={q.refetch} />;
  return (
    <div>
      <PageHeader title="Operators" subtitle="Operational profiles linked to Daksh's staff accounts (no payroll calculation here)." />
      <DataTable
        columns={[
          { key: 'code', label: 'Code', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
          { key: 'fullName', label: 'Operator' },
          { key: 'phone', label: 'Phone' },
          { key: 'skills', label: 'Qualified Skills', render: (r) => (r.skills || []).map((s) => s.resourceKind).join(', ') },
          { key: 'shifts', label: 'Shift (IST)', render: (r) => (r.shifts || []).map((s) => `${s.startTime}–${s.endTime}`).join(', ') },
          { key: 'leaves', label: 'Upcoming Leaves', render: (r) => r.leaves?.length || 0 },
        ]}
        data={q.data || []}
      />
    </div>
  );
}

// 18. /operator-leaves
export function OperatorLeavesPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    operatorId: '',
    startTime: toLocalDateTimeInput(new Date(Date.now() + 2 * 3600 * 1000)),
    endTime: toLocalDateTimeInput(new Date(Date.now() + 26 * 3600 * 1000)),
    reason: '',
    approveImmediately: true,
  });

  const leavesQ = useQuery({ queryKey: ['operator-leaves'], queryFn: async () => (await api.get('/operator-leaves')).data.data.items });
  const opsQ = useQuery({ queryKey: ['operators'], queryFn: async () => (await api.get('/operators')).data.data.items });

  const createMut = useMutation({
    mutationFn: () => api.post('/operator-leaves', { ...form, startTime: new Date(form.startTime).toISOString(), endTime: new Date(form.endTime).toISOString() }),
    onSuccess: () => { showToast('Leave recorded and schedule blocked if approved'); setOpen(false); qc.invalidateQueries({ queryKey: ['operator-leaves'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const approveMut = useMutation({
    mutationFn: (id) => api.post(`/operator-leaves/${id}/approve`),
    onSuccess: () => { showToast('Leave approved; overlapping jobs flagged for reassignment'); qc.invalidateQueries({ queryKey: ['operator-leaves'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader title="Operator Leaves" subtitle="Approved leave blocks overlapping allocations and flags affected confirmed bookings." actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Record Leave</Button>} />
      {leavesQ.isLoading ? <LoadingSkeleton /> : (
        <DataTable
          columns={[
            { key: 'operator', label: 'Operator', render: (r) => `${r.operator?.fullName} (${r.operator?.code})` },
            { key: 'start', label: 'From (IST)', render: (r) => formatIST(r.startTime) },
            { key: 'end', label: 'To (IST)', render: (r) => formatIST(r.endTime) },
            { key: 'reason', label: 'Reason' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'action', label: 'Action', render: (r) => r.status === 'PENDING' ? <Button size="sm" onClick={() => approveMut.mutate(r.id)}>Approve</Button> : '—' },
          ]}
          data={leavesQ.data || []}
          emptyTitle="No leave entries recorded"
        />
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Record Operator Leave" footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => createMut.mutate()} disabled={!form.operatorId || !form.reason}>Save Leave</Button></>}>
        <div className="space-y-3">
          <Select label="Operator *" value={form.operatorId} onChange={(e) => setForm({ ...form, operatorId: e.target.value })}>
            <option value="">Select operator...</option>
            {(opsQ.data || []).map((o) => <option key={o.id} value={o.id}>{o.fullName} ({o.code})</option>)}
          </Select>
          <Input label="Start (IST) *" type="datetime-local" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} />
          <Input label="End (IST) *" type="datetime-local" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} />
          <Textarea label="Reason *" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={form.approveImmediately} onChange={(e) => setForm({ ...form, approveImmediately: e.target.checked })} className="accent-[#287A50]" /> Approve immediately & block schedule</label>
        </div>
      </Modal>
    </div>
  );
}

// 19. /travel-times
export function TravelTimesPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ originVillageId: '', destinationVillageId: '', durationMinutes: '30', distanceKm: '', bidirectional: true });

  const q = useQuery({ queryKey: ['travel-times'], queryFn: async () => (await api.get('/travel-times')).data.data.items });
  const villagesQ = useQuery({ queryKey: ['villages'], queryFn: async () => (await api.get('/villages')).data.data.items });

  const saveMut = useMutation({
    mutationFn: () => api.post('/travel-times', { ...form, durationMinutes: Number(form.durationMinutes), distanceKm: form.distanceKm || null }),
    onSuccess: () => { showToast('Travel duration saved'); setOpen(false); qc.invalidateQueries({ queryKey: ['travel-times'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader title="Village-to-Village Travel Times" subtitle="Buffers enforced before and after bookings. Unknown pairs use conservative 30-min fallback." actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Add / Update Route</Button>} />
      {q.isLoading ? <LoadingSkeleton /> : (
        <DataTable
          columns={[
            { key: 'origin', label: 'Origin Village', render: (r) => r.originVillage?.name },
            { key: 'dest', label: 'Destination Village', render: (r) => r.destinationVillage?.name },
            { key: 'mins', label: 'Duration', render: (r) => <span className="font-semibold text-[#287A50]">{r.durationMinutes} mins</span> },
            { key: 'km', label: 'Distance', render: (r) => r.distanceKm ? `${Number(r.distanceKm)} km` : '—' },
            { key: 'status', label: 'Confirmed', render: (r) => <StatusBadge status={r.isConfirmed ? 'CONFIRMED' : 'PENDING'} label={r.isConfirmed ? 'Confirmed' : 'Needs Review'} /> },
          ]}
          data={q.data || []}
        />
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Configure Travel Duration" footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => saveMut.mutate()} disabled={!form.originVillageId || !form.destinationVillageId}>Save</Button></>}>
        <div className="space-y-3">
          <Select label="Origin Village" value={form.originVillageId} onChange={(e) => setForm({ ...form, originVillageId: e.target.value })}>
            <option value="">Select origin...</option>
            {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
          <Select label="Destination Village" value={form.destinationVillageId} onChange={(e) => setForm({ ...form, destinationVillageId: e.target.value })}>
            <option value="">Select destination...</option>
            {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
          <Input label="Duration (minutes)" type="number" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })} />
          <Input label="Distance (km, optional)" type="number" step="0.1" value={form.distanceKm} onChange={(e) => setForm({ ...form, distanceKm: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}

// 20. /rescheduling (Weather Records + Breakdown Coordination + History)
export function ReschedulingPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [wOpen, setWOpen] = useState(false);
  const [bOpen, setBOpen] = useState(false);
  const [wForm, setWForm] = useState({ villageId: '', rainfallMm: '110', thresholdMm: '100', cropType: '', notes: '', autoFlagBookings: true });
  const [bForm, setBForm] = useState({ equipmentId: '', eventType: 'BREAKDOWN', description: '', blockedUntil: toLocalDateTimeInput(new Date(Date.now() + 24 * 3600 * 1000)) });

  const weatherQ = useQuery({ queryKey: ['weather-records'], queryFn: async () => (await api.get('/weather-records')).data.data.items });
  const breakdownsQ = useQuery({ queryKey: ['breakdowns'], queryFn: async () => (await api.get('/breakdowns')).data.data.items });
  const historyQ = useQuery({ queryKey: ['reschedule-history'], queryFn: async () => (await api.get('/reschedule-history')).data.data.items });
  const villagesQ = useQuery({ queryKey: ['villages'], queryFn: async () => (await api.get('/villages')).data.data.items });
  const eqQ = useQuery({ queryKey: ['equipment'], queryFn: async () => (await api.get('/equipment')).data.data.items });

  const addWeather = useMutation({
    mutationFn: () => api.post('/weather-records', wForm),
    onSuccess: () => { showToast('Weather record logged'); setWOpen(false); qc.invalidateQueries({ queryKey: ['weather-records'] }); qc.invalidateQueries({ queryKey: ['reschedule-history'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const addBreakdown = useMutation({
    mutationFn: () => api.post('/breakdowns/report', { ...bForm, blockedUntil: new Date(bForm.blockedUntil).toISOString() }),
    onSuccess: () => { showToast('Equipment blocked & affected bookings coordinated'); setBOpen(false); qc.invalidateQueries({ queryKey: ['breakdowns'] }); qc.invalidateQueries({ queryKey: ['reschedule-history'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const resolveMut = useMutation({
    mutationFn: (id) => api.post(`/breakdowns/${id}/resolve`),
    onSuccess: () => { showToast('Equipment block resolved'); qc.invalidateQueries({ queryKey: ['breakdowns'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader
        title="Weather & Breakdown Rescheduling"
        subtitle="Preserves original queue priority and confirmed pricing during weather or equipment disruptions."
        actions={
          <>
            <Button variant="secondary" onClick={() => setWOpen(true)}><CloudRain className="w-4 h-4" /> Log Weather Record</Button>
            <Button variant="danger" onClick={() => setBOpen(true)}><AlertTriangle className="w-4 h-4" /> Report Breakdown Block</Button>
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">
        <ChartCard title="Weather Records" subtitle="Configurable crop thresholds (100 mm scenario supported)">
          <DataTable
            columns={[
              { key: 'village', label: 'Village', render: (r) => r.village?.name },
              { key: 'rain', label: 'Rainfall', render: (r) => `${Number(r.rainfallMm)} / ${Number(r.thresholdMm)} mm` },
              { key: 'impact', label: 'Impact', render: (r) => <StatusBadge status={r.impactLevel} /> },
              { key: 'date', label: 'Recorded', render: (r) => formatIST(r.recordedDate) },
            ]}
            data={weatherQ.data || []}
          />
        </ChartCard>

        <ChartCard title="Active Breakdown & Maintenance Blocks" subtitle="Rohit coordination feed">
          <DataTable
            columns={[
              { key: 'eq', label: 'Machine', render: (r) => r.equipment?.code },
              { key: 'type', label: 'Type', render: (r) => <StatusBadge status={r.eventType} /> },
              { key: 'until', label: 'Blocked Until', render: (r) => formatIST(r.blockedUntil) },
              { key: 'action', label: 'Action', render: (r) => <Button variant="outline" size="sm" onClick={() => resolveMut.mutate(r.id)}>Resolve</Button> },
            ]}
            data={breakdownsQ.data || []}
            emptyTitle="No active equipment blocks"
          />
        </ChartCard>
      </div>

      <ChartCard title="Reschedule Audit History">
        <DataTable
          columns={[
            { key: 'booking', label: 'Booking', render: (r) => <Link to={`/bookings/${r.bookingId}`} className="text-[#287A50] hover:underline font-medium">{r.booking?.code}</Link> },
            { key: 'trigger', label: 'Trigger', render: (r) => <StatusBadge status={r.trigger} /> },
            { key: 'reason', label: 'Reason' },
            { key: 'priority', label: 'Priority Preserved', render: (r) => r.preservedPriority ? 'Yes' : 'No' },
            { key: 'rate', label: 'Rate Preserved', render: (r) => r.preservedRate ? 'Yes' : 'No' },
            { key: 'when', label: 'Logged (IST)', render: (r) => formatIST(r.createdAt) },
          ]}
          data={historyQ.data || []}
          emptyTitle="No rescheduling events recorded"
        />
      </ChartCard>

      <Modal open={wOpen} onClose={() => setWOpen(false)} title="Log Manual Weather Record" footer={<><Button variant="outline" onClick={() => setWOpen(false)}>Cancel</Button><Button onClick={() => addWeather.mutate()} disabled={!wForm.villageId}>Record</Button></>}>
        <div className="space-y-3">
          <Select label="Village *" value={wForm.villageId} onChange={(e) => setWForm({ ...wForm, villageId: e.target.value })}>
            <option value="">Select village...</option>
            {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Rainfall (mm)" type="number" step="0.5" value={wForm.rainfallMm} onChange={(e) => setWForm({ ...wForm, rainfallMm: e.target.value })} />
            <Input label="Threshold (mm)" type="number" step="1" value={wForm.thresholdMm} onChange={(e) => setWForm({ ...wForm, thresholdMm: e.target.value })} />
          </div>
          <Input label="Crop Type (optional)" value={wForm.cropType} onChange={(e) => setWForm({ ...wForm, cropType: e.target.value })} />
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={wForm.autoFlagBookings} onChange={(e) => setWForm({ ...wForm, autoFlagBookings: e.target.checked })} className="accent-[#287A50]" /> Auto-flag overlapping bookings & notify farmers</label>
        </div>
      </Modal>

      <Modal open={bOpen} onClose={() => setBOpen(false)} title="Report Equipment Breakdown / Maintenance Block" footer={<><Button variant="outline" onClick={() => setBOpen(false)}>Cancel</Button><Button variant="danger" onClick={() => addBreakdown.mutate()} disabled={!bForm.equipmentId || !bForm.description}>Block Equipment</Button></>}>
        <div className="space-y-3">
          <Select label="Equipment *" value={bForm.equipmentId} onChange={(e) => setBForm({ ...bForm, equipmentId: e.target.value })}>
            <option value="">Select machine...</option>
            {(eqQ.data || []).map((eq) => <option key={eq.id} value={eq.id}>{eq.code} — {eq.name}</option>)}
          </Select>
          <Select label="Event Type" value={bForm.eventType} onChange={(e) => setBForm({ ...bForm, eventType: e.target.value })}>
            <option value="BREAKDOWN">Breakdown</option>
            <option value="MAINTENANCE">Maintenance</option>
          </Select>
          <Input label="Blocked Until (IST) *" type="datetime-local" value={bForm.blockedUntil} onChange={(e) => setBForm({ ...bForm, blockedUntil: e.target.value })} />
          <Textarea label="Description *" value={bForm.description} onChange={(e) => setBForm({ ...bForm, description: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}

// 21. /follow-up-bookings (Linked Straw Reaper Bookings)
export function FollowUpBookingsPage() {
  const q = useQuery({ queryKey: ['follow-up-bookings'], queryFn: async () => (await api.get('/follow-up-bookings')).data.data.items });
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={q.refetch} />;
  return (
    <div>
      <PageHeader title="Linked Straw Reaper Follow-Up Bookings" subtitle="Auto-generated after verified Combine Harvester completion using actual harvested acres. Never invents unconfigured rates." />
      <DataTable
        columns={[
          { key: 'code', label: 'Link Ref', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
          { key: 'source', label: 'Harvest Booking', render: (r) => <Link to={`/bookings/${r.sourceBookingId}`} className="text-[#287A50] hover:underline">{r.sourceBooking?.code}</Link> },
          { key: 'child', label: 'Straw Reaper Booking', render: (r) => r.childBooking ? <Link to={`/bookings/${r.childBookingId}`} className="text-[#287A50] hover:underline">{r.childBooking.code}</Link> : '—' },
          { key: 'farmer', label: 'Farmer', render: (r) => r.sourceBooking?.farmer?.fullName },
          { key: 'acres', label: 'Actual Harvested Acres', render: (r) => `${Number(r.actualHarvestedAcres)} ac` },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { key: 'reason', label: 'Notes' },
        ]}
        data={q.data || []}
        emptyTitle="No linked follow-up bookings yet"
        emptyDescription="Complete a Combine Harvester booking via Ritesh's job completion event to automatically generate a linked Straw Reaper request."
      />
    </div>
  );
}

