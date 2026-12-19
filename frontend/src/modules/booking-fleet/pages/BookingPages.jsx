import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams, Link } from 'react-router-dom';
import { Plus, CheckCircle2, XCircle, RefreshCw, Sparkles, Clock } from 'lucide-react';
import { api, formatIST, formatINR, toLocalDateTimeInput } from '../../../lib/api.js';
import {
  PageHeader, DataTable, Pagination, SearchInput, FilterBar, Button, Input, Select,
  Textarea, Modal, ConfirmDialog, StatusBadge, LoadingSkeleton, ErrorState, ChartCard, useToast,
} from '../../../adapters/shared-ui/index.js';

// 11. /bookings
export function BookingsListPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  const q = useQuery({
    queryKey: ['bookings', search, status, page],
    queryFn: async () => (await api.get('/bookings', { params: { search: search || undefined, status: status || undefined, page, limit: 15 } })).data.data,
  });

  return (
    <div>
      <PageHeader
        title="Bookings"
        subtitle="Manage direct, inquiry-based, group-child and follow-up bookings (no invoices created on confirmation)."
        actions={<Button onClick={() => navigate('/bookings/create')}><Plus className="w-4 h-4" /> New Booking</Button>}
      />
      <FilterBar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search ref, farmer or phone..." className="w-full sm:w-72" />
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-full sm:w-52">
          <option value="">All Statuses</option>
          {['PENDING', 'WAITLISTED', 'CONFIRMED', 'IN_PROGRESS', 'RESCHEDULE_REQUIRED', 'COMPLETED', 'CANCELLED'].map((s) => (
            <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>
          ))}
        </Select>
      </FilterBar>

      {q.isLoading ? <LoadingSkeleton /> : q.isError ? (
        <ErrorState message={q.error.message} onRetry={q.refetch} />
      ) : (
        <>
          <DataTable
            onRowClick={(r) => navigate(`/bookings/${r.id}`)}
            columns={[
              { key: 'code', label: 'Booking Ref', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
              { key: 'farmer', label: 'Farmer', render: (r) => r.farmer?.fullName },
              { key: 'village', label: 'Village', render: (r) => r.field?.village?.name },
              { key: 'service', label: 'Service', render: (r) => r.service?.name },
              { key: 'qty', label: 'Est. Qty', render: (r) => Number(r.estimatedQuantity) },
              { key: 'start', label: 'Start (IST)', render: (r) => formatIST(r.requestedStart) },
              { key: 'rate', label: 'Snapshot Rate', render: (r) => r.rateSnapshot ? formatINR(r.rateSnapshot.appliedRate) : 'Pending' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
            data={q.data?.items || []}
          />
          <Pagination page={q.data?.pagination?.page} totalPages={q.data?.pagination?.totalPages} total={q.data?.pagination?.total} onPageChange={setPage} />
        </>
      )}
    </div>
  );
}

// 12. /bookings/create
export function CreateBookingPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { showToast } = useToast();
  const defaultStart = toLocalDateTimeInput(new Date(Date.now() + 2 * 3600 * 1000));
  const [form, setForm] = useState({
    farmerId: params.get('farmerId') || '',
    fieldId: '',
    serviceId: '',
    estimatedQuantity: '3',
    requestedStart: defaultStart,
    autoConfirm: true,
    fallbackToWaitlist: true,
    notes: '',
  });
  const [preview, setPreview] = useState(null);

  const farmersQ = useQuery({ queryKey: ['farmers-mini'], queryFn: async () => (await api.get('/farmers', { params: { limit: 100 } })).data.data.items });
  const servicesQ = useQuery({ queryKey: ['rental-services'], queryFn: async () => (await api.get('/rental-services')).data.data.items });
  const fieldsQ = useQuery({
    queryKey: ['fields-farmer', form.farmerId],
    queryFn: async () => (await api.get('/fields', { params: { farmerId: form.farmerId } })).data.data.items,
    enabled: Boolean(form.farmerId),
  });

  const checkAvail = useMutation({
    mutationFn: async () => {
      const start = new Date(form.requestedStart);
      const end = new Date(start.getTime() + 3 * 3600 * 1000);
      return (await api.post('/scheduling/check-availability', {
        serviceId: form.serviceId,
        fieldId: form.fieldId,
        requestedStart: start.toISOString(),
        requestedEnd: end.toISOString(),
      })).data.data;
    },
    onSuccess: (d) => setPreview(d),
    onError: (e) => showToast(e.message, 'error'),
  });

  const createMut = useMutation({
    mutationFn: async () => (await api.post('/bookings', {
      ...form,
      requestedStart: new Date(form.requestedStart).toISOString(),
    })).data.data,
    onSuccess: (d) => {
      showToast(d.booking.status === 'CONFIRMED' ? 'Booking confirmed atomically!' : `Booking created with status ${d.booking.status}`);
      navigate(`/bookings/${d.booking.id}`);
    },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader title="Create New Booking" subtitle="Multi-resource scheduling validates compatible machinery, operator skills, shifts, leaves, breakdowns and travel buffers." />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white border border-[#E2E8E0] rounded-[12px] p-[20px] space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Select label="Farmer *" value={form.farmerId} onChange={(e) => setForm({ ...form, farmerId: e.target.value, fieldId: '' })}>
              <option value="">Select farmer...</option>
              {(farmersQ.data || []).map((f) => <option key={f.id} value={f.id}>{f.fullName} ({f.code})</option>)}
            </Select>
            <Select label="Registered Field (Reusable) *" value={form.fieldId} onChange={(e) => setForm({ ...form, fieldId: e.target.value })}>
              <option value="">Select field...</option>
              {(fieldsQ.data || []).map((fl) => <option key={fl.id} value={fl.id}>{fl.name} — {Number(fl.standardizedAcres)} ac ({fl.village?.name})</option>)}
            </Select>
            <Select label="Rental Service *" value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value })}>
              <option value="">Select service...</option>
              {(servicesQ.data || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.isRateConfigured ? `${formatINR(s.standardRate)}/${s.billingUnit.replace('PER_', '').toLowerCase()}` : 'Rate not configured'})
                </option>
              ))}
            </Select>
            <Input label="Estimated Quantity (hours / acres / days) *" type="number" step="0.1" value={form.estimatedQuantity} onChange={(e) => setForm({ ...form, estimatedQuantity: e.target.value })} />
            <Input label="Requested Start (IST) *" type="datetime-local" value={form.requestedStart} onChange={(e) => setForm({ ...form, requestedStart: e.target.value })} />
          </div>
          <Textarea label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          <div className="flex flex-wrap items-center gap-6 text-[13.5px]">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.autoConfirm} onChange={(e) => setForm({ ...form, autoConfirm: e.target.checked })} className="accent-[#287A50]" />
              Attempt atomic confirmation immediately
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={form.fallbackToWaitlist} onChange={(e) => setForm({ ...form, fallbackToWaitlist: e.target.checked })} className="accent-[#287A50]" />
              Waitlist automatically if resources conflict
            </label>
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            <Button variant="secondary" onClick={() => checkAvail.mutate()} disabled={!form.serviceId || !form.fieldId || checkAvail.isPending}>
              <Sparkles className="w-4 h-4" /> Preview Availability
            </Button>
            <Button onClick={() => createMut.mutate()} disabled={!form.farmerId || !form.fieldId || !form.serviceId || createMut.isPending}>
              {createMut.isPending ? 'Scheduling...' : 'Submit Booking'}
            </Button>
          </div>
        </div>

        <ChartCard title="Availability Preview" subtitle="Preview does NOT reserve resources">
          {!preview ? (
            <p className="text-[13px] text-[#64748B]">Click "Preview Availability" to inspect compatible equipment, operator, and travel buffer checks.</p>
          ) : preview.available ? (
            <div className="space-y-3 text-[13.5px]">
              <StatusBadge status="AVAILABLE" label="All resources feasible" />
              <div><strong>Equipment:</strong> {(preview.equipment || []).map((e) => e.code).join(', ') || 'None required'}</div>
              <div><strong>Operator:</strong> {preview.operator ? `${preview.operator.code} (${preview.operator.name})` : 'None required'}</div>
              <div><strong>Travel buffer:</strong> {preview.travelBeforeMinutes}m pre / {preview.travelAfterMinutes}m post {preview.travelUsedFallback && <span className="text-[#D97706]">(fallback)</span>}</div>
              <div><strong>Setup time:</strong> {preview.setupMinutes}m</div>
            </div>
          ) : (
            <div className="space-y-3 text-[13px]">
              <StatusBadge status="BREAKDOWN" label="Conflict detected" />
              <ul className="list-disc pl-4 text-[#DC2626] space-y-1">
                {(preview.conflicts || []).map((c, i) => <li key={i}>{c}</li>)}
              </ul>
              {(preview.alternatives || []).length > 0 && (
                <div className="pt-2 border-t border-[#E2E8E0]">
                  <div className="font-semibold mb-1.5 text-[#172B22]">Alternative Slots:</div>
                  <div className="space-y-1.5">
                    {preview.alternatives.map((slot, i) => (
                      <button
                        key={i}
                        onClick={() => setForm({ ...form, requestedStart: toLocalDateTimeInput(new Date(slot.start)) })}
                        className="w-full text-left p-2 rounded-[8px] border border-[#E2E8E0] hover:bg-[#DCE8D8]/50 flex items-center justify-between cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5 text-[#287A50]" />{formatIST(slot.start)}</span>
                        <span className="text-[11px] text-[#64748B]">{slot.equipmentCodes.join('+')}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

// 13. /bookings/:id
export function BookingDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [reschedOpen, setReschedOpen] = useState(false);
  const [newStart, setNewStart] = useState(toLocalDateTimeInput(new Date(Date.now() + 24 * 3600 * 1000)));
  const [reason, setReason] = useState('');

  const q = useQuery({ queryKey: ['booking', id], queryFn: async () => (await api.get(`/bookings/${id}`)).data.data });

  const confirmMut = useMutation({
    mutationFn: () => api.post(`/bookings/${id}/confirm`),
    onSuccess: () => { showToast('Booking confirmed atomically'); qc.invalidateQueries({ queryKey: ['booking', id] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const cancelMut = useMutation({
    mutationFn: () => api.post(`/bookings/${id}/cancel`, { reason: 'Cancelled via UI' }),
    onSuccess: () => { showToast('Booking cancelled and allocations released'); setCancelOpen(false); qc.invalidateQueries({ queryKey: ['booking', id] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const reschedMut = useMutation({
    mutationFn: () => api.post(`/bookings/${id}/reschedule`, { newStart: new Date(newStart).toISOString(), reason: reason || 'Manual reschedule' }),
    onSuccess: () => { showToast('Booking rescheduled (queue priority & pricing preserved)'); setReschedOpen(false); qc.invalidateQueries({ queryKey: ['booking', id] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const completeSimMut = useMutation({
    mutationFn: () => api.post('/bookings/events/job-completed', {
      bookingId: id,
      completionEventId: `sim-evt-${id}-${Date.now()}`,
      actualAcres: Number(q.data?.estimatedQuantity || 1),
      actualHours: 2.5,
    }),
    onSuccess: (res) => {
      showToast(res.data.data.linkedBooking ? 'Job completed + linked Straw Reaper request created!' : 'Job completion processed!');
      qc.invalidateQueries({ queryKey: ['booking', id] });
    },
    onError: (e) => showToast(e.message, 'error'),
  });

  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={q.refetch} />;
  const b = q.data;

  return (
    <div>
      <PageHeader
        title={`Booking ${b.code}`}
        subtitle={`${b.service?.name} · ${b.farmer?.fullName} (${b.field?.village?.name})`}
        actions={
          <>
            {['PENDING', 'WAITLISTED', 'RESCHEDULE_REQUIRED'].includes(b.status) && (
              <Button onClick={() => confirmMut.mutate()} disabled={confirmMut.isPending}>
                <CheckCircle2 className="w-4 h-4" /> Confirm Booking
              </Button>
            )}
            {!['COMPLETED', 'CANCELLED'].includes(b.status) && (
              <>
                <Button variant="secondary" onClick={() => setReschedOpen(true)}><RefreshCw className="w-4 h-4" /> Reschedule</Button>
                <Button variant="danger" onClick={() => setCancelOpen(true)}><XCircle className="w-4 h-4" /> Cancel</Button>
              </>
            )}
            {b.status === 'CONFIRMED' && b.jobHandoff && (
              <Button variant="outline" onClick={() => completeSimMut.mutate()} disabled={completeSimMut.isPending}>
                Simulate Job Completed (Ritesh)
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <ChartCard title="Booking Summary">
          <div className="space-y-2.5 text-[14px]">
            <div className="flex justify-between"><span className="text-[#64748B]">Status</span><StatusBadge status={b.status} /></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Type</span><span>{b.bookingType}</span></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Farmer</span><Link to={`/farmers/${b.farmer?.id}`} className="text-[#287A50] hover:underline">{b.farmer?.fullName}</Link></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Field</span><span>{b.field?.name} ({Number(b.field?.standardizedAcres)} ac)</span></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Start (IST)</span><span>{formatIST(b.requestedStart)}</span></div>
            <div className="flex justify-between"><span className="text-[#64748B]">End (IST)</span><span>{formatIST(b.requestedEnd)}</span></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Travel Buffers</span><span>{b.travelBeforeMinutes}m pre / {b.travelAfterMinutes}m post</span></div>
          </div>
        </ChartCard>

        <ChartCard title="Rate Snapshot (Immutable)" subtitle="No invoice created at confirmation">
          {b.rateSnapshot ? (
            <div className="space-y-2 text-[14px]">
              <div className="flex justify-between"><span className="text-[#64748B]">Source</span><StatusBadge status="CONFIRMED" label={b.rateSnapshot.rateSource} /></div>
              <div className="flex justify-between"><span className="text-[#64748B]">Applied Rate</span><span className="font-semibold">{formatINR(b.rateSnapshot.appliedRate)}</span></div>
              <div className="flex justify-between"><span className="text-[#64748B]">Est. Amount</span><span className="font-semibold text-[#287A50]">{formatINR(b.rateSnapshot.estimatedAmount)}</span></div>
              <div className="flex justify-between"><span className="text-[#64748B]">Includes Operator</span><span>{b.rateSnapshot.includesOperator ? 'Yes' : 'No'}</span></div>
              <div className="flex justify-between"><span className="text-[#64748B]">Includes Fuel</span><span>{b.rateSnapshot.includesFuel ? 'Yes' : 'No'}</span></div>
            </div>
          ) : (
            <p className="text-[13px] text-[#64748B]">Rate snapshot will be captured upon booking confirmation.</p>
          )}
        </ChartCard>

        <ChartCard title="Ritesh Job Handoff">
          {b.jobHandoff ? (
            <div className="space-y-2 text-[13.5px]">
              <div className="flex justify-between"><span className="text-[#64748B]">Job Code</span><span className="font-medium">{b.jobHandoff.jobCode}</span></div>
              <div className="flex justify-between"><span className="text-[#64748B]">Status</span><StatusBadge status={b.jobHandoff.status} /></div>
              {b.jobHandoff.actualAcres && <div className="flex justify-between"><span className="text-[#64748B]">Actual Acres</span><span>{Number(b.jobHandoff.actualAcres)}</span></div>}
              <p className="text-[12px] text-[#64748B] pt-1">Access: {b.jobHandoff.accessInstructions || 'None specified'}</p>
            </div>
          ) : (
            <p className="text-[13px] text-[#64748B]">Created automatically when the booking is confirmed.</p>
          )}
        </ChartCard>
      </div>

      <ChartCard title="Resource Allocations (PostgreSQL Concurrency Layer)">
        <DataTable
          columns={[
            { key: 'type', label: 'Type', render: (r) => r.resourceType },
            { key: 'label', label: 'Resource', render: (r) => r.resourceLabel || r.resourceId },
            { key: 'allocType', label: 'Allocation', render: (r) => r.allocationType },
            { key: 'start', label: 'Start (incl. buffer)', render: (r) => formatIST(r.startTime) },
            { key: 'end', label: 'End (incl. buffer)', render: (r) => formatIST(r.endTime) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
          data={b.allocations || []}
          emptyTitle="No resource allocations yet"
        />
      </ChartCard>

      <ConfirmDialog open={cancelOpen} onClose={() => setCancelOpen(false)} onConfirm={() => cancelMut.mutate()} loading={cancelMut.isPending} title="Cancel Booking" message={`Cancel ${b.code} and release all active resource allocations?`} confirmLabel="Cancel Booking" />

      <Modal open={reschedOpen} onClose={() => setReschedOpen(false)} title="Reschedule Booking" footer={<><Button variant="outline" onClick={() => setReschedOpen(false)}>Close</Button><Button onClick={() => reschedMut.mutate()} disabled={reschedMut.isPending}>Confirm Reschedule</Button></>}>
        <div className="space-y-3">
          <Input label="New Start Time (IST)" type="datetime-local" value={newStart} onChange={(e) => setNewStart(e.target.value)} />
          <Textarea label="Reason *" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Weather, breakdown or customer request..." />
          <p className="text-[12px] text-[#287A50]">Original queue priority and confirmed rate snapshot will be preserved automatically.</p>
        </div>
      </Modal>
    </div>
  );
}

