import React, { useState } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Calendar, MapPin, Navigation, RefreshCw, AlertTriangle } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  DataTable,
  Button,
  Select,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

function VillageDispatchMap({ villages = [], allocations = [] }) {
  const valid = villages.filter((v) => v.latitude != null && v.longitude != null);
  if (valid.length === 0) return <div className="p-4 text-[13px] text-muted">No village coordinates configured yet.</div>;

  const lats = valid.map((v) => Number(v.latitude));
  const lngs = valid.map((v) => Number(v.longitude));
  const minLat = Math.min(...lats) - 0.08;
  const maxLat = Math.max(...lats) + 0.08;
  const minLng = Math.min(...lngs) - 0.08;
  const maxLng = Math.max(...lngs) + 0.08;
  const W = 560;
  const H = 260;

  const xy = (lat, lng) => ({
    x: ((Number(lng) - minLng) / (maxLng - minLng || 1)) * W,
    y: ((maxLat - Number(lat)) / (maxLat - minLat || 1)) * H,
  });

  return (
    <div className="rounded-card border border-border bg-card p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[14px] font-semibold text-ink">
          <MapPin className="mr-1 inline h-4 w-4 text-primary" /> Village Dispatch Overview (Last-Known / Configured Locations)
        </div>
        <span className="text-[11px] text-muted">Not live GPS telemetry</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded border border-border bg-[#f1f5ef]">
        {valid.map((v) => {
          const { x, y } = xy(v.latitude, v.longitude);
          const count = allocations.filter((a) => a.village_name === v.name).length;
          return (
            <g key={v.id}>
              <circle cx={x} cy={y} r={count > 0 ? 10 : 6} fill={count > 0 ? '#287A50' : '#64748B'} stroke="#fff" strokeWidth="2" />
              <text x={x + 12} y={y + 4} fontSize="11" fill="#172B22" fontWeight="600">
                {v.name}{count > 0 ? ` (${count})` : ''}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function SchedulingCalendarPage() {
  const toast = useToast();
  const [filterType, setFilterType] = useState('');
  const [originId, setOriginId] = useState('');
  const [destId, setDestId] = useState('');
  const [travelRes, setTravelRes] = useState(null);

  const q = useQuery({
    queryKey: ['booking-timeline'],
    queryFn: () => unwrap(api.get('/booking/scheduling/timeline')),
    refetchInterval: 30_000,
  });

  const travelMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/travel/estimate', payload)),
    onSuccess: (d) => setTravelRes(d),
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const { allocations, activeBreakdowns, villages, operatorLeaves } = q.data;
  const filteredAllocs = filterType ? allocations.filter((a) => a.allocation_type === filterType) : allocations;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Smart Scheduling & Dispatch Board"
        subtitle="Active PostgreSQL GiST-locked allocations, maintenance & breakdown blocks, operator leave & travel gap estimator."
        actions={<Button variant="outline" size="sm" icon={RefreshCw} onClick={() => q.refetch()}>Refresh</Button>}
      />

      {activeBreakdowns.length > 0 && (
        <div className="rounded-card border border-danger/40 bg-[#fee2e2]/30 p-4 text-[13px]">
          <div className="flex items-center gap-2 font-semibold text-danger">
            <AlertTriangle className="h-4 w-4" /> Active Equipment Breakdowns ({activeBreakdowns.length}) — Blocked from New Allocations
          </div>
          <div className="mt-1 space-y-1 text-ink">
            {activeBreakdowns.map((b) => (
              <div key={b.id}><strong>{b.equipmentCode}</strong> ({b.breakdownCode}) — {b.description} [{b.severity}]</div>
            ))}
          </div>
        </div>
      )}

      {/* Village Dispatch Map + Travel Buffer Calculator */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <VillageDispatchMap villages={villages} allocations={allocations} />
        </div>
        <div className="rounded-card border border-border bg-card p-4 space-y-3">
          <div className="text-[14px] font-semibold text-ink"><Navigation className="mr-1 inline h-4 w-4 text-primary" /> Travel Gap Calculator</div>
          <Select label="Origin Village" value={originId} onChange={(e) => setOriginId(e.target.value)} options={[{ value: '', label: 'Select origin...' }, ...villages.map((v) => ({ value: v.id, label: v.name }))]} />
          <Select label="Destination Village" value={destId} onChange={(e) => setDestId(e.target.value)} options={[{ value: '', label: 'Select destination...' }, ...villages.map((v) => ({ value: v.id, label: v.name }))]} />
          <Button size="sm" disabled={!originId || !destId} loading={travelMut.isPending} onClick={() => travelMut.mutate({ originVillageId: originId, destinationVillageId: destId })}>
            Estimate Travel & Gap
          </Button>
          {travelRes && (
            <div className="rounded border border-primary/30 bg-secondary/40 p-2.5 text-[12px] text-ink space-y-0.5">
              <div>Road distance: <strong>{travelRes.distanceKm} km</strong> ({travelRes.source})</div>
              <div>Travel: <strong>{travelRes.travelMinutes} min</strong> + Prep: {travelRes.prepMinutes}m + Safety: {travelRes.safetyBufferMinutes}m</div>
              <div className="font-semibold text-primary">Mandatory Booking Gap: {travelRes.requiredGapMinutes} min</div>
            </div>
          )}
        </div>
      </div>

      {/* Resource Timeline Table */}
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <Calendar className="h-4 w-4 text-primary" /> Active Resource Reservations & Blocks ({filteredAllocs.length})
        </h3>
        <div className="w-48">
          <Select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            options={[
              { value: '', label: 'All Block Types' },
              { value: 'BOOKING', label: 'Confirmed Jobs' },
              { value: 'MAINTENANCE', label: 'Maintenance Blocks' },
              { value: 'BREAKDOWN', label: 'Breakdown Blocks' },
              { value: 'LEAVE', label: 'Operator Leave' },
            ]}
          />
        </div>
      </div>

      <DataTable
        data={filteredAllocs}
        emptyTitle="No active allocations in this window"
        columns={[
          { key: 'allocation_type', label: 'Type', render: (r) => <StatusBadge status={r.allocation_type === 'BREAKDOWN' ? 'CRITICAL' : r.allocation_type === 'MAINTENANCE' ? 'PENDING' : 'CONFIRMED'} label={humanizeEnum(r.allocation_type)} /> },
          { key: 'resource_type', label: 'Resource Type' },
          { key: 'resource_label', label: 'Asset / Operator', render: (r) => <span className="font-medium text-ink">{r.resource_label || r.resource_id}</span> },
          { key: 'booking_code', label: 'Booking / Ref', render: (r) => r.booking_code || r.reference_id || '—' },
          { key: 'farmer_name', label: 'Farmer / Village', render: (r) => r.farmer_name ? `${r.farmer_name} (${r.village_name || '—'})` : 'Operational Block' },
          { key: 'start_time', label: 'Start (IST)', render: (r) => formatDateTimeIST(r.start_time) },
          { key: 'end_time', label: 'End (IST)', render: (r) => formatDateTimeIST(r.end_time) },
          { key: 'notes', label: 'Notes', render: (r) => <span className="text-[12px] text-muted">{r.notes || '—'}</span> },
        ]}
      />

      {operatorLeaves.length > 0 && (
        <div className="rounded-card border border-border bg-card p-4 text-[13px]">
          <div className="mb-1 font-semibold text-ink">Approved Operator Leaves</div>
          {operatorLeaves.map((ol) => (
            <div key={ol.id}>{ol.operator_code} {ol.operator_name}: {formatDateTimeIST(ol.start_time)} → {formatDateTimeIST(ol.end_time)}</div>
          ))}
        </div>
      )}
    </div>
  );
}
