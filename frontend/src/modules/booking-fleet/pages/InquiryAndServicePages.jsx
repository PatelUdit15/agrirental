import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { Plus, PhoneCall, ArrowRight, Settings2 } from 'lucide-react';
import { api, formatIST, formatINR, toLocalDateTimeInput } from '../../../lib/api.js';
import {
  PageHeader, DataTable, Pagination, SearchInput, FilterBar, Button, Input, Select,
  Textarea, Modal, StatusBadge, LoadingSkeleton, ErrorState, ChartCard, useToast,
} from '../../../adapters/shared-ui/index.js';

// 7. /inquiries
export function InquiriesPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ source: 'MISSED_CALL', phone: '', callerName: '', requestedServiceId: '', cropType: '', notes: '', voiceNoteReference: '' });

  const inquiriesQ = useQuery({
    queryKey: ['inquiries', search, source, status, page],
    queryFn: async () => (await api.get('/inquiries', { params: { search: search || undefined, source: source || undefined, status: status || undefined, page, limit: 15 } })).data.data,
  });
  const servicesQ = useQuery({ queryKey: ['rental-services'], queryFn: async () => (await api.get('/rental-services')).data.data.items });

  const createMut = useMutation({
    mutationFn: (p) => api.post('/inquiries', { ...p, requestedServiceId: p.requestedServiceId || null }),
    onSuccess: () => {
      showToast('Inquiry logged');
      setOpen(false);
      setForm({ source: 'MISSED_CALL', phone: '', callerName: '', requestedServiceId: '', cropType: '', notes: '', voiceNoteReference: '' });
      qc.invalidateQueries({ queryKey: ['inquiries'] });
    },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader
        title="Inquiry Management"
        subtitle="Record phone calls, missed calls, WhatsApp text/voice notes, walk-ins and rep requests."
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Log Inquiry</Button>}
      />
      <FilterBar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search phone, caller or code..." className="w-full sm:w-64" />
        <Select value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} className="w-full sm:w-44">
          <option value="">All Sources</option>
          <option value="MISSED_CALL">Missed Call</option>
          <option value="PHONE_CALL">Phone Call</option>
          <option value="WHATSAPP_TEXT">WhatsApp Text</option>
          <option value="WHATSAPP_VOICE">WhatsApp Voice</option>
          <option value="WALK_IN">Walk-In</option>
          <option value="VILLAGE_REP">Village Rep</option>
        </Select>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="w-full sm:w-44">
          <option value="">All Statuses</option>
          <option value="NEW">New</option>
          <option value="FOLLOW_UP">Follow Up</option>
          <option value="CONVERTED">Converted</option>
          <option value="CLOSED">Closed</option>
        </Select>
      </FilterBar>

      {inquiriesQ.isLoading ? <LoadingSkeleton /> : inquiriesQ.isError ? (
        <ErrorState message={inquiriesQ.error.message} onRetry={inquiriesQ.refetch} />
      ) : (
        <>
          <DataTable
            onRowClick={(r) => navigate(`/inquiries/${r.id}`)}
            columns={[
              { key: 'code', label: 'Ref', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
              { key: 'source', label: 'Source', render: (r) => <StatusBadge status={r.source} /> },
              { key: 'phone', label: 'Phone' },
              { key: 'caller', label: 'Farmer / Caller', render: (r) => r.farmer?.fullName || r.callerName || 'Unidentified' },
              { key: 'service', label: 'Service', render: (r) => r.requestedService?.name || '—' },
              { key: 'receivedAt', label: 'Received (IST)', render: (r) => formatIST(r.receivedAt) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
            data={inquiriesQ.data?.items || []}
            emptyTitle="No inquiries found"
          />
          <Pagination
            page={inquiriesQ.data?.pagination?.page}
            totalPages={inquiriesQ.data?.pagination?.totalPages}
            total={inquiriesQ.data?.pagination?.total}
            onPageChange={setPage}
          />
        </>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Log Inquiry / Missed Call" footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => createMut.mutate(form)} disabled={!form.phone || createMut.isPending}>Save Inquiry</Button></>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select label="Source *" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
            <option value="MISSED_CALL">Missed Call (phone + timestamp only OK)</option>
            <option value="PHONE_CALL">Phone Call</option>
            <option value="WHATSAPP_TEXT">WhatsApp Text</option>
            <option value="WHATSAPP_VOICE">WhatsApp Voice Note</option>
            <option value="WALK_IN">Walk-In</option>
            <option value="VILLAGE_REP">Village Representative</option>
          </Select>
          <Input label="Phone Number *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Input label="Caller Name" value={form.callerName} onChange={(e) => setForm({ ...form, callerName: e.target.value })} />
          <Select label="Requested Service" value={form.requestedServiceId} onChange={(e) => setForm({ ...form, requestedServiceId: e.target.value })}>
            <option value="">Optional...</option>
            {(servicesQ.data || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Input label="Crop Type" value={form.cropType} onChange={(e) => setForm({ ...form, cropType: e.target.value })} />
          <Input label="Voice Note Ref (optional)" value={form.voiceNoteReference} onChange={(e) => setForm({ ...form, voiceNoteReference: e.target.value })} />
          <div className="sm:col-span-2">
            <Textarea label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
      </Modal>
    </div>
  );
}

// 8. /inquiries/:id
export function InquiryDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [fuNote, setFuNote] = useState('');
  const [convertOpen, setConvertOpen] = useState(false);
  const [cForm, setCForm] = useState({ farmerId: '', fieldId: '', serviceId: '', estimatedQuantity: '3', requestedStart: toLocalDateTimeInput(new Date(Date.now() + 24 * 3600 * 1000)) });

  const inquiryQ = useQuery({ queryKey: ['inquiry', id], queryFn: async () => (await api.get(`/inquiries/${id}`)).data.data });
  const farmersQ = useQuery({ queryKey: ['farmers-mini'], queryFn: async () => (await api.get('/farmers', { params: { limit: 100 } })).data.data.items });
  const servicesQ = useQuery({ queryKey: ['rental-services'], queryFn: async () => (await api.get('/rental-services')).data.data.items });
  const fieldsQ = useQuery({
    queryKey: ['fields-for-farmer', cForm.farmerId],
    queryFn: async () => (await api.get('/fields', { params: { farmerId: cForm.farmerId } })).data.data.items,
    enabled: Boolean(cForm.farmerId),
  });

  const addFollowUp = useMutation({
    mutationFn: () => api.post(`/inquiries/${id}/follow-ups`, { note: fuNote, status: 'FOLLOW_UP' }),
    onSuccess: () => { showToast('Follow-up logged'); setFuNote(''); qc.invalidateQueries({ queryKey: ['inquiry', id] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  const convertMut = useMutation({
    mutationFn: () => api.post(`/inquiries/${id}/convert`, { ...cForm, requestedStart: new Date(cForm.requestedStart).toISOString(), autoConfirm: false }),
    onSuccess: (res) => {
      showToast('Inquiry converted to booking (duplicate conversion locked)');
      setConvertOpen(false);
      navigate(`/bookings/${res.data.data.booking.id}`);
    },
    onError: (e) => showToast(e.message, 'error'),
  });

  if (inquiryQ.isLoading) return <LoadingSkeleton />;
  if (inquiryQ.isError) return <ErrorState message={inquiryQ.error.message} onRetry={inquiryQ.refetch} />;
  const inq = inquiryQ.data;

  return (
    <div>
      <PageHeader
        title={`Inquiry ${inq.code}`}
        subtitle={`${inq.phone} · Received ${formatIST(inq.receivedAt)}`}
        actions={
          inq.convertedBookingId ? (
            <Button variant="secondary" onClick={() => navigate(`/bookings/${inq.convertedBookingId}`)}>
              View Converted Booking <ArrowRight className="w-4 h-4" />
            </Button>
          ) : (
            <Button onClick={() => {
              setCForm((prev) => ({
                ...prev,
                farmerId: inq.farmerId || '',
                fieldId: inq.fieldId || '',
                serviceId: inq.requestedServiceId || '',
                estimatedQuantity: inq.estimatedQuantity ? String(inq.estimatedQuantity) : '3',
              }));
              setConvertOpen(true);
            }}>
              <PhoneCall className="w-4 h-4" /> Convert to Booking
            </Button>
          )
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <ChartCard title="Inquiry Details">
          <div className="space-y-2.5 text-[14px]">
            <div className="flex justify-between"><span className="text-[#64748B]">Source</span><StatusBadge status={inq.source} /></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Status</span><StatusBadge status={inq.status} /></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Farmer</span><span>{inq.farmer?.fullName || inq.callerName || 'Unlinked'}</span></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Service</span><span>{inq.requestedService?.name || '—'}</span></div>
            <div className="flex justify-between"><span className="text-[#64748B]">Crop</span><span>{inq.cropType || '—'}</span></div>
            {inq.voiceNoteReference && <div className="text-[12px] bg-[#DCE8D8]/50 p-2 rounded-[8px]">Voice note ref: {inq.voiceNoteReference}</div>}
            <div className="pt-2 border-t border-[#E2E8E0] text-[#64748B] text-[13px]">{inq.notes || 'No notes recorded.'}</div>
          </div>
        </ChartCard>

        <div className="lg:col-span-2">
          <ChartCard title="Follow-Up Timeline">
            <div className="flex gap-2 mb-4">
              <Input value={fuNote} onChange={(e) => setFuNote(e.target.value)} placeholder="Record callback outcome or note..." />
              <Button onClick={() => addFollowUp.mutate()} disabled={!fuNote.trim()}>Add Note</Button>
            </div>
            <div className="space-y-2">
              {(inq.followUps || []).map((f) => (
                <div key={f.id} className="p-3 rounded-[8px] border border-[#E2E8E0] bg-[#F6F8F4]/60">
                  <div className="text-[13.5px] text-[#172B22]">{f.note}</div>
                  <div className="text-[12px] text-[#64748B] mt-1">{formatIST(f.contactedAt)}</div>
                </div>
              ))}
              {(!inq.followUps || inq.followUps.length === 0) && <p className="text-[13px] text-[#64748B]">No follow-ups recorded yet.</p>}
            </div>
          </ChartCard>
        </div>
      </div>

      <Modal open={convertOpen} onClose={() => setConvertOpen(false)} title="Convert Inquiry to Booking" footer={<><Button variant="outline" onClick={() => setConvertOpen(false)}>Cancel</Button><Button onClick={() => convertMut.mutate()} disabled={!cForm.farmerId || !cForm.fieldId || !cForm.serviceId}>Create Booking</Button></>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select label="Farmer *" value={cForm.farmerId} onChange={(e) => setCForm({ ...cForm, farmerId: e.target.value, fieldId: '' })}>
            <option value="">Select farmer...</option>
            {(farmersQ.data || []).map((f) => <option key={f.id} value={f.id}>{f.fullName} ({f.phone})</option>)}
          </Select>
          <Select label="Field *" value={cForm.fieldId} onChange={(e) => setCForm({ ...cForm, fieldId: e.target.value })}>
            <option value="">Select field...</option>
            {(fieldsQ.data || []).map((fl) => <option key={fl.id} value={fl.id}>{fl.name} ({Number(fl.standardizedAcres)} ac)</option>)}
          </Select>
          <Select label="Service *" value={cForm.serviceId} onChange={(e) => setCForm({ ...cForm, serviceId: e.target.value })}>
            <option value="">Select service...</option>
            {(servicesQ.data || []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Input label="Est. Quantity *" type="number" step="0.1" value={cForm.estimatedQuantity} onChange={(e) => setCForm({ ...cForm, estimatedQuantity: e.target.value })} />
          <div className="sm:col-span-2">
            <Input label="Requested Start *" type="datetime-local" value={cForm.requestedStart} onChange={(e) => setCForm({ ...cForm, requestedStart: e.target.value })} />
          </div>
        </div>
      </Modal>
    </div>
  );
}

// 9. /rental-services
export function RentalServicesPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [editing, setEditing] = useState(null);
  const [rateVal, setRateVal] = useState('');

  const q = useQuery({ queryKey: ['rental-services'], queryFn: async () => (await api.get('/rental-services')).data.data.items });

  const saveRate = useMutation({
    mutationFn: () => api.put(`/rental-services/${editing.id}/rate`, { standardRate: rateVal }),
    onSuccess: () => { showToast('Service rate updated (existing confirmed snapshots preserved)'); setEditing(null); qc.invalidateQueries({ queryKey: ['rental-services'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader title="Rental Services & Pricing" subtitle="Standard configurable rates. Confirmed booking rate snapshots are preserved immutably." />
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {(q.data || []).map((s) => (
          <div key={s.id} className="bg-white border border-[#E2E8E0] rounded-[12px] p-[20px] flex flex-col justify-between">
            <div>
              <div className="flex items-start justify-between">
                <span className="text-[12px] font-medium text-[#287A50]">{s.code}</span>
                <StatusBadge status={s.isRateConfigured ? 'CONFIRMED' : 'PENDING_RATE'} label={s.isRateConfigured ? 'Configured' : 'Rate Required'} />
              </div>
              <h3 className="text-[17px] font-semibold text-[#172B22] mt-1">{s.name}</h3>
              <p className="text-[13px] text-[#64748B] mt-1">{s.description}</p>
              <div className="mt-4 p-3 rounded-[8px] bg-[#F6F8F4] flex items-baseline justify-between">
                <span className="text-[12px] text-[#64748B]">Standard Rate</span>
                <span className="text-[18px] font-semibold text-[#172B22]">
                  {s.isRateConfigured ? `${formatINR(s.standardRate)} / ${s.billingUnit.replace('PER_', '').toLowerCase()}` : 'Not configured'}
                </span>
              </div>
              <div className="mt-3 text-[12px] text-[#64748B] space-y-1">
                <div>Operator included: {s.includesOperator ? 'Yes' : 'No'} · Diesel included: {s.includesFuel ? 'Yes' : 'No'}</div>
                {s.defaultDepositAmount && <div>Refundable deposit: {formatINR(s.defaultDepositAmount)} (liability)</div>}
                <div>Required: {(s.requiredResources || []).map((r) => r.resourceKind).join(' + ')}</div>
              </div>
            </div>
            <Button variant="outline" size="sm" className="mt-4 w-full" onClick={() => { setEditing(s); setRateVal(s.standardRate || ''); }}>
              <Settings2 className="w-4 h-4" /> Configure Rate
            </Button>
          </div>
        ))}
      </div>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={`Configure Rate — ${editing?.name}`} footer={<><Button variant="outline" onClick={() => setEditing(null)}>Cancel</Button><Button onClick={() => saveRate.mutate()} disabled={!rateVal}>Save Rate</Button></>}>
        <Input label={`Standard Rate (INR ${editing?.billingUnit?.replace('PER_', '/ ')})`} type="number" step="0.01" value={rateVal} onChange={(e) => setRateVal(e.target.value)} />
      </Modal>
    </div>
  );
}

// 10. /group-bookings
export function GroupBookingsPage() {
  const q = useQuery({ queryKey: ['group-bookings'], queryFn: async () => (await api.get('/group-bookings')).data.data.items });
  if (q.isLoading) return <LoadingSkeleton />;
  if (q.isError) return <ErrorState message={q.error.message} onRetry={q.refetch} />;
  return (
    <div>
      <PageHeader title="Group Bookings" subtitle="Parent group requests generating individual farmer bookings while maintaining fair queue ordering." />
      <DataTable
        columns={[
          { key: 'code', label: 'Group Ref', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
          { key: 'group', label: 'Farmer Group', render: (r) => r.farmerGroup?.name },
          { key: 'village', label: 'Village', render: (r) => r.farmerGroup?.village?.name },
          { key: 'service', label: 'Service', render: (r) => r.service?.name },
          { key: 'acres', label: 'Total Est. Qty', render: (r) => Number(r.totalEstimatedAcres) },
          { key: 'children', label: 'Individual Bookings', render: (r) => r.childBookings?.length || 0 },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
        ]}
        data={q.data || []}
        emptyTitle="No group bookings yet"
        emptyDescription="Group requests created via Farmer Groups or Inquiry Conversion appear here."
      />
    </div>
  );
}

