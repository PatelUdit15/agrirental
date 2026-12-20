import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, MapPin, Navigation, Trash2, Calculator, Eye, AlertTriangle, CheckCircle2 } from 'lucide-react';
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
  SearchInput,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
  AgriGeoMap,
} from '../../components/shared/index.js';

export function FarmersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [villageId, setVillageId] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [detailId, setDetailId] = useState(null);
  const [form, setForm] = useState({ fullName: '', phone: '', alternatePhone: '', villageId: '', primaryCrop: 'Soybean', communicationPreference: 'PHONE', address: '', notes: '' });

  const refQ = useQuery({ queryKey: ['booking-reference'], queryFn: () => unwrap(api.get('/booking/reference')), staleTime: 60_000 });
  const q = useQuery({
    queryKey: ['booking-farmers', search, villageId],
    queryFn: () => unwrap(api.get('/booking/farmers', { params: { ...(search ? { search } : {}), ...(villageId ? { villageId } : {}) } })),
  });
  const detailQ = useQuery({
    queryKey: ['booking-farmer-detail', detailId],
    queryFn: () => unwrap(api.get(`/booking/farmers/${detailId}`)),
    enabled: Boolean(detailId),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/farmers', payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-farmers'] });
      setShowCreate(false);
      setForm({ fullName: '', phone: '', alternatePhone: '', villageId: '', primaryCrop: 'Soybean', communicationPreference: 'PHONE', address: '', notes: '' });
      toast.success('Farmer registered');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const ref = refQ.data || { villages: [], crops: [] };

  return (
    <div>
      <PageHeader
        title="Farmer Management"
        subtitle="Permanent digital farmer profiles with duplicate phone protection, fields, booking history & live Khata dues."
        actions={<Button icon={Plus} onClick={() => setShowCreate(true)}>Register Farmer</Button>}
      />

      <div className="mb-4 grid grid-cols-1 gap-3 rounded-card border border-border bg-card p-4 sm:grid-cols-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search name, phone, FRM code, village..." />
        <Select
          value={villageId}
          onChange={(e) => setVillageId(e.target.value)}
          options={[{ value: '', label: 'All Villages' }, ...ref.villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]}
        />
      </div>

      <DataTable
        data={q.data || []}
        columns={[
          { key: 'code', label: 'Farmer ID', render: (r) => <span className="font-mono font-medium text-ink">{r.code}</span> },
          {
            key: 'full_name',
            label: 'Farmer',
            render: (r) => (
              <div>
                <div className="font-medium text-ink">{r.full_name}</div>
                <div className="text-[12px] text-muted">{r.phone} {r.group_name ? `· ${r.group_name}` : ''}</div>
              </div>
            ),
          },
          { key: 'village_name', label: 'Village', render: (r) => `${r.village_name || '—'} (${r.district || ''})` },
          { key: 'primary_crop', label: 'Primary Crop', render: (r) => r.primary_crop || '—' },
          { key: 'field_count', label: 'Fields' },
          { key: 'booking_count', label: 'Bookings' },
          { key: 'outstanding_dues', label: 'Khata Dues', render: (r) => <span className={Number(r.outstanding_dues) > 0 ? 'font-semibold text-danger' : 'text-muted'}>{formatINR(r.outstanding_dues)}</span> },
          {
            key: 'actions',
            label: 'Profile',
            align: 'right',
            render: (r) => <Button variant="outline" size="sm" icon={Eye} onClick={() => setDetailId(r.id)}>View</Button>,
          },
        ]}
      />

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Register New Farmer" size="lg">
        <form onSubmit={(e) => { e.preventDefault(); createMut.mutate(form); }} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input label="Full Name *" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required />
            <Input label="10-Digit Mobile *" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required placeholder="9826XXXXXX" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select label="Village *" required value={form.villageId} onChange={(e) => setForm({ ...form, villageId: e.target.value })} options={[{ value: '', label: 'Select village...' }, ...ref.villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]} />
            <Select label="Primary Crop" value={form.primaryCrop} onChange={(e) => setForm({ ...form, primaryCrop: e.target.value })} options={ref.crops.map((c) => ({ value: c.name, label: c.name }))} />
            <Select label="Preferred Channel" value={form.communicationPreference} onChange={(e) => setForm({ ...form, communicationPreference: e.target.value })} options={[{ value: 'PHONE', label: 'Phone Call' }, { value: 'WHATSAPP', label: 'WhatsApp' }, { value: 'SMS', label: 'SMS' }, { value: 'IN_PERSON', label: 'In Person' }]} />
          </div>
          <Input label="Address / Landmark" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          <Textarea label="Internal Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button type="submit" loading={createMut.isPending}>Register Farmer</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(detailId)} onClose={() => setDetailId(null)} title="Farmer Profile & History" size="lg">
        {detailQ.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : detailQ.data ? (
          <div className="space-y-4 text-[13px]">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-app-bg p-3">
              <div>
                <div className="text-[15px] font-semibold text-ink">{detailQ.data.full_name} ({detailQ.data.code})</div>
                <div className="text-muted">{detailQ.data.phone} · {detailQ.data.village_name} ({detailQ.data.district})</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-muted">Outstanding Khata Balance</div>
                <div className={`text-[16px] font-bold ${detailQ.data.outstandingDues > 0 ? 'text-danger' : 'text-success'}`}>
                  {formatINR(detailQ.data.outstandingDues)}
                </div>
              </div>
            </div>
            <div>
              <h4 className="mb-1.5 font-semibold text-ink">Registered Fields ({detailQ.data.fields.length})</h4>
              <div className="space-y-1.5">
                {detailQ.data.fields.map((f) => (
                  <div key={f.id} className="flex items-center justify-between rounded border border-border px-3 py-2">
                    <span><strong>{f.name}</strong> ({f.code}) · {f.crop_type || '—'}</span>
                    <span>{f.original_area} {f.original_unit} → <strong>{Number(f.standardized_acres).toFixed(2)} acres</strong></span>
                  </div>
                ))}
                {detailQ.data.fields.length === 0 && <div className="text-muted">No fields registered yet.</div>}
              </div>
            </div>
            <div>
              <h4 className="mb-1.5 font-semibold text-ink">Booking History ({detailQ.data.bookings.length})</h4>
              <div className="space-y-1.5">
                {detailQ.data.bookings.map((b) => (
                  <div key={b.id} className="flex items-center justify-between rounded border border-border px-3 py-2">
                    <span><strong>{b.code}</strong> · {b.service_name} · {formatDateIST(b.requested_start)}</span>
                    <StatusBadge status={b.status} />
                  </div>
                ))}
                {detailQ.data.bookings.length === 0 && <div className="text-muted">No bookings yet.</div>}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

// =========================================================================
// INTERACTIVE GEOSPATIAL POLYGON MAPPER (Zero-external-failure SVG + OSM optional)
// =========================================================================

function InteractivePolygonMapper({ centerLat = 22.9718, centerLng = 75.8288, points, setPoints, onCalculated }) {
  const spanDeg = 0.01; // ~1.1 km box around center for crisp local field mapping
  const width = 420;
  const height = 260;

  const toXY = (lng, lat) => {
    const x = ((lng - (centerLng - spanDeg / 2)) / spanDeg) * width;
    const y = (((centerLat + spanDeg / 2) - lat) / spanDeg) * height;
    return { x, y };
  };
  const toLatLng = (x, y) => {
    const lng = (centerLng - spanDeg / 2) + (x / width) * spanDeg;
    const lat = (centerLat + spanDeg / 2) - (y / height) * spanDeg;
    return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
  };

  const handleClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    const y = ((e.clientY - rect.top) / rect.height) * height;
    setPoints((prev) => [...prev, toLatLng(x, y)]);
  };

  const handleUseGps = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude, longitude } = pos.coords;
      setPoints([[longitude - 0.0006, latitude - 0.0004], [longitude + 0.0006, latitude - 0.0004], [longitude + 0.0006, latitude + 0.0004], [longitude - 0.0006, latitude + 0.0004]]);
    });
  };

  const polyStr = points.map(([lng, lat]) => {
    const { x, y } = toXY(lng, lat);
    return `${x},${y}`;
  }).join(' ');

  return (
    <div className="rounded-lg border border-border bg-[#f1f5ef] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <span className="font-medium text-ink">
          <MapPin className="mr-1 inline h-3.5 w-3.5 text-primary" />
          Click canvas to place field boundary vertices (center: {Number(centerLat).toFixed(4)}, {Number(centerLng).toFixed(4)})
        </span>
        <div className="flex gap-1.5">
          <Button type="button" size="sm" variant="outline" icon={Navigation} onClick={handleUseGps}>GPS Box</Button>
          <Button type="button" size="sm" variant="outline" icon={Trash2} onClick={() => setPoints([])}>Clear</Button>
          <Button type="button" size="sm" disabled={points.length < 3} icon={Calculator} onClick={onCalculated}>Calc Area</Button>
        </div>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full cursor-crosshair rounded border border-border bg-white"
        onClick={handleClick}
      >
        {/* Subtle coordinate grid */}
        {[1, 2, 3, 4, 5].map((i) => (
          <React.Fragment key={i}>
            <line x1={(width / 6) * i} y1={0} x2={(width / 6) * i} y2={height} stroke="#E2E8E0" strokeDasharray="3 3" />
            <line x1={0} y1={(height / 6) * i} x2={width} y2={(height / 6) * i} stroke="#E2E8E0" strokeDasharray="3 3" />
          </React.Fragment>
        ))}
        {points.length >= 3 && (
          <polygon points={polyStr} fill="rgba(40, 122, 80, 0.22)" stroke="#287A50" strokeWidth="2" />
        )}
        {points.length === 2 && (
          <polyline points={polyStr} fill="none" stroke="#287A50" strokeWidth="2" />
        )}
        {points.map(([lng, lat], idx) => {
          const { x, y } = toXY(lng, lat);
          return (
            <g key={idx}>
              <circle cx={x} cy={y} r="5" fill="#173F35" stroke="#fff" strokeWidth="1.5" />
              <text x={x + 7} y={y - 5} fontSize="10" fill="#172B22">{idx + 1}</text>
            </g>
          );
        })}
      </svg>
      <p className="mt-1.5 text-[11px] text-muted">
        Offline-safe local projection canvas. Map-calculated area uses spherical excess formula (1 acre = 4,046.8564224 m²) and is labeled <strong>estimated</strong> — not a legal survey.
      </p>
    </div>
  );
}

