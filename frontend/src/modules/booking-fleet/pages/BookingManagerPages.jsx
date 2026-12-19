import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams, Link } from 'react-router-dom';
import {
  PhoneCall, PhoneMissed, Clock, CalendarCheck, Hourglass, Activity,
  AlertTriangle, CloudRain, GitBranch, Plus, MapPin, Sprout, Users,
} from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { api, formatIST, formatINR } from '../../../lib/api.js';
import {
  PageHeader, StatCard, ChartCard, DataTable, Pagination, SearchInput, FilterBar,
  Button, Input, Select, Textarea, Modal, StatusBadge, LoadingSkeleton, ErrorState,
  EmptyState, useToast,
} from '../../../adapters/shared-ui/index.js';

// 1. /booking-manager/dashboard
export function BookingManagerDashboardPage() {
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard-booking-manager'],
    queryFn: async () => (await api.get('/dashboards/booking-manager')).data.data,
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={error.message} onRetry={refetch} />;

  const k = data?.kpis || {};
  return (
    <div>
      <PageHeader
        title="Booking Manager Dashboard"
        subtitle="Live inquiries, bookings, fair queue demand and follow-up requests."
        actions={
          <>
            <Button variant="secondary" onClick={() => navigate('/inquiries')}>
              <PhoneCall className="w-4 h-4" /> Log Inquiry / Missed Call
            </Button>
            <Button onClick={() => navigate('/bookings/create')}>
              <Plus className="w-4 h-4" /> New Booking
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
        <StatCard title="New Inquiries" value={k.newInquiries ?? 0} icon={PhoneCall} tone="info" />
        <StatCard title="Missed Calls" value={k.missedCalls ?? 0} icon={PhoneMissed} tone="danger" />
        <StatCard title="Pending Follow-ups" value={k.pendingFollowUps ?? 0} icon={Clock} tone="warning" />
        <StatCard title="Today's Bookings" value={k.todaysBookings ?? 0} icon={CalendarCheck} tone="primary" />
        <StatCard title="Confirmed" value={k.confirmedBookings ?? 0} icon={CalendarCheck} tone="success" />
        <StatCard title="Waitlisted" value={k.waitlistedBookings ?? 0} icon={Hourglass} tone="warning" />
        <StatCard title="Active Jobs" value={k.activeJobs ?? 0} icon={Activity} tone="info" />
        <StatCard title="Delayed Jobs" value={k.delayedJobs ?? 0} icon={AlertTriangle} tone="danger" />
        <StatCard title="Pending Reschedule" value={k.pendingRescheduling ?? 0} icon={CloudRain} tone="danger" />
        <StatCard title="Straw Reaper Links" value={k.pendingStrawReaper ?? 0} icon={GitBranch} tone="primary" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <ChartCard title="Upcoming Bookings" subtitle="Next confirmed and pending bookings (IST)">
            <DataTable
              columns={[
                { key: 'code', label: 'Ref', render: (r) => <Link to={`/bookings/${r.id}`} className="font-medium text-[#287A50] hover:underline">{r.code}</Link> },
                { key: 'farmer', label: 'Farmer', render: (r) => r.farmer?.fullName || '—' },
                { key: 'village', label: 'Village', render: (r) => r.field?.village?.name || '—' },
                { key: 'service', label: 'Service', render: (r) => r.service?.name || '—' },
                { key: 'start', label: 'Scheduled', render: (r) => formatIST(r.requestedStart) },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
              data={data?.upcomingBookings || []}
              emptyTitle="No upcoming bookings yet"
              emptyDescription="Create a booking or convert an inquiry to populate upcoming jobs."
            />
          </ChartCard>
        </div>

        <ChartCard title="Village-wise Demand" subtitle="Non-cancelled booking count">
          {(data?.villageDemand || []).length === 0 ? (
            <EmptyState title="No village demand yet" description="Demand chart fills automatically as bookings are logged." />
          ) : (
            <div className="h-[260px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data.villageDemand} layout="vertical" margin={{ left: 8, right: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                  <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: '#64748B' }} />
                  <YAxis type="category" dataKey="village" width={85} tick={{ fontSize: 12, fill: '#172B22' }} />
                  <Tooltip />
                  <Bar dataKey="bookings" fill="#287A50" radius={[0, 6, 6, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>
      </div>
    </div>
  );
}

// 2. /farmers
export function FarmersPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [villageId, setVillageId] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ fullName: '', phone: '', villageId: '', address: '', primaryCrop: '', communicationPreference: 'WHATSAPP' });

  const villagesQ = useQuery({
    queryKey: ['villages'],
    queryFn: async () => (await api.get('/villages')).data.data.items,
  });

  const farmersQ = useQuery({
    queryKey: ['farmers', search, villageId, page],
    queryFn: async () =>
      (await api.get('/farmers', { params: { search: search || undefined, villageId: villageId || undefined, page, limit: 15 } })).data.data,
  });

  const createMut = useMutation({
    mutationFn: (payload) => api.post('/farmers', payload),
    onSuccess: () => {
      showToast('Farmer registered successfully');
      setOpen(false);
      setForm({ fullName: '', phone: '', villageId: '', address: '', primaryCrop: '', communicationPreference: 'WHATSAPP' });
      qc.invalidateQueries({ queryKey: ['farmers'] });
    },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader
        title="Farmers"
        subtitle="Manage farmer profiles, reusable fields and live outstanding balances from Finance."
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Register Farmer</Button>}
      />
      <FilterBar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search name, phone or code..." className="w-full sm:w-72" />
        <Select value={villageId} onChange={(e) => { setVillageId(e.target.value); setPage(1); }} className="w-full sm:w-52">
          <option value="">All Villages</option>
          {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name} ({v.district})</option>)}
        </Select>
      </FilterBar>

      {farmersQ.isLoading ? <LoadingSkeleton /> : farmersQ.isError ? (
        <ErrorState message={farmersQ.error.message} onRetry={farmersQ.refetch} />
      ) : (
        <>
          <DataTable
            onRowClick={(r) => navigate(`/farmers/${r.id}`)}
            columns={[
              { key: 'code', label: 'Farmer Code', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
              { key: 'fullName', label: 'Full Name' },
              { key: 'phone', label: 'Phone' },
              { key: 'village', label: 'Village', render: (r) => `${r.village?.name || '—'} (${r.village?.district || ''})` },
              { key: 'primaryCrop', label: 'Primary Crop' },
              { key: 'fields', label: 'Fields', render: (r) => r._count?.fields ?? 0 },
              { key: 'balance', label: 'Outstanding (Finance)', render: (r) => <span className="font-medium">{formatINR(r.outstandingBalance)}</span> },
            ]}
            data={farmersQ.data?.items || []}
            emptyTitle="No farmers found"
          />
          <Pagination
            page={farmersQ.data?.pagination?.page}
            totalPages={farmersQ.data?.pagination?.totalPages}
            total={farmersQ.data?.pagination?.total}
            onPageChange={setPage}
          />
        </>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Register Farmer"
        footer={
          <>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => createMut.mutate(form)} disabled={createMut.isPending || !form.fullName || !form.phone || !form.villageId}>
              {createMut.isPending ? 'Saving...' : 'Save Farmer'}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input label="Full Name *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />
          <Input label="Phone Number *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <Select label="Village *" value={form.villageId} onChange={(e) => setForm({ ...form, villageId: e.target.value })}>
            <option value="">Select village...</option>
            {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name} ({v.district})</option>)}
          </Select>
          <Select label="Communication Preference" value={form.communicationPreference} onChange={(e) => setForm({ ...form, communicationPreference: e.target.value })}>
            <option value="WHATSAPP">WhatsApp</option>
            <option value="PHONE">Phone</option>
            <option value="SMS">SMS</option>
            <option value="IN_PERSON">In Person</option>
          </Select>
          <Input label="Primary Crop" value={form.primaryCrop} onChange={(e) => setForm({ ...form, primaryCrop: e.target.value })} />
          <Input label="Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}

// 3. /farmers/:id
export function FarmerDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['farmer', id],
    queryFn: async () => (await api.get(`/farmers/${id}`)).data.data,
  });

  if (isLoading) return <LoadingSkeleton />;
  if (isError) return <ErrorState message={error.message} onRetry={refetch} />;

  return (
    <div>
      <PageHeader
        title={`${data.fullName} (${data.code})`}
        subtitle={`${data.village?.name}, ${data.village?.district} · Phone: ${data.phone}`}
        actions={
          <Button onClick={() => navigate(`/bookings/create?farmerId=${data.id}`)}>
            <Plus className="w-4 h-4" /> New Booking for Farmer
          </Button>
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
        <StatCard title="Outstanding Balance" value={formatINR(data.finance?.outstandingBalance)} subtitle={`Source: ${data.finance?.source || 'Finance'}`} icon={Users} tone="warning" />
        <StatCard title="Registered Fields" value={data.fields?.length || 0} icon={Sprout} tone="primary" />
        <StatCard title="Booking History" value={data.bookings?.length || 0} icon={CalendarCheck} tone="info" />
        <StatCard title="Preferred Channel" value={data.communicationPreference} icon={PhoneCall} tone="success" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ChartCard title="Registered Fields (Reusable)">
          <DataTable
            columns={[
              { key: 'code', label: 'Code' },
              { key: 'name', label: 'Field' },
              { key: 'orig', label: 'Original Area', render: (r) => `${Number(r.originalArea)} ${r.originalUnit}` },
              { key: 'acres', label: 'Std. Acres', render: (r) => `${Number(r.standardizedAcres)} ac` },
              { key: 'cropType', label: 'Crop' },
            ]}
            data={data.fields || []}
            emptyTitle="No fields registered"
          />
        </ChartCard>

        <ChartCard title="Booking History">
          <DataTable
            onRowClick={(r) => navigate(`/bookings/${r.id}`)}
            columns={[
              { key: 'code', label: 'Booking', render: (r) => <span className="font-medium text-[#287A50]">{r.code}</span> },
              { key: 'service', label: 'Service', render: (r) => r.service?.name },
              { key: 'start', label: 'Scheduled', render: (r) => formatIST(r.requestedStart) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
            data={data.bookings || []}
            emptyTitle="No bookings yet"
          />
        </ChartCard>
      </div>
    </div>
  );
}

// 4. /villages (Villages + District-specific Unit Conversions)
export function VillagesPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [villageModal, setVillageModal] = useState(false);
  const [convModal, setConvModal] = useState(false);
  const [vForm, setVForm] = useState({ name: '', district: 'Indore', tehsil: '', pincode: '' });
  const [cForm, setCForm] = useState({ district: 'Indore', unit: 'BIGHA', toAcreFactor: '0.625000', label: '' });

  const villagesQ = useQuery({ queryKey: ['villages'], queryFn: async () => (await api.get('/villages')).data.data.items });
  const convsQ = useQuery({ queryKey: ['unit-conversions'], queryFn: async () => (await api.get('/unit-conversions')).data.data.items });

  const addVillage = useMutation({
    mutationFn: (p) => api.post('/villages', p),
    onSuccess: () => { showToast('Village added'); setVillageModal(false); qc.invalidateQueries({ queryKey: ['villages'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });
  const addConv = useMutation({
    mutationFn: (p) => api.post('/unit-conversions', p),
    onSuccess: () => { showToast('District unit conversion saved'); setConvModal(false); qc.invalidateQueries({ queryKey: ['unit-conversions'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader
        title="Villages & District Unit Conversions"
        subtitle="Configure villages and district-specific bigha-to-acre factors (no universal bigha assumption)."
        actions={
          <>
            <Button variant="secondary" onClick={() => setConvModal(true)}>Configure Unit Conversion</Button>
            <Button onClick={() => setVillageModal(true)}><Plus className="w-4 h-4" /> Add Village</Button>
          </>
        }
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <ChartCard title="Villages">
          {villagesQ.isLoading ? <LoadingSkeleton /> : (
            <DataTable
              columns={[
                { key: 'code', label: 'Code' },
                { key: 'name', label: 'Village', render: (r) => <span className="font-medium flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5 text-[#287A50]" />{r.name}</span> },
                { key: 'district', label: 'District' },
                { key: 'farmers', label: 'Farmers', render: (r) => r._count?.farmers ?? 0 },
                { key: 'fields', label: 'Fields', render: (r) => r._count?.fields ?? 0 },
              ]}
              data={villagesQ.data || []}
            />
          )}
        </ChartCard>
        <ChartCard title="District-Specific Area Conversions" subtitle="Applied automatically when registering fields">
          {convsQ.isLoading ? <LoadingSkeleton /> : (
            <DataTable
              columns={[
                { key: 'district', label: 'District' },
                { key: 'unit', label: 'Unit' },
                { key: 'factor', label: '1 Unit = Acres', render: (r) => <span className="font-semibold text-[#287A50]">{Number(r.toAcreFactor)}</span> },
                { key: 'active', label: 'Status', render: (r) => <StatusBadge status={r.isActive ? 'AVAILABLE' : 'LOST'} label={r.isActive ? 'Active' : 'Archived'} /> },
              ]}
              data={convsQ.data || []}
            />
          )}
        </ChartCard>
      </div>

      <Modal open={villageModal} onClose={() => setVillageModal(false)} title="Add Village" footer={<><Button variant="outline" onClick={() => setVillageModal(false)}>Cancel</Button><Button onClick={() => addVillage.mutate(vForm)} disabled={!vForm.name}>Save</Button></>}>
        <div className="space-y-3">
          <Input label="Village Name *" value={vForm.name} onChange={(e) => setVForm({ ...vForm, name: e.target.value })} />
          <Input label="District *" value={vForm.district} onChange={(e) => setVForm({ ...vForm, district: e.target.value })} />
          <Input label="Tehsil" value={vForm.tehsil} onChange={(e) => setVForm({ ...vForm, tehsil: e.target.value })} />
          <Input label="Pincode" value={vForm.pincode} onChange={(e) => setVForm({ ...vForm, pincode: e.target.value })} />
        </div>
      </Modal>

      <Modal open={convModal} onClose={() => setConvModal(false)} title="Configure District Unit Conversion" footer={<><Button variant="outline" onClick={() => setConvModal(false)}>Cancel</Button><Button onClick={() => addConv.mutate(cForm)}>Save Factor</Button></>}>
        <div className="space-y-3">
          <Input label="District *" value={cForm.district} onChange={(e) => setCForm({ ...cForm, district: e.target.value })} />
          <Select label="Original Unit *" value={cForm.unit} onChange={(e) => setCForm({ ...cForm, unit: e.target.value })}>
            <option value="BIGHA">BIGHA</option>
            <option value="ACRE">ACRE</option>
            <option value="HECTARE">HECTARE</option>
            <option value="SQUARE_METER">SQUARE_METER</option>
          </Select>
          <Input label="To Acre Factor *" value={cForm.toAcreFactor} onChange={(e) => setCForm({ ...cForm, toAcreFactor: e.target.value })} />
          <Input label="Label" value={cForm.label} onChange={(e) => setCForm({ ...cForm, label: e.target.value })} placeholder="e.g. Indore Local Bigha" />
        </div>
      </Modal>
    </div>
  );
}

// 5. /fields
export function FieldsPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', farmerId: '', villageId: '', originalArea: '', originalUnit: 'BIGHA', cropType: '', accessInstructions: '' });

  const fieldsQ = useQuery({ queryKey: ['fields'], queryFn: async () => (await api.get('/fields')).data.data.items });
  const farmersQ = useQuery({ queryKey: ['farmers-mini'], queryFn: async () => (await api.get('/farmers', { params: { limit: 100 } })).data.data.items });
  const villagesQ = useQuery({ queryKey: ['villages'], queryFn: async () => (await api.get('/villages')).data.data.items });

  const addField = useMutation({
    mutationFn: (p) => api.post('/fields', p),
    onSuccess: (res) => {
      showToast(`Field saved (${Number(res.data.data.standardizedAcres)} standardized acres)`);
      setOpen(false);
      qc.invalidateQueries({ queryKey: ['fields'] });
    },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader title="Fields" subtitle="Reusable farmer fields with original area retained alongside standardized acres." actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Register Field</Button>} />
      {fieldsQ.isLoading ? <LoadingSkeleton /> : fieldsQ.isError ? <ErrorState message={fieldsQ.error.message} onRetry={fieldsQ.refetch} /> : (
        <DataTable
          columns={[
            { key: 'code', label: 'Code' },
            { key: 'name', label: 'Field Name', render: (r) => <span className="font-medium">{r.name}</span> },
            { key: 'farmer', label: 'Farmer', render: (r) => <Link to={`/farmers/${r.farmer?.id}`} className="text-[#287A50] hover:underline">{r.farmer?.fullName}</Link> },
            { key: 'village', label: 'Village', render: (r) => `${r.village?.name} (${r.village?.district})` },
            { key: 'orig', label: 'Original Measurement', render: (r) => `${Number(r.originalArea)} ${r.originalUnit} (×${Number(r.conversionFactor)})` },
            { key: 'acres', label: 'Std. Acres', render: (r) => <span className="font-semibold text-[#287A50]">{Number(r.standardizedAcres)} ac</span> },
            { key: 'cropType', label: 'Crop' },
          ]}
          data={fieldsQ.data || []}
        />
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Register Reusable Field" footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => addField.mutate(form)} disabled={!form.name || !form.farmerId || !form.villageId || !form.originalArea}>Save Field</Button></>}>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input label="Field Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Select label="Farmer *" value={form.farmerId} onChange={(e) => setForm({ ...form, farmerId: e.target.value })}>
            <option value="">Select farmer...</option>
            {(farmersQ.data || []).map((f) => <option key={f.id} value={f.id}>{f.fullName} ({f.code})</option>)}
          </Select>
          <Select label="Village *" value={form.villageId} onChange={(e) => setForm({ ...form, villageId: e.target.value })}>
            <option value="">Select village...</option>
            {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name} ({v.district})</option>)}
          </Select>
          <Input label="Crop Type" value={form.cropType} onChange={(e) => setForm({ ...form, cropType: e.target.value })} />
          <Input label="Original Area *" type="number" step="0.01" value={form.originalArea} onChange={(e) => setForm({ ...form, originalArea: e.target.value })} />
          <Select label="Original Unit *" value={form.originalUnit} onChange={(e) => setForm({ ...form, originalUnit: e.target.value })}>
            <option value="BIGHA">BIGHA</option>
            <option value="ACRE">ACRE</option>
            <option value="HECTARE">HECTARE</option>
            <option value="SQUARE_METER">SQUARE_METER</option>
          </Select>
          <div className="sm:col-span-2">
            <Textarea label="Field Access Instructions" value={form.accessInstructions} onChange={(e) => setForm({ ...form, accessInstructions: e.target.value })} />
          </div>
        </div>
      </Modal>
    </div>
  );
}

// 6. /farmer-groups
export function FarmerGroupsPage() {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', villageId: '', representativeName: '', representativePhone: '', sarpanchContact: '' });

  const groupsQ = useQuery({ queryKey: ['farmer-groups'], queryFn: async () => (await api.get('/farmer-groups')).data.data.items });
  const villagesQ = useQuery({ queryKey: ['villages'], queryFn: async () => (await api.get('/villages')).data.data.items });

  const createGroup = useMutation({
    mutationFn: (p) => api.post('/farmer-groups', p),
    onSuccess: () => { showToast('Farmer group created'); setOpen(false); qc.invalidateQueries({ queryKey: ['farmer-groups'] }); },
    onError: (e) => showToast(e.message, 'error'),
  });

  return (
    <div>
      <PageHeader title="Farmer Groups" subtitle="Village representatives, sarpanch contacts and negotiated group rental rates (fair queue still applies)." actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> New Farmer Group</Button>} />
      {groupsQ.isLoading ? <LoadingSkeleton /> : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {(groupsQ.data || []).map((g) => (
            <div key={g.id} className="bg-white border border-[#E2E8E0] rounded-[12px] p-[20px]">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-[12px] font-medium text-[#287A50]">{g.code}</div>
                  <h3 className="text-[16px] font-semibold text-[#172B22]">{g.name}</h3>
                  <p className="text-[13px] text-[#64748B]">{g.village?.name}, {g.village?.district}</p>
                </div>
                <StatusBadge status="AVAILABLE" label={`${g.members?.length || 0} members`} />
              </div>
              <div className="mt-3 text-[13px] space-y-1 text-[#172B22]">
                <div><span className="text-[#64748B]">Representative:</span> {g.representativeName} ({g.representativePhone})</div>
                {g.sarpanchContact && <div><span className="text-[#64748B]">Sarpanch:</span> {g.sarpanchContact}</div>}
              </div>
              <div className="mt-4 pt-3 border-t border-[#E2E8E0]">
                <div className="text-[12px] font-semibold uppercase text-[#64748B] mb-2">Negotiated Rates</div>
                {(g.rates || []).length === 0 ? (
                  <p className="text-[13px] text-[#64748B]">No special group rates configured.</p>
                ) : (
                  <div className="space-y-1">
                    {g.rates.map((r) => (
                      <div key={r.id} className="flex justify-between text-[13px]">
                        <span>{r.service?.name}</span>
                        <span className="font-semibold text-[#287A50]">{formatINR(r.agreedRate)} / {r.billingUnit.replace('PER_', '').toLowerCase()}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title="Create Farmer Group" footer={<><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button onClick={() => createGroup.mutate(form)} disabled={!form.name || !form.villageId}>Create</Button></>}>
        <div className="space-y-3">
          <Input label="Group Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Select label="Village *" value={form.villageId} onChange={(e) => setForm({ ...form, villageId: e.target.value })}>
            <option value="">Select village...</option>
            {(villagesQ.data || []).map((v) => <option key={v.id} value={v.id}>{v.name} ({v.district})</option>)}
          </Select>
          <Input label="Representative Name *" value={form.representativeName} onChange={(e) => setForm({ ...form, representativeName: e.target.value })} />
          <Input label="Representative Phone *" value={form.representativePhone} onChange={(e) => setForm({ ...form, representativePhone: e.target.value })} />
          <Input label="Sarpanch Contact" value={form.sarpanchContact} onChange={(e) => setForm({ ...form, sarpanchContact: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}

