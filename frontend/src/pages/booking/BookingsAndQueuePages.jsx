import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Eye, Copy, CheckCircle2, XCircle, Calendar, ArrowUpRight, ShieldAlert, Plus, MessageSquare, Send, FileText, Download } from 'lucide-react';
import { downloadBookingInvoicePdf } from './BookingInvoicePage.jsx';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  DataTable,
  Button,
  Input,
  Select,
  SearchInput,
  StatusBadge,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export function FairQueuePage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [overrideScore, setOverrideScore] = useState('150');
  const [overrideReason, setOverrideReason] = useState('');

  const q = useQuery({ queryKey: ['booking-queue'], queryFn: () => unwrap(api.get('/booking/queue')) });

  const promoteMut = useMutation({
    mutationFn: (bookingId) => unwrap(api.post(`/booking/bookings/${bookingId}/promote`, {})),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-queue'] });
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      toast.success(`Promoted ${res.bookingCode} → CONFIRMED`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const overrideMut = useMutation({
    mutationFn: ({ id, priorityScore, reason }) => unwrap(api.post(`/booking/queue/${id}/override`, { priorityScore, reason })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-queue'] });
      setOverrideTarget(null);
      setOverrideReason('');
      toast.success('Priority overridden (audit log recorded)');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  if (q.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader
        title="Fair Waiting Queue (FCFS)"
        subtitle="Transparent first-come-first-served queue preserving original request timestamps. Sarpanch/group status never silently jumps the queue."
      />

      <DataTable
        data={q.data || []}
        emptyTitle="Queue is empty"
        emptyDescription="All requests are allocated or completed."
        columns={[
          { key: 'queue_position', label: 'Pos #' },
          { key: 'priority_score', label: 'Priority Score', render: (r) => <span className={r.priority_score !== 100 ? 'font-bold text-warning' : ''}>{r.priority_score}</span> },
          { key: 'booking_code', label: 'Booking', render: (r) => <div><div className="font-mono font-semibold">{r.booking_code}</div>{r.group_booking_code && <div className="text-[11px] text-muted">{r.group_booking_code}</div>}</div> },
          { key: 'farmer_name', label: 'Farmer / Village', render: (r) => `${r.farmer_name} (${r.village_name || '—'})` },
          { key: 'service_name', label: 'Service / Qty', render: (r) => `${r.service_name} · ${r.estimated_quantity}` },
          { key: 'original_request_at', label: 'Original Request (IST)', render: (r) => formatDateTimeIST(r.original_request_at) },
          { key: 'weather_decision', label: 'Weather', render: (r) => <StatusBadge status={r.weather_decision === 'WEATHER_BLOCKED' ? 'CRITICAL' : 'ACTIVE'} label={humanizeEnum(r.weather_decision || 'PENDING')} /> },
          { key: 'queue_status', label: 'Status', render: (r) => <StatusBadge status={r.queue_status} /> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex justify-end gap-1.5">
                <Button size="sm" icon={ArrowUpRight} onClick={() => promoteMut.mutate(r.booking_id)} loading={promoteMut.isPending}>Promote</Button>
                <Button size="sm" variant="outline" icon={ShieldAlert} onClick={() => { setOverrideTarget(r); setOverrideScore(String(r.priority_score)); }}>Override</Button>
              </div>
            ),
          },
        ]}
      />

      <Modal open={Boolean(overrideTarget)} onClose={() => setOverrideTarget(null)} title={`Audited Priority Override — ${overrideTarget?.booking_code || ''}`}>
        <form onSubmit={(e) => { e.preventDefault(); overrideMut.mutate({ id: overrideTarget.id, priorityScore: Number(overrideScore), reason: overrideReason }); }} className="space-y-4">
          <p className="text-[12px] text-warning">Restricted to Super Admin / Fleet Manager. Every override writes an immutable audit log.</p>
          <Input label="Priority Score (default 100)" type="number" required value={overrideScore} onChange={(e) => setOverrideScore(e.target.value)} />
          <Input label="Mandatory Audit Reason *" required minLength={5} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="e.g. Crop deadline / previously postponed due to breakdown" />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setOverrideTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={overrideMut.isPending}>Apply Override</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function BookingsListPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reschedTarget, setReschedTarget] = useState(null);
  const [newStart, setNewStart] = useState('');
  const [smsOpen, setSmsOpen] = useState(false);
  const [smsLang, setSmsLang] = useState('hi');
  const [smsConsent, setSmsConsent] = useState(false);
  const [smsResult, setSmsResult] = useState(null);
  const [completeTarget, setCompleteTarget] = useState(null);
  const [compForm, setCompForm] = useState({
    actualQuantity: '',
    actualHours: '',
    actualFuelConsumedL: '',
    additionalApprovedCharges: '0',
    discountAmount: '0',
    advancePaidAmount: '0',
    farmerAcknowledged: false,
    completionNotes: '',
  });
  const [generatedInvoiceRes, setGeneratedInvoiceRes] = useState(null);

  const stageMut = useMutation({
    mutationFn: ({ id, targetStage, notes }) => unwrap(api.post(`/booking/bookings/${id}/stage`, { targetStage, notes })),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-detail', detailId] });
      toast.success(`Stage updated → ${res.booking_stage}`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const completeInvoiceMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.post(`/booking/bookings/${id}/complete-and-invoice`, payload)),
    onSuccess: (res) => {
      setGeneratedInvoiceRes(res);
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-detail', detailId] });
      if (res.invoicePending) toast.warning('Work completed; invoice pending rate configuration.');
      else if (res.deduplicated) toast.info(`Existing invoice ${res.invoice?.invoiceNumber} returned.`);
      else toast.success(`Invoice ${res.invoice?.invoiceNumber} generated immediately!`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const smsPreviewQ = useQuery({
    queryKey: ['booking-sms-preview', detailId, smsLang],
    queryFn: () => unwrap(api.get(`/booking/bookings/${detailId}/sms-preview`, { params: { lang: smsLang } })),
    enabled: Boolean(detailId && smsOpen),
  });

  const sendBookingSmsMut = useMutation({
    mutationFn: () =>
      unwrap(
        api.post(`/booking/bookings/${detailId}/send-confirmation-sms`, {
          consentConfirmed: smsConsent,
          language: smsLang,
        })
      ),
    onSuccess: (res) => {
      setSmsResult(res);
      qc.invalidateQueries({ queryKey: ['twilio-sms-history'] });
      if (res.deduplicated) toast.info('Duplicate SMS prevented — already sent for this booking.');
      else toast.success('Booking confirmation SMS submitted to Twilio (status: queued)');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const q = useQuery({
    queryKey: ['booking-list', search, status],
    queryFn: () => unwrap(api.get('/booking/bookings', { params: { ...(search ? { search } : {}), ...(status ? { status } : {}) } })),
  });
  const detailQ = useQuery({
    queryKey: ['booking-detail', detailId],
    queryFn: () => unwrap(api.get(`/booking/bookings/${detailId}`)),
    enabled: Boolean(detailId),
  });

  const cancelMut = useMutation({
    mutationFn: ({ id, reason }) => unwrap(api.post(`/booking/bookings/${id}/cancel`, { reason })),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      setCancelTarget(null);
      setCancelReason('');
      toast.success(`Cancelled ${res.bookingCode} (${res.releasedReservations} stock/diesel reservation(s) released)`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const completeMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/booking/bookings/${id}/complete`, { createStrawReaperFollowUp: true })),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      toast.success(res.linkedFollowUp ? `Completed ${res.bookingCode}! Linked Straw Reaper follow-up created: ${res.linkedFollowUp.childBookingCode}` : `Completed ${res.bookingCode}`);
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const reschedMut = useMutation({
    mutationFn: ({ id, newStart }) => unwrap(api.post(`/booking/bookings/${id}/reschedule`, { newStart: new Date(newStart).toISOString(), reason: 'Manager reschedule' })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      setReschedTarget(null);
      toast.success('Booking rescheduled safely');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const copyHindi = async (id) => {
    try {
      const res = await unwrap(api.get(`/booking/bookings/${id}/hindi-message`));
      await navigator.clipboard?.writeText(res.message);
      toast.success('Hindi confirmation copied!');
    } catch (e) {
      toast.error(extractErrorMessage(e));
    }
  };

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  return (
    <div>
      <PageHeader
        title="Active Bookings & History"
        subtitle="Manage confirmed jobs, rescheduling, cancellations (atomic release) & Harvest-to-Straw-Reaper completion."
        actions={<Link to="/booking/new"><Button icon={Plus}>New Booking</Button></Link>}
      />

      <div className="mb-4 grid grid-cols-1 gap-3 rounded-card border border-border bg-card p-4 sm:grid-cols-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search code, farmer, field, village..." />
        <Select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'PENDING', label: 'Pending / Draft' },
            { value: 'WAITLISTED', label: 'Waitlisted' },
            { value: 'CONFIRMED', label: 'Confirmed' },
            { value: 'IN_PROGRESS', label: 'In Progress' },
            { value: 'RESCHEDULE_REQUIRED', label: 'Reschedule Required' },
            { value: 'COMPLETED', label: 'Completed' },
            { value: 'CANCELLED', label: 'Cancelled' },
          ]}
        />
      </div>

      <DataTable
        data={q.data || []}
        emptyTitle="No bookings found"
        columns={[
          { key: 'code', label: 'Booking', render: (r) => <div><div className="font-mono font-semibold">{r.code}</div><div className="text-[11px] text-muted">{humanizeEnum(r.booking_type)}</div></div> },
          { key: 'farmer_name', label: 'Farmer / Field', render: (r) => <div><div className="font-medium text-ink">{r.farmer_name}</div><div className="text-[12px] text-muted">{r.field_name} · {r.village_name || '—'}</div></div> },
          { key: 'service_name', label: 'Service', render: (r) => <div><div>{r.service_name}</div><div className="text-[11px] text-muted">{r.primary_equipment_code || 'Unassigned'} {r.operator_code ? `· ${r.operator_code}` : ''}</div></div> },
          { key: 'requested_start', label: 'Schedule (IST)', render: (r) => formatDateTimeIST(r.requested_start) },
          { key: 'estimated_amount', label: 'Est. Charge', render: (r) => formatINR(r.estimated_amount) },
          { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          {
            key: 'actions',
            label: 'Actions',
            align: 'right',
            render: (r) => (
              <div className="flex justify-end gap-1">
                <Button size="sm" variant="outline" icon={Eye} onClick={() => setDetailId(r.id)} />
                <Button size="sm" variant="outline" icon={Copy} title="Copy Hindi Message" onClick={() => copyHindi(r.id)} />
                {['CONFIRMED', 'RESCHEDULE_REQUIRED', 'IN_PROGRESS'].includes(r.status) && (
                  <>
                    <Button size="sm" variant="outline" icon={Calendar} title="Reschedule" onClick={() => { setReschedTarget(r); setNewStart(new Date(r.requested_start).toISOString().slice(0, 16)); }} />
                    <Button
                      size="sm"
                      icon={CheckCircle2}
                      title="Complete & Generate Invoice"
                      onClick={() => {
                        setGeneratedInvoiceRes(null);
                        setCompForm({
                          actualQuantity: String(r.estimated_quantity ?? r.standardized_acres ?? ''),
                          actualHours: '',
                          actualFuelConsumedL: '',
                          additionalApprovedCharges: '0',
                          discountAmount: '0',
                          advancePaidAmount: '0',
                          farmerAcknowledged: false,
                          completionNotes: '',
                        });
                        setCompleteTarget(r);
                      }}
                    />
                  </>
                )}
                {!['CANCELLED', 'COMPLETED'].includes(r.status) && (
                  <Button size="sm" variant="danger" icon={XCircle} title="Cancel" onClick={() => setCancelTarget(r)} />
                )}
              </div>
            ),
          },
        ]}
      />

      <Modal open={Boolean(detailId)} onClose={() => setDetailId(null)} title="Booking Detail & Status Audit History" size="lg">
        {detailQ.isLoading ? <LoadingSkeleton rows={4} /> : detailQ.data ? (
          <div className="space-y-4 text-[13px]">
            <div className="rounded-lg border border-border bg-app-bg p-3 space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><strong>{detailQ.data.code}</strong> · {detailQ.data.farmer_name} · {detailQ.data.service_name}</div>
                {['CONFIRMED', 'ALLOCATED', 'IN_PROGRESS'].includes(String(detailQ.data.status || '').toUpperCase()) && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon={MessageSquare}
                    onClick={() => {
                      setSmsResult(null);
                      setSmsConsent(false);
                      setSmsOpen(true);
                    }}
                  >
                    Send Booking SMS
                  </Button>
                )}
                {String(detailQ.data.status || '').toUpperCase() === 'COMPLETED' && (
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      icon={Download}
                      onClick={() =>
                        downloadBookingInvoicePdf(detailQ.data.id, detailQ.data.code, toast).catch((e) =>
                          toast.error(extractErrorMessage(e))
                        )
                      }
                    >
                      Download PDF
                    </Button>
                    <Link to={`/booking/bookings/${detailQ.data.id}/invoice`}>
                      <Button size="sm" icon={FileText}>View Invoice</Button>
                    </Link>
                  </div>
                )}
              </div>
              <div>Field: {detailQ.data.field_name} ({Number(detailQ.data.standardized_acres).toFixed(2)} ac) · Weather: <strong>{detailQ.data.weather_decision}</strong> · Fuel: <strong>{detailQ.data.fuel_readiness}</strong></div>
              <div>Est. Charge: <strong>{formatINR(detailQ.data.estimated_amount)}</strong> · Internal Cost: {formatINR(detailQ.data.internal_cost_estimate)} · Est. Margin: {formatINR(detailQ.data.estimated_margin)}</div>
              <div className="pt-1 flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-muted">Stage: <strong className="text-ink">{detailQ.data.booking_stage || detailQ.data.status}</strong></span>
                {detailQ.data.status === 'CONFIRMED' && (!detailQ.data.booking_stage || ['CONFIRMED', 'ALLOCATED'].includes(detailQ.data.booking_stage)) && (
                  <Button size="sm" variant="outline" loading={stageMut.isPending} onClick={() => stageMut.mutate({ id: detailQ.data.id, targetStage: 'PREPARING_EQUIPMENT' })}>Start Prep</Button>
                )}
                {detailQ.data.booking_stage === 'PREPARING_EQUIPMENT' && (
                  <Button size="sm" variant="outline" loading={stageMut.isPending} onClick={() => stageMut.mutate({ id: detailQ.data.id, targetStage: 'READY_FOR_DISPATCH' })}>Mark Ready</Button>
                )}
                {detailQ.data.booking_stage === 'READY_FOR_DISPATCH' && (
                  <Button size="sm" variant="outline" loading={stageMut.isPending} onClick={() => stageMut.mutate({ id: detailQ.data.id, targetStage: 'DISPATCHED' })}>Dispatch</Button>
                )}
                {['DISPATCHED', 'ARRIVED_AT_FIELD'].includes(detailQ.data.booking_stage) && (
                  <Button size="sm" variant="outline" loading={stageMut.isPending} onClick={() => stageMut.mutate({ id: detailQ.data.id, targetStage: 'IN_PROGRESS' })}>Start Work</Button>
                )}
              </div>
            </div>

            {smsOpen && (
              <div className="rounded-lg border border-primary/25 bg-[#f0fdf4]/60 p-3 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-ink">Booking Confirmation SMS</div>
                  <select
                    value={smsLang}
                    onChange={(e) => setSmsLang(e.target.value)}
                    className="rounded border border-border bg-white px-2 py-1 text-[12px]"
                  >
                    <option value="hi">Hindi (हिंदी)</option>
                    <option value="en">English</option>
                  </select>
                </div>

                {smsPreviewQ.isLoading ? (
                  <div className="text-[12px] text-muted">Loading preview…</div>
                ) : smsPreviewQ.data ? (
                  <>
                    <div className="text-[12px] text-muted">
                      To: <strong className="text-ink">{smsPreviewQ.data.recipientPhone || 'Missing phone'}</strong> · Mode:{' '}
                      <StatusBadge
                        status={smsPreviewQ.data.isTrialFallback ? 'PENDING' : 'ACTIVE'}
                        label={smsPreviewQ.data.isTrialFallback ? 'TRIAL FALLBACK (sms_order_confirmation)' : 'CUSTOM'}
                      />
                    </div>
                    <div className="rounded border border-border bg-white p-2.5 text-[12px] text-ink">
                      <div className="mb-1 text-[11px] font-medium text-muted">Full Booking Message ({smsLang.toUpperCase()}):</div>
                      {smsPreviewQ.data.activeCustomMessage}
                    </div>
                    {smsPreviewQ.data.isTrialFallback && (
                      <div className="rounded border border-warning/30 bg-[#fef3c7]/50 p-2 text-[11px] text-ink">
                        {smsPreviewQ.data.disclaimer}
                      </div>
                    )}
                    <label className="flex items-start gap-2 text-[12px] text-ink">
                      <input
                        type="checkbox"
                        checked={smsConsent}
                        onChange={(e) => setSmsConsent(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>I confirm farmer consent to send this booking confirmation SMS.</span>
                    </label>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setSmsOpen(false)}>Close</Button>
                      <Button
                        size="sm"
                        icon={Send}
                        loading={sendBookingSmsMut.isPending}
                        disabled={!smsConsent || !smsPreviewQ.data.recipientPhone}
                        onClick={() => sendBookingSmsMut.mutate()}
                      >
                        Confirm & Send SMS
                      </Button>
                    </div>
                    {smsResult && (
                      <div className="rounded border border-border bg-white p-2 text-[11px] text-muted">
                        Status: <strong className="text-ink">{smsResult.notification?.status} ({smsResult.twilioStatus || smsResult.notification?.twilioStatus})</strong>
                        {smsResult.notification?.providerMessageIdRedacted ? ` · SID: ${smsResult.notification.providerMessageIdRedacted}` : ''}
                        {smsResult.deduplicated ? ' · Duplicate prevented' : ''}
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            )}
            <div>
              <h4 className="mb-1.5 font-semibold text-ink">Status History ({detailQ.data.statusHistory.length})</h4>
              <div className="space-y-1.5">
                {detailQ.data.statusHistory.map((h) => (
                  <div key={h.id} className="rounded border border-border px-3 py-2 text-[12px]">
                    <strong>{h.from_status || 'NEW'} → {h.to_status}</strong> · {h.changed_by_name} · {formatDateTimeIST(h.created_at)}
                    <div className="text-muted">{h.reason}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal open={Boolean(cancelTarget)} onClose={() => setCancelTarget(null)} title={`Cancel Booking — ${cancelTarget?.code || ''}`}>
        <form onSubmit={(e) => { e.preventDefault(); cancelMut.mutate({ id: cancelTarget.id, reason: cancelReason }); }} className="space-y-4">
          <p className="text-[13px] text-muted">This will atomically release all equipment, operator, diesel and spare-part reservations.</p>
          <Input label="Cancellation Reason *" required value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setCancelTarget(null)}>Back</Button>
            <Button variant="danger" type="submit" loading={cancelMut.isPending}>Confirm Cancellation</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(reschedTarget)} onClose={() => setReschedTarget(null)} title={`Reschedule Booking — ${reschedTarget?.code || ''}`}>
        <form onSubmit={(e) => { e.preventDefault(); reschedMut.mutate({ id: reschedTarget.id, newStart }); }} className="space-y-4">
          <Input label="New Start Date & Time *" type="datetime-local" required value={newStart} onChange={(e) => setNewStart(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" type="button" onClick={() => setReschedTarget(null)}>Cancel</Button>
            <Button type="submit" loading={reschedMut.isPending}>Validate & Reschedule</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(completeTarget)} onClose={() => setCompleteTarget(null)} title={`Complete Work & Generate Invoice — ${completeTarget?.code || ''}`} size="lg">
        {!generatedInvoiceRes ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              completeInvoiceMut.mutate({
                id: completeTarget.id,
                payload: {
                  actualQuantity: compForm.actualQuantity ? Number(compForm.actualQuantity) : null,
                  actualHours: compForm.actualHours ? Number(compForm.actualHours) : null,
                  actualFuelConsumedL: compForm.actualFuelConsumedL ? Number(compForm.actualFuelConsumedL) : null,
                  additionalApprovedCharges: Number(compForm.additionalApprovedCharges || 0),
                  discountAmount: Number(compForm.discountAmount || 0),
                  advancePaidAmount: Number(compForm.advancePaidAmount || 0),
                  farmerAcknowledged: compForm.farmerAcknowledged,
                  completionNotes: compForm.completionNotes || null,
                },
              });
            }}
            className="space-y-4"
          >
            <div className="rounded-lg border border-border bg-app-bg p-3 text-[12px]">
              <strong>{completeTarget?.farmer_name}</strong> · {completeTarget?.service_name} · Field: {completeTarget?.field_name} · Est: <strong>{formatINR(completeTarget?.estimated_amount)}</strong>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input label="Actual Serviced Qty (Acres/Hrs/Days)" type="number" step="0.01" value={compForm.actualQuantity} onChange={(e) => setCompForm((f) => ({ ...f, actualQuantity: e.target.value }))} />
              <Input label="Actual Working Hours" type="number" step="0.1" value={compForm.actualHours} onChange={(e) => setCompForm((f) => ({ ...f, actualHours: e.target.value }))} />
              <Input label="Actual Fuel Consumed (L)" type="number" step="0.1" value={compForm.actualFuelConsumedL} onChange={(e) => setCompForm((f) => ({ ...f, actualFuelConsumedL: e.target.value }))} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Input label="Approved Extra Charges (₹)" type="number" step="1" value={compForm.additionalApprovedCharges} onChange={(e) => setCompForm((f) => ({ ...f, additionalApprovedCharges: e.target.value }))} />
              <Input label="Approved Discount (₹)" type="number" step="1" value={compForm.discountAmount} onChange={(e) => setCompForm((f) => ({ ...f, discountAmount: e.target.value }))} />
              <Input label="Advance Received (₹)" type="number" step="1" value={compForm.advancePaidAmount} onChange={(e) => setCompForm((f) => ({ ...f, advancePaidAmount: e.target.value }))} />
            </div>
            <Input label="Completion Notes" value={compForm.completionNotes} onChange={(e) => setCompForm((f) => ({ ...f, completionNotes: e.target.value }))} placeholder="Actual field notes, partial area remarks, etc." />
            <label className="flex items-center gap-2 text-[12px] text-ink">
              <input type="checkbox" checked={compForm.farmerAcknowledged} onChange={(e) => setCompForm((f) => ({ ...f, farmerAcknowledged: e.target.checked }))} />
              Farmer acknowledged actual completed work & area.
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" type="button" onClick={() => setCompleteTarget(null)}>Cancel</Button>
              <Button type="submit" icon={FileText} loading={completeInvoiceMut.isPending}>Complete & Generate Invoice</Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4 text-[13px]">
            {generatedInvoiceRes.invoicePending ? (
              <div className="rounded-lg border border-warning/40 bg-[#fef3c7]/40 p-4">
                <div className="font-semibold text-warning">Work Completed — Invoice Pending</div>
                <p className="mt-1 text-muted">{generatedInvoiceRes.reason}</p>
              </div>
            ) : (
              <div className="rounded-lg border border-success/30 bg-[#f0fdf4]/60 p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-[15px] font-semibold text-ink">Invoice Generated: {generatedInvoiceRes.invoice.invoiceNumber}</div>
                  <StatusBadge status={generatedInvoiceRes.invoice.status} />
                </div>
                <div className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-3">
                  <div>Subtotal: <strong>{formatINR(generatedInvoiceRes.invoice.subtotal)}</strong></div>
                  <div>Discount: <strong>{formatINR(generatedInvoiceRes.invoice.discountAmount)}</strong></div>
                  <div>Tax: <strong>{formatINR(generatedInvoiceRes.invoice.taxAmount)}</strong></div>
                  <div>Total Payable: <strong>{formatINR(generatedInvoiceRes.invoice.totalAmount)}</strong></div>
                  <div>Paid / Advance: <strong>{formatINR(generatedInvoiceRes.invoice.paidAmount)}</strong></div>
                  <div>Outstanding: <strong className="text-danger">{formatINR(generatedInvoiceRes.invoice.outstandingAmount)}</strong></div>
                </div>
                <div className="text-[11px] text-muted">
                  Reservations reconciled: {generatedInvoiceRes.reconciledReservations ?? 0}
                  {generatedInvoiceRes.deduplicated ? ' · Duplicate completion prevented' : ''}
                </div>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              {generatedInvoiceRes.invoice?.id && (
                <>
                  <Button
                    variant="outline"
                    icon={Download}
                    onClick={() =>
                      downloadBookingInvoicePdf(completeTarget.id, generatedInvoiceRes.invoice.invoiceNumber, toast).catch((e) =>
                        toast.error(extractErrorMessage(e))
                      )
                    }
                  >
                    Download PDF
                  </Button>
                  <Link to={`/booking/bookings/${completeTarget.id}/invoice`}>
                    <Button icon={FileText}>View / Print Invoice</Button>
                  </Link>
                </>
              )}
              <Button variant="outline" onClick={() => setCompleteTarget(null)}>Done</Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export function BookingReportsPage() {
  const q = useQuery({ queryKey: ['booking-reports'], queryFn: () => unwrap(api.get('/booking/reports')) });
  if (q.isLoading) return <LoadingSkeleton rows={5} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const { byService, byVillage, groupProgress, linkedBookings } = q.data;
  return (
    <div className="space-y-6">
      <PageHeader title="Operational Reports" subtitle="Live PostgreSQL demand, village acreage, bulk progress & linked Harvest-to-Straw-Reaper follow-ups." />
      <div>
        <h3 className="mb-2 text-[15px] font-semibold text-ink">Demand & Revenue by Service</h3>
        <DataTable
          data={byService}
          columns={[
            { key: 'service', label: 'Service' },
            { key: 'bookings', label: 'Bookings' },
            { key: 'total_qty', label: 'Total Qty' },
            { key: 'estimated_revenue', label: 'Est. Revenue', render: (r) => formatINR(r.estimated_revenue) },
            { key: 'internal_cost', label: 'Est. Internal Cost', render: (r) => formatINR(r.internal_cost) },
          ]}
        />
      </div>
      <div>
        <h3 className="mb-2 text-[15px] font-semibold text-ink">Village-wise Demand</h3>
        <DataTable
          data={byVillage}
          columns={[
            { key: 'village', label: 'Village' },
            { key: 'district', label: 'District' },
            { key: 'bookings', label: 'Bookings' },
            { key: 'total_acres', label: 'Total Acres', render: (r) => Number(r.total_acres || 0).toFixed(2) },
            { key: 'estimated_revenue', label: 'Est. Revenue', render: (r) => formatINR(r.estimated_revenue) },
          ]}
        />
      </div>
      {groupProgress.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-semibold text-ink">Bulk Sarpanch Group Progress</h3>
          <DataTable
            data={groupProgress}
            columns={[
              { key: 'code', label: 'Bulk Code' },
              { key: 'group_name', label: 'Group' },
              { key: 'service_name', label: 'Service' },
              { key: 'child_count', label: 'Total' },
              { key: 'confirmed', label: 'Confirmed' },
              { key: 'waitlisted', label: 'Waitlisted' },
              { key: 'completed', label: 'Completed' },
              { key: 'total_estimated_amount', label: 'Est. Amount', render: (r) => formatINR(r.total_estimated_amount) },
            ]}
          />
        </div>
      )}
      {linkedBookings.length > 0 && (
        <div>
          <h3 className="mb-2 text-[15px] font-semibold text-ink">Linked Straw Reaper Follow-Ups</h3>
          <DataTable
            data={linkedBookings}
            columns={[
              { key: 'code', label: 'Link Code' },
              { key: 'source_booking_code', label: 'Harvester Booking' },
              { key: 'child_booking_code', label: 'Straw Reaper Booking' },
              { key: 'actual_harvested_acres', label: 'Acres' },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            ]}
          />
        </div>
      )}
    </div>
  );
}