export function FieldsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [convPreview, setConvPreview] = useState(null);
  const [polyPoints, setPolyPoints] = useState([]);
  const [polyStats, setPolyStats] = useState(null);
  const [ruleForm, setRuleForm] = useState({ district: '', unit: 'BIGHA', toAcreFactor: '', label: '' });
  const [form, setForm] = useState({
    name: '', farmerId: '', villageId: '', originalArea: '', originalUnit: 'BIGHA',
    cropType: 'Soybean', soilType: 'Black Soil', irrigationStatus: 'Rainfed',
    terrainType: 'Flat', roadAccessibility: 'Good', accessInstructions: '',
  });

  const refQ = useQuery({ queryKey: ['booking-reference'], queryFn: () => unwrap(api.get('/booking/reference')), staleTime: 60_000 });
  const farmersQ = useQuery({ queryKey: ['booking-farmers'], queryFn: () => unwrap(api.get('/booking/farmers')) });
  const fieldsQ = useQuery({
    queryKey: ['booking-fields', search],
    queryFn: () => unwrap(api.get('/booking/fields', { params: search ? { search } : {} })),
  });
  const rulesQ = useQuery({ queryKey: ['booking-unit-conversions'], queryFn: () => unwrap(api.get('/booking/unit-conversions')) });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/fields', payload)),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-fields'] });
      setShowCreate(false);
      setPolyPoints([]);
      setPolyStats(null);
      setConvPreview(null);
      if (res.conversion?.verified === false) {
        toast.warning(res.conversion.warning);
      } else {
        toast.success(`Field registered (${res.field.standardized_acres} acres)`);
      }
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const saveRuleMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/unit-conversions', payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-unit-conversions'] });
      setRuleForm({ district: '', unit: 'BIGHA', toAcreFactor: '', label: '' });
      toast.success('Regional conversion factor saved');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const handlePreviewConversion = async () => {
    const v = (refQ.data?.villages || []).find((x) => x.id === form.villageId);
    if (!form.originalArea || !v) return;
    try {
      const data = await unwrap(api.post('/booking/unit-conversions/convert', {
        originalArea: Number(form.originalArea),
        unit: form.originalUnit,
        district: v.district,
      }));
      setConvPreview(data);
    } catch (e) {
      toast.error(extractErrorMessage(e));
    }
  };

  const handleCalcPolygon = async () => {
    try {
      const geojson = { type: 'Polygon', coordinates: [polyPoints] };
      const stats = await unwrap(api.post('/booking/fields/calculate-polygon', { geojsonPolygon: geojson }));
      setPolyStats(stats);
      toast.success(`Estimated map area: ${stats.acres} acres (${stats.hectares} ha)`);
    } catch (e) {
      toast.error(extractErrorMessage(e));
    }
  };

  if (fieldsQ.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (fieldsQ.error) return <ErrorState message={extractErrorMessage(fieldsQ.error)} onRetry={fieldsQ.refetch} />;

  const ref = refQ.data || { villages: [], crops: [] };
  const selectedVillage = ref.villages.find((v) => v.id === form.villageId);

  return (
    <div>
      <PageHeader
        title="Fields & Land Mapping"
        subtitle="District-specific bigha-to-acre conversion, preserved original units & offline-safe polygon area estimator."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" icon={Calculator} onClick={() => setShowRules(true)}>Regional Bigha Rules</Button>
            <Button icon={Plus} onClick={() => setShowCreate(true)}>Register Field</Button>
          </div>
        }
      />

      <div className="mb-4 max-w-md">
        <SearchInput value={search} onChange={setSearch} placeholder="Search field name, code, farmer, village..." />
      </div>

      <DataTable
        data={fieldsQ.data || []}
        columns={[
          { key: 'code', label: 'Field ID', render: (r) => <span className="font-mono font-medium">{r.code}</span> },
          { key: 'name', label: 'Field / Farmer', render: (r) => <div><div className="font-medium text-ink">{r.name}</div><div className="text-[12px] text-muted">{r.farmer_name} ({r.farmer_code})</div></div> },
          { key: 'village_name', label: 'Village / District', render: (r) => `${r.village_name || '—'} (${r.district || '—'})` },
          {
            key: 'area',
            label: 'Declared → Standardized',
            render: (r) => (
              <div className="text-[12px]">
                <div>{r.original_area} {r.original_unit} × {r.conversion_factor || '?'} = <strong>{Number(r.standardized_acres).toFixed(2)} ac</strong></div>
                {r.map_estimated_acres && <div className="text-info">Map est.: {Number(r.map_estimated_acres).toFixed(2)} ac</div>}
              </div>
            ),
          },
          { key: 'crop_type', label: 'Crop / Soil', render: (r) => `${r.crop_type || '—'} ${r.soil_type ? `· ${r.soil_type}` : ''}` },
          {
            key: 'verified',
            label: 'Status',
            render: (r) => r.area_verified ? <StatusBadge status="ACTIVE" label="Verified" /> : <StatusBadge status="OVERDUE" label="Unverified Factor" />,
          },
        ]}
      />

      {/* Register Field + Polygon Modal */}
      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Register Field with Regional Conversion & Map Polygon" size="xl">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMut.mutate({
              ...form,
              originalArea: Number(form.originalArea),
              geojsonPolygon: polyPoints.length >= 3 ? { type: 'Polygon', coordinates: [polyPoints] } : null,
            });
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Input label="Field Name *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required placeholder="North Black Soil Plot" />
            <Select label="Farmer *" required value={form.farmerId} onChange={(e) => setForm({ ...form, farmerId: e.target.value })} options={[{ value: '', label: 'Select farmer...' }, ...(farmersQ.data || []).map((f) => ({ value: f.id, label: `${f.full_name} (${f.code})` }))]} />
            <Select label="Village *" required value={form.villageId} onChange={(e) => setForm({ ...form, villageId: e.target.value })} options={[{ value: '', label: 'Select village...' }, ...ref.villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]} />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <Input label="Original Area *" type="number" step="0.01" value={form.originalArea} onChange={(e) => setForm({ ...form, originalArea: e.target.value })} required placeholder="e.g. 12" />
            <Select label="Unit" value={form.originalUnit} onChange={(e) => setForm({ ...form, originalUnit: e.target.value })} options={[{ value: 'BIGHA', label: 'Bigha (District-specific)' }, { value: 'ACRE', label: 'Acre' }, { value: 'HECTARE', label: 'Hectare' }, { value: 'SQUARE_METER', label: 'Square Metre' }]} />
            <Select label="Crop" value={form.cropType} onChange={(e) => setForm({ ...form, cropType: e.target.value })} options={ref.crops.map((c) => ({ value: c.name, label: c.name }))} />
            <div className="flex items-end">
              <Button type="button" variant="outline" icon={Calculator} onClick={handlePreviewConversion}>Preview Acres</Button>
            </div>
          </div>

          {convPreview && (
            <div className={`flex items-center gap-2 rounded-lg border p-3 text-[13px] ${convPreview.verified ? 'border-success/40 bg-[#dcfce7]/40' : 'border-warning/40 bg-[#fef3c7]/50'}`}>
              {convPreview.verified ? <CheckCircle2 className="h-4 w-4 text-success" /> : <AlertTriangle className="h-4 w-4 text-warning" />}
              <span>
                {convPreview.verified
                  ? `${convPreview.originalArea} ${convPreview.originalUnit} × ${convPreview.conversionFactor} (${convPreview.label}) = ${convPreview.standardizedAcres} acres`
                  : convPreview.warning}
              </span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Select label="Soil Type" value={form.soilType} onChange={(e) => setForm({ ...form, soilType: e.target.value })} options={[{ value: 'Black Soil', label: 'Black Soil' }, { value: 'Alluvial', label: 'Alluvial' }, { value: 'Clay Loam', label: 'Clay Loam' }, { value: 'Sandy Loam', label: 'Sandy Loam' }]} />
            <Select label="Irrigation" value={form.irrigationStatus} onChange={(e) => setForm({ ...form, irrigationStatus: e.target.value })} options={[{ value: 'Rainfed', label: 'Rainfed' }, { value: 'Tubewell', label: 'Tubewell' }, { value: 'Canal', label: 'Canal' }, { value: 'Drip', label: 'Drip' }]} />
            <Select label="Road Access" value={form.roadAccessibility} onChange={(e) => setForm({ ...form, roadAccessibility: e.target.value })} options={[{ value: 'Good', label: 'Good (Direct Tractor)' }, { value: 'Narrow', label: 'Narrow Culvert' }, { value: 'Difficult After Rain', label: 'Difficult After Rain' }]} />
          </div>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-[13px] font-semibold text-ink">Draw Field Boundary on Real Map (OpenStreetMap)</div>
              {polyPoints.length >= 3 && (
                <Button type="button" size="sm" variant="outline" icon={Calculator} onClick={handleCalcPolygon}>
                  Verify Area on Backend
                </Button>
              )}
            </div>
            <AgriGeoMap
              center={[Number(selectedVillage?.latitude || 22.7196), Number(selectedVillage?.longitude || 75.8577)]}
              zoom={selectedVillage?.latitude ? 14 : 11}
              height={300}
              editable
              onPolygonChange={(geojson) => {
                if (geojson?.coordinates?.[0]) {
                  setPolyPoints(geojson.coordinates[0]);
                } else {
                  setPolyPoints([]);
                  setPolyStats(null);
                }
              }}
              onEntranceSelect={(coords) => {
                setForm((f) => ({ ...f, entranceLat: coords.latitude, entranceLng: coords.longitude }));
                toast.success(`Entrance marked: ${coords.latitude}, ${coords.longitude}`);
              }}
              entrance={form.entranceLat && form.entranceLng ? { latitude: form.entranceLat, longitude: form.entranceLng } : null}
            />
            {polyStats && (
              <div className="rounded border border-info/30 bg-[#eff6ff]/60 px-3 py-2 text-[12px] text-ink">
                <strong>Backend Verified Map Estimate:</strong> {polyStats.acres} acres ({polyStats.sqMetres} m² / {polyStats.hectares} ha) — Centroid: {polyStats.centroid.latitude}, {polyStats.centroid.longitude}
                <span className="ml-2 text-muted">(Estimate only, not a certified land survey)</span>
              </div>
            )}
          </div>

          <Textarea label="Access Instructions / Landmark" value={form.accessInstructions} onChange={(e) => setForm({ ...form, accessInstructions: e.target.value })} rows={2} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setShowCreate(false)}>Cancel</Button>
            <Button type="submit" loading={createMut.isPending}>Save Field</Button>
          </div>
        </form>
      </Modal>

      {/* Regional Conversion Rules Modal */}
      <Modal open={showRules} onClose={() => setShowRules(false)} title="District-Specific Area Conversion Rules" size="lg">
        <div className="space-y-4">
          <DataTable
            data={rulesQ.data || []}
            columns={[
              { key: 'district', label: 'District' },
              { key: 'unit', label: 'Unit' },
              { key: 'to_acre_factor', label: 'Acres per Unit' },
              { key: 'label', label: 'Label' },
            ]}
          />
          <form onSubmit={(e) => { e.preventDefault(); saveRuleMut.mutate({ ...ruleForm, toAcreFactor: Number(ruleForm.toAcreFactor) }); }} className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-4">
            <Input label="District *" value={ruleForm.district} onChange={(e) => setRuleForm({ ...ruleForm, district: e.target.value })} required placeholder="e.g. Ratlam" />
            <Select label="Unit" value={ruleForm.unit} onChange={(e) => setRuleForm({ ...ruleForm, unit: e.target.value })} options={[{ value: 'BIGHA', label: 'BIGHA' }, { value: 'HECTARE', label: 'HECTARE' }, { value: 'ACRE', label: 'ACRE' }]} />
            <Input label="Acres / Unit *" type="number" step="0.0001" value={ruleForm.toAcreFactor} onChange={(e) => setRuleForm({ ...ruleForm, toAcreFactor: e.target.value })} required placeholder="0.625" />
            <div className="flex items-end"><Button type="submit" loading={saveRuleMut.isPending}>Save Rule</Button></div>
          </form>
        </div>
      </Modal>
    </div>
  );
}
