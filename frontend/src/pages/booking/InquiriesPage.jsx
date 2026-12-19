import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, MessageSquare, ArrowRight, Eye, Archive, XCircle, CheckCircle2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  DataTable,
  Button,
  Input,
  Select,
  Textarea,
  SearchInput,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export default function InquiriesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const [filters, setFilters] = useState({ search: '', source: '', status: '', urgency: '' });
  const [showCreate, setShowCreate] = useState(false);
  const [selected, setSelected] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [form, setForm] = useState({
    source: 'PHONE_CALL',
    phone: '',
    callerName: '',
    villageId: '',
    requestedServiceId: '',
    cropType: 'Soybean',
    estimatedQuantity: '',
    measurementUnit: 'BIGHA',
    bookingType: 'INDIVIDUAL',
    urgency: 'NORMAL',
    preferredDateStart: '',
    notes: '',
  });

  const refQ = useQuery({
    queryKey: ['booking-reference'],
    queryFn: () => unwrap(api.get('/booking/reference')),
    staleTime: 60_000,
  });

  const inqQ = useQuery({
    queryKey: ['booking-inquiries', filters],
    queryFn: () => {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
      return unwrap(api.get('/booking/inquiries', { params }));
    },
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/inquiries', payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-inquiries'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      setShowCreate(false);
      setForm({ source: 'PHONE_CALL', phone: '', callerName: '', villageId: '', requestedServiceId: '', cropType: 'Soybean', estimatedQuantity: '', measurementUnit: 'BIGHA', bookingType: 'INDIVIDUAL', urgency: 'NORMAL', preferredDateStart: '', notes: '' });
      toast.success('Inquiry recorded');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const patchMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.patch(`/booking/inquiries/${id}`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-inquiries'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      toast.success('Inquiry updated');
      setSelected(null);
      setRejectReason('');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const followUpMut = useMutation({
    mutationFn: ({ id, note }) => unwrap(api.post(`/booking/inquiries/${id}/follow-ups`, { note })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-inquiries'] });
      setNoteText('');
      toast.success('Follow-up note added');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (inqQ.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (inqQ.error) return <ErrorState message={extractErrorMessage(inqQ.error)} onRetry={inqQ.refetch} />;

  const ref = refQ.data || { villages: [], services: [], crops: [] };
  const rows = inqQ.data || [];

  return (
    <div>
      <PageHeader
        title="Incoming Inquiries"
        subtitle="Unified intake for Phone, Missed Call, WhatsApp, Walk-In & Sarpanch group requests. Never auto-confirms bookings."
        actions={
          <Button icon={Plus} onClick={() => setShowCreate(true)}>
            Record Manual Inquiry
          </Button>
        }
      />

      {/* Filters */}
      <div className="mb-4 grid grid-cols-1 gap-3 rounded-card border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-4">
        <SearchInput
          value={filters.search}
          onChange={(v) => setFilters((f) => ({ ...f, search: v }))}
          placeholder="Search code, name, phone, notes..."
        />
        <Select
          value={filters.source}
          onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))}
          options={[
            { value: '', label: 'All Sources' },
            { value: 'PHONE_CALL', label: 'Phone Call' },
            { value: 'MISSED_CALL', label: 'Missed Call' },
            { value: 'WHATSAPP_TEXT', label: 'WhatsApp Text' },
            { value: 'WHATSAPP_VOICE', label: 'WhatsApp Voice' },
            { value: 'WALK_IN', label: 'Walk-In' },
            { value: 'VILLAGE_REP', label: 'Sarpanch / Group Rep' },
          ]}
        />
        <Select
          value={filters.status}
          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          options={[
            { value: '', label: 'All Stages' },
            { value: 'NEW', label: 'New' },
            { value: 'UNDER_REVIEW', label: 'Under Review' },
            { value: 'INFORMATION_REQUIRED', label: 'Info Required' },
            { value: 'READY_FOR_BOOKING', label: 'Ready for Booking' },
            { value: 'CONVERTED', label: 'Converted' },
            { value: 'REJECTED', label: 'Rejected' },
            { value: 'ARCHIVED', label: 'Archived' },
          ]}
        />
        <Select
          value={filters.urgency}
          onChange={(e) => setFilters((f) => ({ ...f, urgency: e.target.value }))}
          options={[
            { value: '', label: 'All Priorities' },
            { value: 'LOW', label: 'Low' },
            { value: 'NORMAL', label: 'Normal' },
            { value: 'HIGH', label: 'High' },
            { value: 'URGENT', label: 'Urgent' },
          ]}
        />
      </div>

      <DataTable
        data={rows}
        emptyTitle="No matching inquiries"
        emptyDescription="Click 'Record Manual Inquiry' to log a farmer requirement."
        columns={[
          {
            key: 'code',
            label: 'Inquiry',
            render: (r) => (
              <div>
                <div className="flex items-center gap-1.5 font-semibold text-ink">
                  {!r.is_read && <span className="h-2 w-2 rounded-full bg-info" title="Unread" />}
                  <span>{r.code}</span>
                </div>
                <div className="flex items-center gap-1 text-[11px] text-muted">
                  <span>{humanizeEnum(r.source)}</span>
                  {r.is_simulated && <span className="rounded bg-[#fef3c7] px-1 text-[10px] font-semibold text-warning">SIM</span>}
                  {r.provider === 'MANUAL' && <span className="rounded bg-secondary px-1 text-[10px] text-ink">MANUAL</span>}
                </div>
              </div>
            ),
          },
          {
            key: 'caller',
            label: 'Farmer / Caller',
            render: (r) => (
              <div>
                <div className="font-medium text-ink">{r.farmer_name || r.caller_name || 'Unknown Caller'}</div>
                <div className="text-[12px] text-muted">{r.phone} · {r.village_name || '—'}</div>
              </div>
            ),
          },
          {
            key: 'req',
            label: 'Requirement',
            render: (r) => (
              <div className="text-[12px]">
                <div className="font-medium text-ink">{r.service_name || 'Not specified'}</div>
                <div className="text-muted">
                  {r.crop_type || '—'} {r.estimated_quantity ? `· ${r.estimated_quantity} ${r.measurement_unit || 'acres'}` : ''}
                </div>
              </div>
            ),
          },
          { key: 'urgency', label: 'Urgency', render: (r) => <StatusBadge status={r.urgency === 'URGENT' ? 'CRITICAL' : r.urgency === 'HIGH' ? 'HIGH' : 'ACTIVE'} label={r.urgency} /> },
          { key: 'lifecycle_stage', label: 'Stage', render: (r) => <StatusBadge status={r.lifecycle_stage || r.status} /> },
          { key: 'received_at', label: 'Received (IST)', render: (r) => formatDateTimeIST(r.received_at) },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex justify-end gap-1.5">
                <Button variant="outline" size="sm" icon={Eye} onClick={() => { setSelected(r); if (!r.is_read) patchMut.mutate({ id: r.id, payload: { isRead: true } }); }}>
                  Manage
                </Button>
                {r.lifecycle_stage !== 'CONVERTED' && (
                  <Button
                    size="sm"
                    icon={ArrowRight}
                    onClick={() => navigate(`/booking/${r.booking_type === 'BULK' ? 'bulk' : 'new'}?inquiryId=${r.id}&farmerId=${r.farmer_id || ''}&serviceId=${r.requested_service_id || ''}`)}
                  >
                    Convert
                  </Button>
                )}
              </div>
            ),
          },
        ]}
      />

      {/* Manual Create Modal */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Record Manual Inquiry" size="lg">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMut.mutate({
              ...form,
              villageId: form.villageId || null,
              requestedServiceId: form.requestedServiceId || null,
              estimatedQuantity: form.estimatedQuantity ? Number(form.estimatedQuantity) : null,
              preferredDateStart: form.preferredDateStart || null,
            });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select
              label="Channel / Source"
              value={form.source}
              onChange={(e) => setForm({ ...form, source: e.target.value })}
              options={[
                { value: 'PHONE_CALL', label: 'Phone Call' },
                { value: 'MISSED_CALL', label: 'Missed Call' },
                { value: 'WHATSAPP_TEXT', label: 'WhatsApp Text' },
                { value: 'WHATSAPP_VOICE', label: 'WhatsApp Voice Note' },
                { value: 'WALK_IN', label: 'Walk-In Customer' },
                { value: 'VILLAGE_REP', label: 'Sarpanch / Group Rep' },
              ]}
            />
            <Input label="Mobile Number *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required placeholder="9826XXXXXX" />
            <Input label="Caller / Farmer Name" value={form.callerName} onChange={(e) => setForm({ ...form, callerName: e.target.value })} placeholder="Auto-matches returning farmer" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select
              label="Village"
              value={form.villageId}
              onChange={(e) => setForm({ ...form, villageId: e.target.value })}
              options={[{ value: '', label: 'Select village...' }, ...ref.villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]}
            />
            <Select
              label="Requested Service"
              value={form.requestedServiceId}
              onChange={(e) => setForm({ ...form, requestedServiceId: e.target.value })}
              options={[{ value: '', label: 'Select service...' }, ...ref.services.map((s) => ({ value: s.id, label: s.name }))]}
            />
            <Select
              label="Crop"
              value={form.cropType}
              onChange={(e) => setForm({ ...form, cropType: e.target.value })}
              options={[{ value: '', label: 'Select crop...' }, ...ref.crops.map((c) => ({ value: c.name, label: c.name }))]}
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Input label="Area / Qty" type="number" step="0.1" value={form.estimatedQuantity} onChange={(e) => setForm({ ...form, estimatedQuantity: e.target.value })} />
            <Select label="Unit" value={form.measurementUnit} onChange={(e) => setForm({ ...form, measurementUnit: e.target.value })} options={[{ value: 'BIGHA', label: 'Bigha' }, { value: 'ACRE', label: 'Acre' }, { value: 'HOUR', label: 'Hours' }, { value: 'DAY', label: 'Days' }]} />
            <Select label="Booking Type" value={form.bookingType} onChange={(e) => setForm({ ...form, bookingType: e.target.value })} options={[{ value: 'INDIVIDUAL', label: 'Individual' }, { value: 'BULK', label: 'Bulk / Group' }]} />
            <Select label="Urgency" value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })} options={[{ value: 'LOW', label: 'Low' }, { value: 'NORMAL', label: 'Normal' }, { value: 'HIGH', label: 'High' }, { value: 'URGENT', label: 'Urgent' }]} />
          </div>
          <Input label="Preferred Date" type="datetime-local" value={form.preferredDateStart} onChange={(e) => setForm({ ...form, preferredDateStart: e.target.value })} />
          <Textarea label="Requirement / Message Description" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={3} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" type="button" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button type="submit" loading={createMut.isPending}>Save Inquiry</Button>
          </div>
        </form>
      </Modal>

      {/* Manage Inquiry Modal */}
      <Modal open={Boolean(selected)} onClose={() => setSelected(null)} title={`Manage Inquiry — ${selected?.code || ''}`} size="lg">
        {selected && (
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-app-bg p-3 text-[13px]">
              <div><strong>Caller:</strong> {selected.farmer_name || selected.caller_name || 'Unknown'} ({selected.phone})</div>
              <div><strong>Source:</strong> {humanizeEnum(selected.source)} · <strong>Village:</strong> {selected.village_name || '—'}</div>
              <div className="mt-1 text-muted">{selected.notes || 'No notes recorded.'}</div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" icon={CheckCircle2} onClick={() => patchMut.mutate({ id: selected.id, payload: { lifecycleStage: 'UNDER_REVIEW' } })}>
                Mark Under Review
              </Button>
              <Button size="sm" variant="outline" onClick={() => patchMut.mutate({ id: selected.id, payload: { lifecycleStage: 'INFORMATION_REQUIRED' } })}>
                Request Missing Info
              </Button>
              <Button size="sm" onClick={() => patchMut.mutate({ id: selected.id, payload: { lifecycleStage: 'READY_FOR_BOOKING' } })}>
                Ready for Booking
              </Button>
              <Button size="sm" variant="outline" icon={Archive} onClick={() => patchMut.mutate({ id: selected.id, payload: { lifecycleStage: 'ARCHIVED' } })}>
                Archive
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <Input label="Add Follow-Up Note" value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="Called farmer, confirmed 12 bigha black soil..." />
              </div>
              <div className="flex items-end">
                <Button variant="outline" icon={MessageSquare} disabled={!noteText.trim()} onClick={() => followUpMut.mutate({ id: selected.id, note: noteText })} loading={followUpMut.isPending}>
                  Add Note
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-border pt-3 sm:grid-cols-4">
              <div className="sm:col-span-3">
                <Input label="Reject with Reason" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="Outside service area / duplicate..." />
              </div>
              <div className="flex items-end">
                <Button variant="danger" icon={XCircle} disabled={!rejectReason.trim()} onClick={() => patchMut.mutate({ id: selected.id, payload: { lifecycleStage: 'REJECTED', rejectionReason: rejectReason } })}>
                  Reject
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
