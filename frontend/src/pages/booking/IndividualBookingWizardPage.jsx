import React, { useState, useEffect } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Tractor,
  UserCheck,
  Fuel,
  CloudRain,
  Navigation,
  Copy,
  Clock,
  ShieldCheck,
} from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  Input,
  Select,
  Textarea,
  StatusBadge,
  AgriGeoMap,
} from '../../components/shared/index.js';

function defaultStartLocal() {
  const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
}

export default function IndividualBookingWizardPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();

  const [step, setStep] = useState(1);
  const [form, setForm] = useState({
    inquiryId: searchParams.get('inquiryId') || '',
    farmerId: searchParams.get('farmerId') || '',
    fieldId: '',
    serviceId: searchParams.get('serviceId') || '',
    cropType: 'Soybean',
    estimatedQuantity: '',
    requestedStart: defaultStartLocal(),
    urgency: 'NORMAL',
    agreedRateOverride: '',
    discountAmount: '0',
    paymentAgreement: 'STANDARD',
    notes: '',
    includeLiveWeather: true,
    acknowledgeWeatherReview: false,
  });
  const [recResult, setRecResult] = useState(null);
  const [selectedCombo, setSelectedCombo] = useState(null);
  const [manualSel, setManualSel] = useState({ primaryId: '', attachmentId: '', operatorId: '' });
  const [confirmedResult, setConfirmedResult] = useState(null);

  const refQ = useQuery({ queryKey: ['booking-reference'], queryFn: () => unwrap(api.get('/booking/reference')), staleTime: 60_000 });
  const farmersQ = useQuery({ queryKey: ['booking-farmers'], queryFn: () => unwrap(api.get('/booking/farmers')) });
  const fieldsQ = useQuery({
    queryKey: ['booking-fields-farmer', form.farmerId],
    queryFn: () => unwrap(api.get('/booking/fields', { params: { farmerId: form.farmerId } })),
    enabled: Boolean(form.farmerId),
  });

  const selectedService = (refQ.data?.services || []).find((s) => s.id === form.serviceId);
  const selectedField = (fieldsQ.data || []).find((f) => f.id === form.fieldId);
  const selectedFarmer = (farmersQ.data || []).find((f) => f.id === form.farmerId);

  // Auto-fill estimated quantity when field or service changes
  useEffect(() => {
    if (selectedField && selectedService) {
      if (selectedService.billing_unit === 'PER_ACRE' && !form.estimatedQuantity) {
        setForm((p) => ({ ...p, estimatedQuantity: String(Number(selectedField.standardized_acres || 1)), cropType: selectedField.crop_type || p.cropType }));
      } else if (selectedService.billing_unit === 'PER_HOUR' && !form.estimatedQuantity) {
        setForm((p) => ({ ...p, estimatedQuantity: '3' }));
      } else if (selectedService.billing_unit === 'PER_DAY' && !form.estimatedQuantity) {
        setForm((p) => ({ ...p, estimatedQuantity: '2' }));
      }
    }
  }, [form.fieldId, form.serviceId, selectedField, selectedService]);

  const recMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/scheduling/recommend', payload)),
    onSuccess: (data) => {
      setRecResult(data);
      const top = data.recommendations?.[0] || null;
      setSelectedCombo(top);
      setManualSel({
        primaryId: top?.primaryEquipment?.id || '',
        attachmentId: top?.attachmentEquipment?.id || '',
        operatorId: top?.operator?.id || '',
      });
      setStep(3);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const saveMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/booking/bookings', payload)),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-queue'] });
      qc.invalidateQueries({ queryKey: ['booking-inquiries'] });
      setConfirmedResult(data);
      toast.success(`Booking ${data.code} — ${data.status}`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const handleRunScheduler = () => {
    if (!form.farmerId || !form.fieldId || !form.serviceId || !form.requestedStart) {
      toast.error('Please select farmer, field, service and start time.');
      return;
    }
    recMut.mutate({
      serviceId: form.serviceId,
      fieldId: form.fieldId,
      cropType: form.cropType || undefined,
      estimatedQuantity: Number(form.estimatedQuantity || 1),
      requestedStart: new Date(form.requestedStart).toISOString(),
      includeLiveWeather: form.includeLiveWeather,
    });
  };

  const handleSubmit = (action) => {
    saveMut.mutate({
      action,
      inquiryId: form.inquiryId || null,
      farmerId: form.farmerId,
      fieldId: form.fieldId,
      serviceId: form.serviceId,
      estimatedQuantity: Number(form.estimatedQuantity || 1),
      requestedStart: selectedCombo?.requestedStart || new Date(form.requestedStart).toISOString(),
      requestedEnd: selectedCombo?.requestedEnd || null,
      cropType: form.cropType || null,
      urgency: form.urgency,
      primaryEquipmentId: action === 'CONFIRM' ? (manualSel.primaryId || selectedCombo?.primaryEquipment?.id) : null,
      attachmentEquipmentId: action === 'CONFIRM' ? (manualSel.attachmentId || selectedCombo?.attachmentEquipment?.id || null) : null,
      operatorId: action === 'CONFIRM' ? (manualSel.operatorId || selectedCombo?.operator?.id || null) : null,
      agreedRateOverride: form.agreedRateOverride ? Number(form.agreedRateOverride) : null,
      discountAmount: Number(form.discountAmount || 0),
      paymentAgreement: form.paymentAgreement,
      acknowledgeWeatherReview: Boolean(form.acknowledgeWeatherReview),
      notes: form.notes || null,
      waitlistReason: action === 'WAITLIST' ? (recResult?.blockingReasons?.join('; ') || 'Manager waitlisted') : null,
    });
  };

  const appliedRate = form.agreedRateOverride ? Number(form.agreedRateOverride) : Number(selectedService?.standard_rate || 0);
  const estCharge = Math.max(0, Number(form.estimatedQuantity || 0) * appliedRate - Number(form.discountAmount || 0));

  if (confirmedResult) {
    return (
      <div className="mx-auto max-w-2xl rounded-card border border-border bg-card p-6">
        <div className="mb-4 flex items-center gap-3">
          <CheckCircle2 className="h-8 w-8 text-success" />
          <div>
            <h2 className="text-[20px] font-semibold text-ink">Booking {confirmedResult.code} — {confirmedResult.status}</h2>
            <p className="text-[13px] text-muted">Saved transactionally in PostgreSQL with rate snapshot & queue tracking.</p>
          </div>
        </div>
        {confirmedResult.allocatedItems?.length > 0 && (
          <div className="mb-4 rounded-lg border border-border bg-app-bg p-3 text-[13px]">
            <div className="mb-1 font-semibold text-ink">Locked Resources (GiST Overlap Guard)</div>
            <ul className="list-inside list-disc text-muted">
              {confirmedResult.allocatedItems.map((it) => <li key={it.resourceId}>{it.label}</li>)}
            </ul>
          </div>
        )}
        {confirmedResult.refuelTask && (
          <div className="mb-4 rounded-lg border border-warning/40 bg-[#fef3c7]/50 p-3 text-[13px]">
            <strong>Refueling Plan Created ({confirmedResult.refuelTask.task_code}):</strong> {confirmedResult.refuelTask.required_litres} L reserved from depot (Est. {formatINR(confirmedResult.refuelTask.estimated_cost_inr)}).
          </div>
        )}
        {confirmedResult.hindiMessage && (
          <div className="mb-4 rounded-lg border border-primary/30 bg-secondary/40 p-3">
            <div className="mb-1 flex items-center justify-between text-[12px] font-semibold text-ink">
              <span>Copyable Hindi Confirmation Message (for WhatsApp / SMS)</span>
              <Button size="sm" variant="outline" icon={Copy} onClick={() => { navigator.clipboard?.writeText(confirmedResult.hindiMessage); toast.success('Hindi message copied'); }}>
                Copy
              </Button>
            </div>
            <p className="text-[13px] text-ink">{confirmedResult.hindiMessage}</p>
          </div>
        )}
        <div className="flex gap-2">
          <Button onClick={() => navigate('/booking/list')}>View All Bookings</Button>
          <Button variant="outline" onClick={() => { setConfirmedResult(null); setRecResult(null); setSelectedCombo(null); setStep(1); }}>
            Create Another Booking
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="New Individual Booking Wizard"
        subtitle="Multi-step workflow with regional conversion, weather rules, fuel check, travel buffers & explainable atomic allocation."
      />

      {/* Stepper */}
      <div className="mb-5 flex flex-wrap gap-2">
        {[
          { n: 1, label: '1. Farmer & Field' },
          { n: 2, label: '2. Service & Time' },
          { n: 3, label: '3. Machines, Operators & Rates' },
          { n: 4, label: '4. Review & Confirm' },
        ].map((s) => (
          <button
            key={s.n}
            type="button"
            onClick={() => (s.n <= 2 || recResult) && setStep(s.n)}
            className={`rounded-lg border px-3.5 py-2 text-[13px] font-medium transition-colors ${
              step === s.n ? 'border-primary bg-primary text-white' : 'border-border bg-card text-muted hover:text-ink'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Step 1: Farmer & Field */}
      {step === 1 && (
        <div className="rounded-card border border-border bg-card p-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Select Farmer *"
              value={form.farmerId}
              onChange={(e) => setForm({ ...form, farmerId: e.target.value, fieldId: '' })}
              options={[{ value: '', label: 'Select farmer...' }, ...(farmersQ.data || []).map((f) => ({ value: f.id, label: `${f.full_name} (${f.code} · ${f.phone})` }))]}
            />
            <Select
              label="Select Registered Field *"
              value={form.fieldId}
              onChange={(e) => setForm({ ...form, fieldId: e.target.value, estimatedQuantity: '' })}
              disabled={!form.farmerId}
              options={[{ value: '', label: form.farmerId ? 'Select field...' : 'Select farmer first' }, ...(fieldsQ.data || []).map((f) => ({ value: f.id, label: `${f.name} (${Number(f.standardized_acres).toFixed(2)} ac · ${f.village_name})` }))]}
            />
          </div>
          {selectedField && (
            <div className={`rounded-lg border p-3 text-[13px] ${selectedField.area_verified ? 'border-success/30 bg-[#dcfce7]/30' : 'border-warning/40 bg-[#fef3c7]/50'}`}>
              <strong>Field Summary:</strong> {selectedField.name} — {selectedField.original_area} {selectedField.original_unit} × {selectedField.conversion_factor} = <strong>{Number(selectedField.standardized_acres).toFixed(2)} acres</strong> · Crop: {selectedField.crop_type || '—'} · Soil: {selectedField.soil_type || '—'}
              {!selectedField.area_verified && <div className="mt-1 font-medium text-warning">Area unverified! Configure district bigha conversion before confirming per-acre booking.</div>}
            </div>
          )}
          <div className="flex justify-end">
            <Button disabled={!form.farmerId || !form.fieldId} onClick={() => setStep(2)}>Next: Service & Time</Button>
          </div>
        </div>
      )}

      {/* Step 2: Service, Crop, Date/Time & Urgency */}
      {step === 2 && (
        <div className="rounded-card border border-border bg-card p-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Select
              label="Rental Service *"
              value={form.serviceId}
              onChange={(e) => setForm({ ...form, serviceId: e.target.value, estimatedQuantity: '' })}
              options={[{ value: '', label: 'Select service...' }, ...(refQ.data?.services || []).map((s) => ({ value: s.id, label: `${s.name} (${s.standard_rate ? `₹${s.standard_rate}/${humanizeEnum(s.billing_unit).replace('Per ', '')}` : 'Rate TBD'})` }))]}
            />
            <Select
              label="Crop"
              value={form.cropType}
              onChange={(e) => setForm({ ...form, cropType: e.target.value })}
              options={(refQ.data?.crops || []).map((c) => ({ value: c.name, label: c.name }))}
            />
            <Select
              label="Urgency"
              value={form.urgency}
              onChange={(e) => setForm({ ...form, urgency: e.target.value })}
              options={[{ value: 'LOW', label: 'Low' }, { value: 'NORMAL', label: 'Normal' }, { value: 'HIGH', label: 'High' }, { value: 'URGENT', label: 'Urgent' }]}
            />
          </div>
          {selectedService && (
            <div className="rounded-lg border border-border bg-app-bg p-3 text-[12px] text-muted">
              <strong className="text-ink">Required Resources:</strong>{' '}
              {(selectedService.requiredResources || []).map((r) => `${r.quantity}× ${humanizeEnum(r.resource_kind)}`).join(' + ')}
              {' · '}Operator included: <strong>{selectedService.includes_operator ? 'Yes' : 'No (Self-service)'}</strong>
              {' · '}Diesel included in rate: <strong>{selectedService.includes_fuel ? 'Yes (Do not double-charge)' : 'No'}</strong>
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input
              label={`Estimated Quantity (${selectedService ? humanizeEnum(selectedService.billing_unit) : 'Units'}) *`}
              type="number"
              step="0.1"
              value={form.estimatedQuantity}
              onChange={(e) => setForm({ ...form, estimatedQuantity: e.target.value })}
            />
            <Input
              label="Requested Start Date & Time *"
              type="datetime-local"
              value={form.requestedStart}
              onChange={(e) => setForm({ ...form, requestedStart: e.target.value })}
            />
            <Input
              label="Agreed Rate Override (₹, optional)"
              type="number"
              step="1"
              value={form.agreedRateOverride}
              onChange={(e) => setForm({ ...form, agreedRateOverride: e.target.value })}
              placeholder={selectedService?.standard_rate || 'Set rate (required for Straw Reaper)'}
            />
          </div>
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={form.includeLiveWeather} onChange={(e) => setForm({ ...form, includeLiveWeather: e.target.checked })} />
            Fetch live Open-Meteo weather forecast (falls back gracefully to DB observations if offline)
          </label>
          <Textarea label="Special Instructions / Field Notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} rows={2} />
          <div className="flex justify-between">
            <Button variant="outline" onClick={() => setStep(1)}>Back</Button>
            <Button icon={Sparkles} loading={recMut.isPending} onClick={handleRunScheduler}>
              Check Weather, Fuel & Run Smart Scheduler
            </Button>
          </div>
        </div>
      )}

      {/* Step 3: Machines, Operators, Rates & Weather Readiness */}
      {step === 3 && recResult && (
        <div className="space-y-4">
          {/* Rate & Service Charge Summary Banner */}
          <div className="rounded-card border border-primary/30 bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wide text-muted">Service & Pricing Summary</div>
                <div className="text-[16px] font-semibold text-ink">
                  {recResult.service.name} ·{' '}
                  <span className="text-primary">
                    {appliedRate > 0 ? `${formatINR(appliedRate)} / ${humanizeEnum(recResult.service.billingUnit).replace('Per ', '')}` : 'Custom Rate Required'}
                  </span>
                </div>
                <div className="mt-0.5 text-[12px] text-muted">
                  Qty: <strong>{form.estimatedQuantity}</strong> · Est. Work Duration: <strong>{recResult.estimatedDuration.productiveHours} hrs</strong> ·{' '}
                  {recResult.service.includesOperator ? 'Operator Included' : 'Self-Service (No Operator)'} ·{' '}
                  {recResult.service.includesFuel ? 'Diesel Included' : 'Diesel Separate'}
                </div>
              </div>
              <div className="rounded-lg border border-primary/30 bg-secondary/40 px-4 py-2 text-right">
                <div className="text-[11px] text-muted">Estimated Total</div>
                <div className="text-[20px] font-bold text-primary">{appliedRate > 0 ? formatINR(estCharge) : 'Rate TBD'}</div>
              </div>
            </div>
          </div>

          {/* Fleet & Operator Live Availability Summary (shows both available AND why others are busy/broken) */}
          <div className="rounded-card border border-border bg-card p-4">
            <div className="mb-2 text-[14px] font-semibold text-ink">Live Machine & Operator Availability for Selected Window</div>
            <div className="grid grid-cols-1 gap-4 text-[12px] md:grid-cols-3">
              <div>
                <div className="mb-1 font-semibold text-muted">Primary Machines ({(recResult.availablePrimaries || []).length} / {(recResult.allPrimaries || []).length} available)</div>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {(recResult.allPrimaries || []).map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1">
                      <span className="font-medium text-ink">{m.code}</span>
                      <span className={m.eligible ? 'text-success font-medium' : 'text-danger text-right'}>{m.eligible ? m.reason : m.reason}</span>
                    </div>
                  ))}
                  {(recResult.allPrimaries || []).length === 0 && <div className="text-muted">No machines found for this category.</div>}
                </div>
              </div>
              <div>
                <div className="mb-1 font-semibold text-muted">Attachments ({(recResult.availableAttachments || []).length} / {(recResult.allAttachments || []).length} available)</div>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {(recResult.allAttachments || []).map((a) => (
                    <div key={a.id} className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1">
                      <span className="font-medium text-ink">{a.code}</span>
                      <span className={a.eligible ? 'text-success font-medium' : 'text-danger text-right'}>{a.reason}</span>
                    </div>
                  ))}
                  {(recResult.allAttachments || []).length === 0 && <div className="text-muted">No separate attachment required.</div>}
                </div>
              </div>
              <div>
                <div className="mb-1 font-semibold text-muted">Operators ({(recResult.availableOperators || []).length} / {(recResult.allOperators || []).length} qualified & free)</div>
                <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                  {(recResult.allOperators || []).map((o) => (
                    <div key={o.id} className="flex items-center justify-between gap-2 rounded border border-border px-2 py-1">
                      <span className="font-medium text-ink">{o.code} {o.name}</span>
                      <span className={o.eligible ? 'text-success font-medium' : 'text-danger text-right'}>{o.reason}</span>
                    </div>
                  ))}
                  {(recResult.allOperators || []).length === 0 && <div className="text-muted">Self-service (no operator required).</div>}
                </div>
              </div>
            </div>
          </div>

          {/* Direct Machine / Attachment / Operator Picker */}
          <div className="rounded-card border border-border bg-card p-4">
            <div className="mb-2 text-[14px] font-semibold text-ink">Select or Customize Machine, Attachment & Operator</div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Select
                label="Available Machine"
                value={manualSel.primaryId}
                onChange={(e) => setManualSel((p) => ({ ...p, primaryId: e.target.value }))}
                options={[
                  { value: '', label: 'Select machine...' },
                  ...(recResult.availablePrimaries || []).map((m) => ({
                    value: m.id,
                    label: `${m.code} — ${m.name}${m.currentEstimatedL != null ? ` (${m.currentEstimatedL}L)` : ''}`,
                  })),
                ]}
              />
              {(recResult.availableAttachments || []).length > 0 && (
                <Select
                  label="Compatible Attachment"
                  value={manualSel.attachmentId}
                  onChange={(e) => setManualSel((p) => ({ ...p, attachmentId: e.target.value }))}
                  options={[
                    { value: '', label: 'Select attachment...' },
                    ...(recResult.availableAttachments || []).map((a) => ({
                      value: a.id,
                      label: `${a.code} — ${a.name}`,
                    })),
                  ]}
                />
              )}
              {(recResult.availableOperators || []).length > 0 && (
                <Select
                  label="Qualified Operator"
                  value={manualSel.operatorId}
                  onChange={(e) => setManualSel((p) => ({ ...p, operatorId: e.target.value }))}
                  options={[
                    { value: '', label: 'Select operator...' },
                    ...(recResult.availableOperators || []).map((o) => ({
                      value: o.id,
                      label: `${o.code} — ${o.name} (${o.jobsToday || 0} jobs today)`,
                    })),
                  ]}
                />
              )}
            </div>
          </div>

          {/* Weather Banner + Override Toggle */}
          <div className={`rounded-card border p-4 text-[13px] ${recResult.weather.decision === 'WEATHER_BLOCKED' ? 'border-danger/40 bg-[#fee2e2]/40' : recResult.weather.decision === 'CAUTION' ? 'border-warning/40 bg-[#fef3c7]/50' : 'border-success/30 bg-[#dcfce7]/30'}`}>
            <div className="flex items-center gap-2 font-semibold text-ink">
              <CloudRain className="h-4 w-4" />
              Weather Decision: {recResult.weather.decision} (Source: {recResult.weather.source} · Cum. Rain: {recResult.weather.cumulativeRainMm} mm)
            </div>
            {recResult.weather.reasons.map((r, i) => <div key={i} className="mt-1 text-muted">{r}</div>)}
            {recResult.weather.decision === 'WEATHER_BLOCKED' && (
              <label className="mt-2.5 flex items-center gap-2 font-medium text-ink">
                <input
                  type="checkbox"
                  checked={form.acknowledgeWeatherReview}
                  onChange={(e) => setForm((p) => ({ ...p, acknowledgeWeatherReview: e.target.checked }))}
                />
                Acknowledge weather advisory & allow booking confirmation anyway (Manager Override)
              </label>
            )}
          </div>

          {/* Geospatial Field & Route Overview (OpenStreetMap) */}
          {(() => {
            const lat = recResult.destinationCoords?.latitude ?? (selectedField?.latitude != null ? Number(selectedField.latitude) : null);
            const lng = recResult.destinationCoords?.longitude ?? (selectedField?.longitude != null ? Number(selectedField.longitude) : null);
            const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);
            const route = recResult.routePreview;
            return (
              <div className="rounded-card border border-border bg-card p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[14px] font-semibold text-ink">Field Location, Boundary & Route (OpenStreetMap)</div>
                  {route && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className={`rounded px-2 py-0.5 font-medium ${route.isRoadVerified ? 'bg-[#dcfce7] text-success' : 'bg-[#fef3c7] text-warning'}`}>
                        {route.isRoadVerified ? `Verified Road (${route.provider})` : 'Estimated Road (Haversine × 1.28)'}
                      </span>
                      <span className="text-muted">{route.distanceKm} km · ~{route.travelMinutes} min</span>
                    </div>
                  )}
                </div>
                {hasCoords || selectedField?.geojson_polygon ? (
                  <AgriGeoMap
                    center={hasCoords ? [lat, lng] : [22.7196, 75.8577]}
                    zoom={14}
                    height={280}
                    polygon={selectedField?.geojson_polygon || null}
                    routeCoords={route?.geometry || null}
                    markers={
                      hasCoords
                        ? [{ lat, lng, label: selectedField?.name || 'Selected Field', kind: 'field', popup: `${Number(selectedField?.standardized_acres || 0).toFixed(2)} acres` }]
                        : []
                    }
                  />
                ) : (
                  <div className="rounded border border-warning/30 bg-[#fef3c7]/40 p-3 text-[12px] text-ink">
                    Field coordinates have not been configured yet. Using village/depot fallback for travel and weather estimates.
                  </div>
                )}
              </div>
            );
          })()}

          {/* Hourly Weather Forecast Timeline (Open-Meteo) */}
          {recResult.hourlyWeather?.hourlyBreakdown?.length > 0 && (
            <div className="rounded-card border border-border bg-card p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <div className="font-semibold text-ink">Hourly Window Weather Forecast ({recResult.hourlyWeather.source})</div>
                <span className="text-[11px] text-muted">{recResult.hourlyWeather.dataNote}</span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6">
                {recResult.hourlyWeather.hourlyBreakdown.map((h) => (
                  <div
                    key={h.time}
                    className={`rounded border p-2 text-[11px] ${
                      h.status === 'WEATHER_BLOCKED'
                        ? 'border-danger/40 bg-[#fee2e2]/40'
                        : h.status === 'CAUTION'
                        ? 'border-warning/40 bg-[#fef3c7]/40'
                        : 'border-success/30 bg-[#f0fdf4]/50'
                    }`}
                  >
                    <div className="font-semibold text-ink">{h.time.slice(11, 16)} IST</div>
                    <div>{h.temperatureC ?? '—'}°C · Rain {h.precipitationMm ?? 0} mm</div>
                    <div className="text-muted">Prob {h.precipitationProbPct ?? '—'}% · Wind {h.windSpeedKmph ?? '—'}</div>
                    {h.soilMoisture != null && <div className="text-muted">Soil est. {h.soilMoisture}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {recResult.missingData?.length > 0 && (
            <div className="rounded-card border border-warning/40 bg-[#fef3c7]/40 p-3 text-[12px]">
              <div className="font-semibold text-warning">Missing / Unverified Data Advisories</div>
              <ul className="mt-1 list-inside list-disc text-ink">
                {recResult.missingData.map((m, i) => <li key={i}>{m}</li>)}
              </ul>
            </div>
          )}

          {recResult.rejectionsSummary?.compatibility?.length > 0 && (
            <div className="rounded-card border border-danger/30 bg-[#fee2e2]/30 p-3 text-[12px]">
              <div className="font-semibold text-danger">Compatibility Rejections</div>
              <ul className="mt-1 list-inside list-disc text-ink">
                {recResult.rejectionsSummary.compatibility.map((c, i) => <li key={i}>{c}</li>)}
              </ul>
            </div>
          )}

          {recResult.blockingReasons?.length > 0 && !form.acknowledgeWeatherReview && (
            <div className="rounded-card border border-danger/40 bg-[#fee2e2]/30 p-4 text-[13px]">
              <div className="mb-1 flex items-center gap-2 font-semibold text-danger">
                <AlertTriangle className="h-4 w-4" /> Blocking Conditions Detected
              </div>
              <ul className="list-inside list-disc space-y-1 text-ink">
                {recResult.blockingReasons.map((b, i) => <li key={i}>{b}</li>)}
              </ul>
              {recResult.alternativeSuggestions?.length > 0 && (
                <div className="mt-2 rounded bg-white p-2 text-[12px] text-muted">
                  <strong className="text-ink">Alternative Valid Start Times:</strong> {recResult.alternativeSuggestions.join(' | ')}
                </div>
              )}
            </div>
          )}

          {/* Ranked Combinations */}
          <div className="space-y-3">
            <h3 className="text-[15px] font-semibold text-ink">
              Recommended Machine & Operator Combinations ({recResult.recommendations.length})
            </h3>
            {recResult.recommendations.map((rec, idx) => {
              const isSelected = selectedCombo === rec;
              const canConfirmThis = (rec.readyToConfirm || (form.acknowledgeWeatherReview && rec.fuel.status !== 'INSUFFICIENT_FUEL'));
              return (
                <div
                  key={idx}
                  onClick={() => {
                    setSelectedCombo(rec);
                    setManualSel({
                      primaryId: rec.primaryEquipment?.id || '',
                      attachmentId: rec.attachmentEquipment?.id || '',
                      operatorId: rec.operator?.id || '',
                    });
                  }}
                  className={`cursor-pointer rounded-card border p-4 transition-colors ${isSelected ? 'border-primary bg-secondary/25' : 'border-border bg-card hover:border-primary/50'}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3 text-[14px] font-semibold text-ink">
                      <span className="rounded bg-primary px-2 py-0.5 text-[11px] text-white">#{idx + 1} · Score {rec.score}</span>
                      <span className="flex items-center gap-1">
                        <Tractor className="h-4 w-4 text-primary" />
                        {rec.primaryEquipment.code} ({rec.primaryEquipment.name})
                        {rec.attachmentEquipment ? ` + ${rec.attachmentEquipment.code} (${rec.attachmentEquipment.name})` : ''}
                      </span>
                      {rec.operator && <span className="flex items-center gap-1"><UserCheck className="h-4 w-4 text-info" /> {rec.operator.code} ({rec.operator.name})</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-secondary px-2 py-0.5 text-[12px] font-bold text-primary">
                        {appliedRate > 0 ? `${formatINR(appliedRate)}/${humanizeEnum(recResult.service.billingUnit).replace('Per ', '')} → Est. ${formatINR(estCharge)}` : 'Rate TBD'}
                      </span>
                      <StatusBadge status={rec.fuel.status === 'READY' || rec.fuel.status === 'NOT_APPLICABLE' ? 'ACTIVE' : 'OVERDUE'} label={`Fuel: ${humanizeEnum(rec.fuel.status)}`} />
                      <StatusBadge status={canConfirmThis ? 'CONFIRMED' : 'WAITLISTED'} label={canConfirmThis ? 'Ready' : 'Weather Block'} />
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-1 gap-2 text-[12px] text-muted sm:grid-cols-3">
                    <div><Navigation className="mr-1 inline h-3.5 w-3.5" /> Travel: <strong>{rec.travelBefore.distanceKm} km</strong> (~{rec.travelBefore.travelMinutes}m, gap {rec.travelBefore.requiredGapMinutes}m · {rec.travelBefore.source})</div>
                    <div><Clock className="mr-1 inline h-3.5 w-3.5" /> Window: {formatDateTimeIST(rec.requestedStart)} → {formatDateTimeIST(rec.requestedEnd)}</div>
                    <div><Fuel className="mr-1 inline h-3.5 w-3.5" /> Fuel: {rec.fuel.isPowered ? `Tank ${rec.fuel.currentEstimatedL} L / Est. ${rec.fuel.totalEstimatedFuelL} L` : 'Via Tractor'}</div>
                  </div>
                  <p className="mt-2 text-[12px] text-ink">{rec.explanation}</p>
                  {rec.scoreBreakdown && (
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                      <span className="rounded bg-app-bg px-2 py-0.5 text-muted">Base: {rec.scoreBreakdown.base}</span>
                      <span className="rounded bg-app-bg px-2 py-0.5 text-muted">Travel: {rec.scoreBreakdown.travelPenalty}</span>
                      <span className="rounded bg-app-bg px-2 py-0.5 text-muted">Fuel: {rec.scoreBreakdown.fuelPenalty}</span>
                      <span className="rounded bg-app-bg px-2 py-0.5 text-muted">Workload: {rec.scoreBreakdown.workloadPenalty}</span>
                      {rec.scoreBreakdown.sameVillageBonus > 0 && (
                        <span className="rounded bg-[#dcfce7] px-2 py-0.5 text-success">Same Village: +{rec.scoreBreakdown.sameVillageBonus}</span>
                      )}
                      {rec.scoreBreakdown.maintenancePenalty < 0 && (
                        <span className="rounded bg-[#fef3c7] px-2 py-0.5 text-warning">Maint Soon: {rec.scoreBreakdown.maintenancePenalty}</span>
                      )}
                      {rec.scoreBreakdown.refuelPenalty < 0 && (
                        <span className="rounded bg-[#fef3c7] px-2 py-0.5 text-warning">Refuel: {rec.scoreBreakdown.refuelPenalty}</span>
                      )}
                      <span className="rounded bg-primary/10 px-2 py-0.5 font-semibold text-primary">Total: {rec.scoreBreakdown.total}</span>
                    </div>
                  )}
                </div>
              );
            })}
            {recResult.alternativeSlots?.length > 0 && (
              <div className="rounded-card border border-primary/25 bg-[#f0fdf4]/60 p-4">
                <div className="mb-2 text-[13px] font-semibold text-ink">Verified Alternative Time Slots</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {recResult.alternativeSlots.map((slot, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => {
                        const istLocal = new Date(new Date(slot.requestedStart).getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);
                        setForm((p) => ({ ...p, requestedStart: istLocal }));
                        setStep(2);
                      }}
                      className="rounded border border-primary/30 bg-white p-2.5 text-left text-[12px] hover:border-primary"
                    >
                      <div className="font-semibold text-primary">{slot.label}</div>
                      <div className="text-muted">{formatDateTimeIST(slot.requestedStart)}</div>
                      <div className="mt-0.5 text-ink">{slot.primaryCode}{slot.attachmentCode ? ` + ${slot.attachmentCode}` : ''} · Score {slot.topScore}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {recResult.recommendations.length === 0 && (
              <div className="rounded-card border border-border bg-card p-6 text-center text-[13px] text-muted">
                No feasible conflict-free combination found for this window. You can adjust time or place the request onto the <strong>Fair Waiting List</strong>.
              </div>
            )}
          </div>

          <div className="flex flex-wrap justify-between gap-2">
            <Button variant="outline" onClick={() => setStep(2)}>Adjust Time / Service</Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => handleSubmit('WAITLIST')} loading={saveMut.isPending}>
                Place on Fair Waitlist
              </Button>
              <Button
                disabled={!manualSel.primaryId && !selectedCombo || (recResult.weather.decision === 'WEATHER_BLOCKED' && !form.acknowledgeWeatherReview) || selectedCombo?.fuel?.status === 'INSUFFICIENT_FUEL'}
                onClick={() => setStep(4)}
              >
                Review & Confirm
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Allocation Review Panel & Atomic Confirm */}
      {step === 4 && (() => {
        if (!selectedCombo && !manualSel.primaryId) {
          return (
            <div className="rounded-card border border-border bg-card p-6 text-center space-y-3">
              <p className="text-[14px] font-medium text-ink">No machine selected yet for confirmation.</p>
              <p className="text-[13px] text-muted">Return to Step 3 to pick a machine & operator, or place the request on the Fair Waiting List.</p>
              <div className="flex justify-center gap-2">
                <Button variant="outline" onClick={() => setStep(3)}>Back to Step 3</Button>
                <Button onClick={() => handleSubmit('WAITLIST')} loading={saveMut.isPending}>Place on Fair Waitlist</Button>
              </div>
            </div>
          );
        }
        const chosenPrimary = (recResult?.availablePrimaries || []).find((p) => p.id === manualSel.primaryId)
          || (recResult?.allPrimaries || []).find((p) => p.id === manualSel.primaryId)
          || selectedCombo?.primaryEquipment;
        const chosenAttachment = (recResult?.availableAttachments || []).find((a) => a.id === manualSel.attachmentId)
          || (recResult?.allAttachments || []).find((a) => a.id === manualSel.attachmentId)
          || selectedCombo?.attachmentEquipment;
        const chosenOperator = (recResult?.availableOperators || []).find((o) => o.id === manualSel.operatorId)
          || (recResult?.allOperators || []).find((o) => o.id === manualSel.operatorId)
          || selectedCombo?.operator;
        const startIso = selectedCombo?.requestedStart || recResult?.requestedWindow?.start || new Date(form.requestedStart).toISOString();
        const endIso = selectedCombo?.requestedEnd || recResult?.requestedWindow?.end || startIso;
        return (
        <div className="space-y-4 rounded-card border border-border bg-card p-5">
          <div className="flex items-center gap-2 text-[16px] font-semibold text-ink">
            <ShieldCheck className="h-5 w-5 text-primary" /> Allocation Review Panel
          </div>
          <div className="grid grid-cols-1 gap-4 text-[13px] md:grid-cols-2">
            <div className="rounded-lg border border-border bg-app-bg p-3 space-y-1">
              <div className="font-semibold text-ink">Farmer & Field</div>
              <div>{selectedFarmer?.full_name || '—'} ({selectedFarmer?.phone || '—'})</div>
              <div>{selectedField?.name || '—'} — {selectedField?.village_name || '—'} ({Number(selectedField?.standardized_acres || 0).toFixed(2)} acres)</div>
              <div>Crop: {form.cropType || '—'} · Urgency: {form.urgency} · Rate: {appliedRate > 0 ? formatINR(appliedRate) : 'TBD'}</div>
            </div>
            <div className="rounded-lg border border-border bg-app-bg p-3 space-y-1">
              <div className="font-semibold text-ink">Selected Resources & Schedule</div>
              <div>Machine: {chosenPrimary?.code || 'None'} — {chosenPrimary?.name || 'Not assigned'}</div>
              {chosenAttachment && <div>Attachment: {chosenAttachment.code} — {chosenAttachment.name}</div>}
              {chosenOperator && <div>Operator: {chosenOperator.code} — {chosenOperator.name}</div>}
              <div>Schedule: {formatDateTimeIST(startIso)} → {formatDateTimeIST(endIso)}</div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Input label="Discount (₹)" type="number" min="0" value={form.discountAmount} onChange={(e) => setForm({ ...form, discountAmount: e.target.value })} />
            <Select label="Payment Agreement" value={form.paymentAgreement} onChange={(e) => setForm({ ...form, paymentAgreement: e.target.value })} options={[{ value: 'STANDARD', label: 'Standard' }, { value: 'CREDIT_HARVEST', label: 'Post-Harvest Credit' }, { value: 'ADVANCE_CASH', label: 'Advance Cash/UPI' }]} />
            <div className="flex flex-col justify-end rounded-lg border border-primary/30 bg-secondary/40 px-3 py-2 text-right">
              <span className="text-[11px] text-muted">Estimated Farmer Charge</span>
              <span className="text-[18px] font-bold text-primary">{formatINR(estCharge)}</span>
            </div>
          </div>
          <div className="flex flex-wrap justify-between gap-2 pt-2">
            <Button variant="outline" onClick={() => setStep(3)}>Back to Suggestions</Button>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => handleSubmit('DRAFT')} loading={saveMut.isPending}>Save Draft</Button>
              <Button variant="outline" onClick={() => handleSubmit('WAITLIST')} loading={saveMut.isPending}>Waitlist</Button>
              <Button onClick={() => handleSubmit('CONFIRM')} loading={saveMut.isPending}>Confirm Atomically</Button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
