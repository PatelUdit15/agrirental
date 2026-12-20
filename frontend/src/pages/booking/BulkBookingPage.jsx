import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Users, Upload, Eye, Trash2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateIST, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  DataTable,
  Button,
  Input,
  Select,
  Textarea,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
  AgriGeoMap,
} from '../../components/shared/index.js';

export default function BulkBookingPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState('bulks');
  const [showNewGroup, setShowNewGroup] = useState(false);
  const [showNewBulk, setShowNewBulk] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [csvText, setCsvText] = useState('');

  const [groupForm, setGroupForm] = useState({ name: '', villageId: '', representativeName: '', representativePhone: '', serviceId: '', agreedRate: '' });
  const [bulkForm, setBulkForm] = useState({
    farmerGroupId: '', serviceId: '', agreedRateOverride: '', confirmationPolicy: 'PARTIAL',
    requestedWindowStart: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16),
    notes: '', items: [],
  });
  const [draftItem, setDraftItem] = useState({ farmerId: '', fieldId: '', estimatedQuantity: '' });

  const refQ = useQuery({ queryKey: ['booking-reference'], queryFn: () => unwrap(api.get('/booking/reference')), staleTime: 60_000 });
  const groupsQ = useQuery({ queryKey: ['booking-groups'], queryFn: () => unwrap(api.get('/booking/groups')) });
  const bulksQ = useQuery({ queryKey: ['booking-bulks'], queryFn: () => unwrap(api.get('/booking/bulk-bookings')) });
  const farmersQ = useQuery({ queryKey: ['booking-farmers'], queryFn: () => unwrap(api.get('/booking/farmers')) });
  const allFieldsQ = useQuery({ queryKey: ['booking-fields'], queryFn: () => unwrap(api.get('/booking/fields')) });
  const detailQ = useQuery({
    queryKey: ['booking-bulk-detail', detailId],
    queryFn: () => unwrap(api.get(`/booking/bulk-bookings/${detailId}`)),
    enabled: Boolean(detailId),
  });

  const createGroupMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/groups', payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-groups'] });
      setShowNewGroup(false);
      setGroupForm({ name: '', villageId: '', representativeName: '', representativePhone: '', serviceId: '', agreedRate: '' });
      toast.success('Farmer group created');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const createBulkMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/bulk-bookings', payload)),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-bulks'] });
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      setShowNewBulk(false);
      setBulkForm({ farmerGroupId: '', serviceId: '', agreedRateOverride: '', confirmationPolicy: 'PARTIAL', requestedWindowStart: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16), notes: '', items: [] });
      toast.success(`Bulk booking ${res.code} created with ${res.summary.totalFarmers} child bookings`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const handleAddItem = () => {
    if (!draftItem.farmerId || !draftItem.fieldId) return;
    if (bulkForm.items.some((x) => x.farmerId === draftItem.farmerId && x.fieldId === draftItem.fieldId)) {
      toast.error('This farmer & field is already added.');
      return;
    }
    const f = (farmersQ.data || []).find((x) => x.id === draftItem.farmerId);
    const fld = (allFieldsQ.data || []).find((x) => x.id === draftItem.fieldId);
    setBulkForm((p) => ({
      ...p,
      items: [
        ...p.items,
        {
          farmerId: draftItem.farmerId,
          fieldId: draftItem.fieldId,
          estimatedQuantity: draftItem.estimatedQuantity ? Number(draftItem.estimatedQuantity) : Number(fld?.standardized_acres || 1),
          farmerName: f?.full_name,
          fieldName: fld?.name,
        },
      ],
    }));
    setDraftItem({ farmerId: '', fieldId: '', estimatedQuantity: '' });
  };

  // CSV quick import (expects lines: farmerCodeOrName, fieldCode, optionalAcres)
  const handleCsvImport = () => {
    const lines = csvText.split('\n').map((l) => l.trim()).filter(Boolean);
    const farmers = farmersQ.data || [];
    const fields = allFieldsQ.data || [];
    let added = 0;
    const next = [...bulkForm.items];
    for (const line of lines) {
      const [fKey, fldKey, qtyStr] = line.split(',').map((s) => s?.trim());
      const farmer = farmers.find((f) => f.code === fKey || f.phone === fKey || f.full_name.toLowerCase() === String(fKey || '').toLowerCase());
      const field = fields.find((fl) => fl.code === fldKey || (farmer && fl.farmer_id === farmer.id && fl.name.toLowerCase() === String(fldKey || '').toLowerCase()));
      if (farmer && field && !next.some((x) => x.farmerId === farmer.id && x.fieldId === field.id)) {
        next.push({ farmerId: farmer.id, fieldId: field.id, estimatedQuantity: qtyStr ? Number(qtyStr) : Number(field.standardized_acres || 1), farmerName: farmer.full_name, fieldName: field.name });
        added++;
      }
    }
    setBulkForm((p) => ({ ...p, items: next }));
    setCsvText('');
    toast.success(`Imported ${added} valid row(s) from CSV`);
  };

  if (bulksQ.isLoading || groupsQ.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (bulksQ.error) return <ErrorState message={extractErrorMessage(bulksQ.error)} onRetry={bulksQ.refetch} />;

  const ref = refQ.data || { villages: [], services: [] };
  const farmerFields = (allFieldsQ.data || []).filter((fl) => fl.farmer_id === draftItem.farmerId);

  return (
    <div>
      <PageHeader
        title="Farmer Groups & Sarpanch Bulk Bookings"
        subtitle="1 parent bulk request → N separate farmer child bookings preserving individual accountability, acreage & fair queue order."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" icon={Users} onClick={() => setShowNewGroup(true)}>New Farmer Group</Button>
            <Button icon={Plus} onClick={() => setShowNewBulk(true)}>Create Bulk Booking</Button>
          </div>
        }
      />

      <div className="mb-4 flex gap-2 border-b border-border">
        <button type="button" onClick={() => setTab('bulks')} className={`border-b-2 px-4 py-2 text-[13px] font-medium ${tab === 'bulks' ? 'border-primary text-primary' : 'border-transparent text-muted'}`}>
          Bulk Bookings ({(bulksQ.data || []).length})
        </button>
        <button type="button" onClick={() => setTab('groups')} className={`border-b-2 px-4 py-2 text-[13px] font-medium ${tab === 'groups' ? 'border-primary text-primary' : 'border-transparent text-muted'}`}>
          Farmer Groups ({(groupsQ.data || []).length})
        </button>
      </div>

      {tab === 'bulks' ? (
        <DataTable
          data={bulksQ.data || []}
          emptyTitle="No bulk bookings yet"
          emptyDescription="Click 'Create Bulk Booking' to submit a Sarpanch multi-farmer service request."
          columns={[
            { key: 'code', label: 'Bulk Code', render: (r) => <span className="font-mono font-semibold">{r.code}</span> },
            { key: 'group_name', label: 'Group / Leader', render: (r) => <div><div className="font-medium text-ink">{r.group_name}</div><div className="text-[12px] text-muted">{r.representative_name || '—'}</div></div> },
            { key: 'service_name', label: 'Service' },
            { key: 'total_children', label: 'Farmers / Acres', render: (r) => `${r.total_children} farmers · ${Number(r.total_estimated_acres || 0).toFixed(2)} ac` },
            { key: 'progress', label: 'Progress', render: (r) => <span className="text-[12px]">{r.confirmed_count} conf · {r.waitlisted_count} wait · {r.pending_count} pend · {r.weather_blocked_count} w-blk</span> },
            { key: 'total_estimated_amount', label: 'Est. Total', render: (r) => formatINR(r.total_estimated_amount) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'actions', label: 'View', align: 'right', render: (r) => <Button size="sm" variant="outline" icon={Eye} onClick={() => setDetailId(r.id)}>Children</Button> },
          ]}
        />
      ) : (
        <DataTable
          data={groupsQ.data || []}
          columns={[
            { key: 'code', label: 'Group Code', render: (r) => <span className="font-mono font-medium">{r.code}</span> },
            { key: 'name', label: 'Group Name' },
            { key: 'village_name', label: 'Village' },
            { key: 'representative_name', label: 'Sarpanch / Leader', render: (r) => `${r.representative_name || '—'} ${r.representative_phone ? `(${r.representative_phone})` : ''}` },
            { key: 'member_count', label: 'Members' },
            { key: 'rates', label: 'Negotiated Rates', render: (r) => (r.group_rates || []).map((g) => `${g.service_name}: ₹${g.agreed_rate}`).join(', ') || 'Standard' },
          ]}
        />
      )}

      {/* New Group Modal */}
      <Modal open={showNewGroup} onClose={() => setShowNewGroup(false)} title="Register Farmer Group / Sarpanch Representative" size="lg">
        <form onSubmit={(e) => { e.preventDefault(); createGroupMut.mutate({ ...groupForm, serviceId: groupForm.serviceId || null, agreedRate: groupForm.agreedRate ? Number(groupForm.agreedRate) : null }); }} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Group Name *" required value={groupForm.name} onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })} placeholder="Sanwer Farmers Group" />
            <Select label="Village *" required value={groupForm.villageId} onChange={(e) => setGroupForm({ ...groupForm, villageId: e.target.value })} options={[{ value: '', label: 'Select village...' }, ...ref.villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Sarpanch / Leader Name" value={groupForm.representativeName} onChange={(e) => setGroupForm({ ...groupForm, representativeName: e.target.value })} />
            <Input label="Leader Phone" value={groupForm.representativePhone} onChange={(e) => setGroupForm({ ...groupForm, representativePhone: e.target.value })} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select label="Optional Agreed Service Rate" value={groupForm.serviceId} onChange={(e) => setGroupForm({ ...groupForm, serviceId: e.target.value })} options={[{ value: '', label: 'None yet' }, ...ref.services.map((s) => ({ value: s.id, label: `${s.name} (Std ₹${s.standard_rate ?? 'TBD'})` }))]} />
            <Input label="Negotiated Group Rate (₹)" type="number" value={groupForm.agreedRate} onChange={(e) => setGroupForm({ ...groupForm, agreedRate: e.target.value })} placeholder="e.g. 800" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setShowNewGroup(false)}>Cancel</Button>
            <Button type="submit" loading={createGroupMut.isPending}>Create Group</Button>
          </div>
        </form>
      </Modal>

      {/* New Bulk Booking Modal */}
      <Modal open={showNewBulk} onClose={() => setShowNewBulk(false)} title="Create Sarpanch Bulk Booking (Parent + Child Requests)" size="xl">
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Select label="Farmer Group *" value={bulkForm.farmerGroupId} onChange={(e) => setBulkForm({ ...bulkForm, farmerGroupId: e.target.value })} options={[{ value: '', label: 'Select group...' }, ...(groupsQ.data || []).map((g) => ({ value: g.id, label: g.name }))]} />
            <Select label="Service *" value={bulkForm.serviceId} onChange={(e) => setBulkForm({ ...bulkForm, serviceId: e.target.value })} options={[{ value: '', label: 'Select service...' }, ...ref.services.map((s) => ({ value: s.id, label: `${s.name} (Std ₹${s.standard_rate ?? 'TBD'})` }))]} />
            <Input label="Group Rate Override (₹)" type="number" value={bulkForm.agreedRateOverride} onChange={(e) => setBulkForm({ ...bulkForm, agreedRateOverride: e.target.value })} placeholder="Uses agreed group rate" />
            <Select label="Policy" value={bulkForm.confirmationPolicy} onChange={(e) => setBulkForm({ ...bulkForm, confirmationPolicy: e.target.value })} options={[{ value: 'PARTIAL', label: 'Partial Allowed (Default)' }, { value: 'ALL_OR_NOTHING', label: 'All-or-Nothing' }]} />
          </div>

          {/* Add farmer + field row */}
          <div className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-app-bg p-3 sm:grid-cols-4">
            <Select label="Farmer" value={draftItem.farmerId} onChange={(e) => setDraftItem({ ...draftItem, farmerId: e.target.value, fieldId: '' })} options={[{ value: '', label: 'Pick farmer...' }, ...(farmersQ.data || []).map((f) => ({ value: f.id, label: `${f.full_name} (${f.code})` }))]} />
            <Select label="Field" value={draftItem.fieldId} disabled={!draftItem.farmerId} onChange={(e) => setDraftItem({ ...draftItem, fieldId: e.target.value })} options={[{ value: '', label: 'Pick field...' }, ...farmerFields.map((fl) => ({ value: fl.id, label: `${fl.name} (${Number(fl.standardized_acres).toFixed(2)} ac)` }))]} />
            <Input label="Qty / Acres (opt)" type="number" step="0.1" value={draftItem.estimatedQuantity} onChange={(e) => setDraftItem({ ...draftItem, estimatedQuantity: e.target.value })} />
            <div className="flex items-end"><Button type="button" onClick={handleAddItem}>+ Add Farmer</Button></div>
          </div>

          {/* CSV Import */}
          <div className="rounded-lg border border-dashed border-border p-3">
            <div className="mb-1 flex items-center justify-between text-[12px]">
              <span className="font-medium text-ink"><Upload className="mr-1 inline h-3.5 w-3.5" /> Quick CSV Import (<code>farmerCode, fieldCode, optionalAcres</code>)</span>
              <Button size="sm" variant="outline" disabled={!csvText.trim()} onClick={handleCsvImport}>Parse & Preview</Button>
            </div>
            <Textarea value={csvText} onChange={(e) => setCsvText(e.target.value)} rows={2} placeholder="FRM-0001, FLD-0001, 5" />
          </div>

          {bulkForm.items.length > 0 && (
            <div className="max-h-48 overflow-y-auto rounded-lg border border-border">
              <table className="w-full text-[13px]">
                <thead className="bg-app-bg text-left text-[11px] uppercase text-muted">
                  <tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Farmer</th><th className="px-3 py-2">Field</th><th className="px-3 py-2">Qty/Acres</th><th className="px-3 py-2"></th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {bulkForm.items.map((it, i) => (
                    <tr key={i}>
                      <td className="px-3 py-1.5">{i + 1}</td>
                      <td className="px-3 py-1.5">{it.farmerName}</td>
                      <td className="px-3 py-1.5">{it.fieldName}</td>
                      <td className="px-3 py-1.5">{it.estimatedQuantity}</td>
                      <td className="px-3 py-1.5 text-right"><Button size="sm" variant="ghost" icon={Trash2} onClick={() => setBulkForm((p) => ({ ...p, items: p.items.filter((_, idx) => idx !== i) }))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {bulkForm.items.length > 0 && (() => {
            const allFields = allFieldsQ.data || [];
            const markers = bulkForm.items
              .map((it, i) => {
                const fld = allFields.find((f) => f.id === it.fieldId);
                const lat = fld?.latitude != null ? Number(fld.latitude) : fld?.village_lat != null ? Number(fld.village_lat) : null;
                const lng = fld?.longitude != null ? Number(fld.longitude) : fld?.village_lng != null ? Number(fld.village_lng) : null;
                return lat != null && lng != null
                  ? { lat, lng, label: `#${i + 1} ${it.farmerName}`, kind: 'field', popup: `${it.fieldName} · ${it.estimatedQuantity} ac` }
                  : null;
              })
              .filter(Boolean);
            return markers.length > 0 ? (
              <div className="space-y-1">
                <div className="text-[12px] font-semibold text-ink">Selected Farmers' Fields Map ({markers.length} located)</div>
                <AgriGeoMap markers={markers} height={240} />
              </div>
            ) : (
              <div className="rounded border border-warning/30 bg-[#fef3c7]/40 px-3 py-2 text-[12px] text-muted">
                No GPS coordinates configured for the selected fields yet. Add coordinates in Fields & Land Mapping to visualize the village cluster.
              </div>
            );
          })()}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShowNewBulk(false)}>Cancel</Button>
            <Button
              disabled={!bulkForm.farmerGroupId || !bulkForm.serviceId || bulkForm.items.length === 0}
              loading={createBulkMut.isPending}
              onClick={() => createBulkMut.mutate({
                farmerGroupId: bulkForm.farmerGroupId,
                serviceId: bulkForm.serviceId,
                agreedRateOverride: bulkForm.agreedRateOverride ? Number(bulkForm.agreedRateOverride) : null,
                confirmationPolicy: bulkForm.confirmationPolicy,
                requestedWindowStart: new Date(bulkForm.requestedWindowStart).toISOString(),
                notes: bulkForm.notes,
                items: bulkForm.items.map(({ farmerId, fieldId, estimatedQuantity }) => ({ farmerId, fieldId, estimatedQuantity })),
              })}
            >
              Submit Bulk Request ({bulkForm.items.length} Child Bookings)
            </Button>
          </div>
        </div>
      </Modal>

      {/* Bulk Detail Modal */}
      <Modal open={Boolean(detailId)} onClose={() => setDetailId(null)} title="Bulk Booking Child Requests" size="xl">
        {detailQ.isLoading ? <LoadingSkeleton rows={4} /> : detailQ.data ? (
          <div className="space-y-3 text-[13px]">
            <div className="rounded-lg border border-border bg-app-bg p-3">
              <strong>{detailQ.data.code}</strong> · {detailQ.data.group_name} · {detailQ.data.service_name} · Est. Total: <strong>{formatINR(detailQ.data.total_estimated_amount)}</strong> ({Number(detailQ.data.total_estimated_acres || 0).toFixed(2)} acres)
            </div>
            <DataTable
              data={detailQ.data.children || []}
              columns={[
                { key: 'code', label: 'Child Code', render: (c) => <span className="font-mono text-[12px]">{c.code}</span> },
                { key: 'farmer_name', label: 'Farmer' },
                { key: 'field_name', label: 'Field' },
                { key: 'village_name', label: 'Village' },
                { key: 'standardized_acres', label: 'Acres', render: (c) => Number(c.standardized_acres || 0).toFixed(2) },
                { key: 'estimated_amount', label: 'Est. Charge', render: (c) => formatINR(c.estimated_amount) },
                { key: 'queue_position', label: 'Queue #' },
                { key: 'requested_start', label: 'Proposed Date', render: (c) => formatDateIST(c.requested_start) },
                { key: 'status', label: 'Status', render: (c) => <StatusBadge status={c.status} /> },
              ]}
            />
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
