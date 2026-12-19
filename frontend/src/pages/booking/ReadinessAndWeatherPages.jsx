import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CloudRain, Plus, Fuel, Package, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  DataTable,
  Button,
  Input,
  Select,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export function WeatherPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ villageId: '', rainfallMm: '', cropType: 'Soybean', condition: 'RAIN', notes: '' });

  const q = useQuery({ queryKey: ['booking-weather'], queryFn: () => unwrap(api.get('/booking/weather')) });

  const addMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/weather/observations', payload)),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-weather'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      setShowAdd(false);
      toast.success(`Weather recorded! Cumulative rain: ${res.cumulativeRainMm} mm${res.unlockedBookings ? ` — ${res.unlockedBookings} booking(s) unlocked!` : ''}`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const { records, rules, villages, totalCumulativeMm } = q.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Weather & Crop Awareness"
        subtitle="Configurable rainfall thresholds (including 100 mm soybean scenario), heat caution & manual observations."
        actions={<Button icon={Plus} onClick={() => setShowAdd(true)}>Log Rainfall / Weather</Button>}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          title="Total Cumulative Rainfall"
          value={`${totalCumulativeMm} mm`}
          subtitle={totalCumulativeMm >= 100 ? '100 mm soybean scenario threshold MET' : `${(100 - totalCumulativeMm).toFixed(1)} mm below 100 mm scenario`}
          icon={CloudRain}
          tone={totalCumulativeMm >= 100 ? 'success' : 'warning'}
        />
        <StatCard title="Active Rules" value={rules.filter((r) => r.is_active).length} subtitle="Configurable scenario rules" icon={CheckCircle2} />
        <StatCard title="Observations Logged" value={records.length} subtitle="Database records" icon={CloudRain} />
      </div>

      <h3 className="text-[15px] font-semibold text-ink">Configurable Weather & Crop Rules</h3>
      <DataTable
        data={rules}
        columns={[
          { key: 'code', label: 'Rule Code', render: (r) => <span className="font-mono text-[12px]">{r.code}</span> },
          { key: 'name', label: 'Rule Name' },
          { key: 'crop_type', label: 'Crop', render: (r) => r.crop_type || 'All' },
          { key: 'rule_type', label: 'Type', render: (r) => humanizeEnum(r.rule_type) },
          { key: 'threshold_value', label: 'Threshold', render: (r) => <strong>{r.threshold_value} {r.threshold_unit}</strong> },
          { key: 'action_on_trigger', label: 'Action', render: (r) => <StatusBadge status={r.action_on_trigger === 'BLOCK' ? 'CRITICAL' : r.action_on_trigger === 'UNLOCK' ? 'ACTIVE' : 'PENDING'} label={r.action_on_trigger} /> },
          { key: 'data_source', label: 'Source', render: (r) => <span className="text-[11px] text-muted">{humanizeEnum(r.data_source)}</span> },
        ]}
      />

      <h3 className="text-[15px] font-semibold text-ink">Recent Weather Observations</h3>
      <DataTable
        data={records}
        columns={[
          { key: 'code', label: 'Code', render: (r) => <span className="font-mono text-[12px]">{r.code}</span> },
          { key: 'village_name', label: 'Village', render: (r) => r.village_name || 'All Villages' },
          { key: 'condition', label: 'Condition' },
          { key: 'rainfall_mm', label: 'Rainfall', render: (r) => <strong>{r.rainfall_mm} mm</strong> },
          { key: 'impact_level', label: 'Impact', render: (r) => <StatusBadge status={r.impact_level === 'SEVERE' ? 'CRITICAL' : r.impact_level === 'MODERATE' ? 'PENDING' : 'ACTIVE'} label={r.impact_level} /> },
          { key: 'recorded_date', label: 'Recorded (IST)', render: (r) => formatDateTimeIST(r.recorded_date) },
          { key: 'notes', label: 'Notes', render: (r) => <span className="text-[12px] text-muted">{r.notes || '—'}</span> },
        ]}
      />

      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Record Weather / Rainfall Observation">
        <form onSubmit={(e) => { e.preventDefault(); addMut.mutate({ ...form, villageId: form.villageId || null, rainfallMm: Number(form.rainfallMm) }); }} className="space-y-4">
          <Select label="Village (blank = regional)" value={form.villageId} onChange={(e) => setForm({ ...form, villageId: e.target.value })} options={[{ value: '', label: 'All Villages (Regional)' }, ...villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Rainfall (mm) *" type="number" step="0.1" required value={form.rainfallMm} onChange={(e) => setForm({ ...form, rainfallMm: e.target.value })} placeholder="e.g. 45" />
            <Select label="Condition" value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })} options={[{ value: 'CLEAR', label: 'Clear' }, { value: 'LIGHT_RAIN', label: 'Light Rain' }, { value: 'RAIN', label: 'Moderate Rain' }, { value: 'HEAVY_RAIN', label: 'Heavy Rain' }]} />
          </div>
          <Input label="Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Manual gauge reading..." />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setShowAdd(false)}>Cancel</Button>
            <Button type="submit" loading={addMut.isPending}>Save Observation</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ReadinessPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [restockDepot, setRestockDepot] = useState(null);
  const [restockQty, setRestockQty] = useState('');
  const [editFuelEq, setEditFuelEq] = useState(null);
  const [fuelLevel, setFuelLevel] = useState('');
  const [showFulfill, setShowFulfill] = useState(false);
  const [fulfillForm, setFulfillForm] = useState({ resourceType: 'DIESEL', resourceLabel: '', missingQuantity: '', unit: 'L', notes: '' });

  const q = useQuery({ queryKey: ['booking-readiness'], queryFn: () => unwrap(api.get('/booking/readiness')) });

  const restockMut = useMutation({
    mutationFn: ({ id, addLitres }) => unwrap(api.post(`/booking/fuel/depots/${id}/adjust`, { addLitres })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['booking-readiness'] }); setRestockDepot(null); setRestockQty(''); toast.success('Depot diesel updated'); },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const fuelMut = useMutation({
    mutationFn: ({ id, currentEstimatedL }) => unwrap(api.patch(`/booking/fuel/configs/${id}`, { currentEstimatedL, lastVerifiedL: currentEstimatedL })),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['booking-readiness'] }); setEditFuelEq(null); toast.success('Machine tank reading updated'); },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const fulfillMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/fulfillment-requests', payload)),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['booking-readiness'] }); setShowFulfill(false); toast.success('Fulfillment request raised (Inventory notified)'); },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const { depots, equipmentFuelConfigs, spareParts, refuelTasks, fulfillmentRequests, fuelAnomalies } = q.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fuel, Depot & Inventory Readiness"
        subtitle="Bulk depot diesel stock, machine tank levels, spare-part reservation balances & fulfillment shortages."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" icon={RefreshCw} onClick={() => q.refetch()}>Refresh</Button>
            <Button size="sm" icon={Plus} onClick={() => setShowFulfill(true)}>Raise Shortage Request</Button>
          </div>
        }
      />

      {fuelAnomalies.length > 0 && (
        <div className="rounded-card border border-warning/40 bg-[#fef3c7]/50 p-4 text-[13px]">
          <div className="flex items-center gap-2 font-semibold text-warning"><AlertTriangle className="h-4 w-4" /> Fuel Review Flags ({fuelAnomalies.length})</div>
          {fuelAnomalies.map((a) => <div key={a.fuelLogCode} className="mt-1">{a.fuelLogCode} ({a.equipmentCode}): {a.flagReason}</div>)}
        </div>
      )}

      {/* Depot Stock */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {depots.map((d) => (
          <div key={d.id} className="flex items-center justify-between rounded-card border border-border bg-card p-5">
            <div>
              <div className="text-[12px] text-muted">{d.depot_code}</div>
              <div className="text-[16px] font-semibold text-ink">{d.depot_name}</div>
              <div className="mt-1 text-[13px]">
                On-hand: <strong>{d.on_hand_litres} L</strong> · Reserved: <strong>{d.reserved_litres} L</strong> · Available: <strong className="text-primary">{d.available_litres} L</strong>
              </div>
              <div className="text-[12px] text-muted">Rate: {formatINR(d.unit_price_inr)}/L · Min threshold: {d.min_threshold_litres} L</div>
            </div>
            <Button size="sm" variant="outline" onClick={() => { setRestockDepot(d); setRestockQty(''); }}>Adjust Stock</Button>
          </div>
        ))}
      </div>

      {/* Machine Fuel Tank Configs */}
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink"><Fuel className="h-4 w-4 text-primary" /> Powered Machinery Fuel Levels</h3>
      <DataTable
        data={equipmentFuelConfigs.filter((c) => c.is_powered)}
        columns={[
          { key: 'equipmentCode', label: 'Machine', render: (r) => <strong>{r.equipmentCode} — {r.equipment_name}</strong> },
          { key: 'home_village_name', label: 'Home Hub' },
          { key: 'current_estimated_l', label: 'Tank / Cap.', render: (r) => `${r.current_estimated_l} / ${r.tank_capacity_l} L` },
          { key: 'work_l_per_hr', label: 'Est. Burn', render: (r) => `${r.work_l_per_hr} L/hr · ${r.travel_l_per_km} L/km` },
          { key: 'min_reserve_l', label: 'Min Reserve', render: (r) => `${r.min_reserve_l} L` },
          { key: 'status', label: 'Fuel Status', render: (r) => <StatusBadge status={r.isLowFuel ? 'OVERDUE' : 'ACTIVE'} label={r.isLowFuel ? 'Low Fuel' : 'Ready'} /> },
          { key: 'actions', label: 'Verify', align: 'right', render: (r) => <Button size="sm" variant="outline" onClick={() => { setEditFuelEq(r); setFuelLevel(String(r.current_estimated_l)); }}>Update Tank</Button> },
        ]}
      />

      {/* Spare Parts Available vs Reserved */}
      <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink"><Package className="h-4 w-4 text-warning" /> Spare Parts Availability (On Hand − Reserved)</h3>
      <DataTable
        data={spareParts}
        columns={[
          { key: 'partCode', label: 'Code', render: (r) => <span className="font-mono text-[12px]">{r.partCode}</span> },
          { key: 'name', label: 'Part Name' },
          { key: 'onHand', label: 'On Hand', render: (r) => `${r.onHand} ${r.unit}` },
          { key: 'reserved', label: 'Reserved', render: (r) => `${r.reserved} ${r.unit}` },
          { key: 'available', label: 'Available', render: (r) => <strong>{r.available} {r.unit}</strong> },
          { key: 'status', label: 'Stock State', render: (r) => <StatusBadge status={r.isOutOfStock ? 'CRITICAL' : r.isLowStock ? 'PENDING' : 'ACTIVE'} label={r.isOutOfStock ? 'Out of Stock' : r.isLowStock ? 'Low Stock' : 'Available'} /> },
        ]}
      />

      {/* Refuel Tasks & Fulfillment Requests */}
      {refuelTasks.length > 0 && (
        <>
          <h3 className="text-[15px] font-semibold text-ink">Planned Refueling Tasks</h3>
          <DataTable
            data={refuelTasks}
            columns={[
              { key: 'task_code', label: 'Task' },
              { key: 'equipmentCode', label: 'Machine' },
              { key: 'booking_code', label: 'Booking' },
              { key: 'required_litres', label: 'Litres', render: (r) => `${r.required_litres} L` },
              { key: 'estimated_cost_inr', label: 'Est. Cost', render: (r) => formatINR(r.estimated_cost_inr) },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        </>
      )}

      {fulfillmentRequests.length > 0 && (
        <>
          <h3 className="text-[15px] font-semibold text-ink">Fulfillment & Shortage Requests</h3>
          <DataTable
            data={fulfillmentRequests}
            columns={[
              { key: 'request_code', label: 'Code' },
              { key: 'resource_type', label: 'Type' },
              { key: 'resource_label', label: 'Resource' },
              { key: 'missing_quantity', label: 'Missing', render: (r) => r.missing_quantity ? `${r.missing_quantity} ${r.unit || ''}` : '—' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'notes', label: 'Notes' },
            ]}
          />
        </>
      )}

      {/* Modals */}
      <Modal open={Boolean(restockDepot)} onClose={() => setRestockDepot(null)} title={`Adjust Diesel Stock — ${restockDepot?.depot_name || ''}`}>
        <form onSubmit={(e) => { e.preventDefault(); restockMut.mutate({ id: restockDepot.id, addLitres: Number(restockQty) }); }} className="space-y-4">
          <Input label="Litres to Add (use negative to deduct) *" type="number" step="0.1" required value={restockQty} onChange={(e) => setRestockQty(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setRestockDepot(null)}>Cancel</Button>
            <Button type="submit" loading={restockMut.isPending}>Update Depot</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(editFuelEq)} onClose={() => setEditFuelEq(null)} title={`Verify Tank Level — ${editFuelEq?.equipmentCode || ''}`}>
        <form onSubmit={(e) => { e.preventDefault(); fuelMut.mutate({ id: editFuelEq.equipment_id, currentEstimatedL: Number(fuelLevel) }); }} className="space-y-4">
          <Input label={`Verified Fuel Level (0 – ${editFuelEq?.tank_capacity_l} L) *`} type="number" step="0.5" min="0" max={editFuelEq?.tank_capacity_l} required value={fuelLevel} onChange={(e) => setFuelLevel(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setEditFuelEq(null)}>Cancel</Button>
            <Button type="submit" loading={fuelMut.isPending}>Save Verified Dip</Button>
          </div>
        </form>
      </Modal>

      <Modal open={showFulfill} onClose={() => setShowFulfill(false)} title="Raise Fulfillment / Shortage Request">
        <form onSubmit={(e) => { e.preventDefault(); fulfillMut.mutate({ ...fulfillForm, missingQuantity: fulfillForm.missingQuantity ? Number(fulfillForm.missingQuantity) : null }); }} className="space-y-4">
          <Select label="Resource Type" value={fulfillForm.resourceType} onChange={(e) => setFulfillForm({ ...fulfillForm, resourceType: e.target.value })} options={[{ value: 'DIESEL', label: 'Diesel' }, { value: 'SPARE_PART', label: 'Spare Part' }, { value: 'EQUIPMENT', label: 'Equipment' }, { value: 'ATTACHMENT', label: 'Attachment' }]} />
          <Input label="Resource Label *" required value={fulfillForm.resourceLabel} onChange={(e) => setFulfillForm({ ...fulfillForm, resourceLabel: e.target.value })} placeholder="e.g. Harvester Belt / Depot Diesel" />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Missing Qty" type="number" value={fulfillForm.missingQuantity} onChange={(e) => setFulfillForm({ ...fulfillForm, missingQuantity: e.target.value })} />
            <Input label="Unit" value={fulfillForm.unit} onChange={(e) => setFulfillForm({ ...fulfillForm, unit: e.target.value })} />
          </div>
          <Input label="Notes" value={fulfillForm.notes} onChange={(e) => setFulfillForm({ ...fulfillForm, notes: e.target.value })} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setShowFulfill(false)}>Cancel</Button>
            <Button type="submit" loading={fulfillMut.isPending}>Submit Request</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
