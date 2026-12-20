import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  PhoneIncoming,
  PhoneMissed,
  PhoneCall,
  UserCheck,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Radio,
  MessageSquare,
  XCircle,
} from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import {
  formatDateTimeIST,
  formatINRPrecise,
  humanizeEnum,
  extractErrorMessage,
} from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  DataTable,
  Button,
  Input,
  Textarea,
  Modal,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export default function CommunicationInboxPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState('whatsapp');
  const [waFilter, setWaFilter] = useState('');

  // Manual Confirm / Reject modal state
  const [confirmTarget, setConfirmTarget] = useState(null);
  const [agreedRate, setAgreedRate] = useState('');
  const [confirmNotes, setConfirmNotes] = useState('');

  const [rejectTarget, setRejectTarget] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const q = useQuery({
    queryKey: ['telephony-inbox'],
    queryFn: () => unwrap(api.get('/telephony/inbox')),
    refetchInterval: 15_000,
  });

  const waQ = useQuery({
    queryKey: ['whatsapp-booking-inbox', waFilter],
    queryFn: () =>
      unwrap(
        api.get('/booking/whatsapp-inbox', {
          params: waFilter ? { status: waFilter } : {},
        })
      ),
    refetchInterval: 10_000,
  });

  const updateMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.patch(`/telephony/callbacks/${id}`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['telephony-inbox'] });
      toast.success('Callback task updated');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const confirmWaMut = useMutation({
    mutationFn: ({ inquiryId, agreedRateOverride, notes }) =>
      unwrap(
        api.post(`/booking/whatsapp-inbox/${inquiryId}/confirm`, {
          agreedRateOverride: agreedRateOverride === '' ? undefined : Number(agreedRateOverride),
          notes,
        })
      ),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['whatsapp-booking-inbox'] });
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-inquiries'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      setConfirmTarget(null);
      setAgreedRate('');
      setConfirmNotes('');
      toast.success(
        res?.whatsappNotified
          ? `Booking ${res.bookingCode} confirmed & WhatsApp confirmation sent to farmer!`
          : `Booking ${res.bookingCode} confirmed (WhatsApp reply not sent — check Baileys link).`
      );
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const rejectWaMut = useMutation({
    mutationFn: ({ inquiryId, reason }) =>
      unwrap(api.post(`/booking/whatsapp-inbox/${inquiryId}/reject`, { reason })),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['whatsapp-booking-inbox'] });
      qc.invalidateQueries({ queryKey: ['booking-list'] });
      qc.invalidateQueries({ queryKey: ['booking-inquiries'] });
      qc.invalidateQueries({ queryKey: ['booking-dashboard'] });
      setRejectTarget(null);
      setRejectReason('');
      toast.success(
        res?.whatsappNotified
          ? 'Booking rejected & farmer notified on WhatsApp.'
          : 'Booking rejected.'
      );
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const handleRefresh = () => {
    q.refetch();
    waQ.refetch();
  };

  if (q.isLoading && waQ.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (waQ.error && q.error) {
    return <ErrorState message={extractErrorMessage(waQ.error || q.error)} onRetry={handleRefresh} />;
  }

  const waData = waQ.data || { counts: { total: 0, pending: 0, confirmed: 0, cancelled: 0 }, items: [] };
  const waItems = waData.items || [];
  const waCounts = waData.counts || {};

  const exotelData = q.data || {
    provider: { mode: 'SIMULATED', webhookAuthConfigured: false, webhookAuthMode: 'NONE', webhookPaths: { voice: '/api/webhooks/exotel/voice', callStatus: '/api/webhooks/exotel/call-status' } },
    counts: { total_calls: 0, missed_calls: 0, pending_callbacks: 0, completed_callbacks: 0, matched_farmers: 0, simulated_events: 0 },
    calls: [],
    callbacks: [],
  };
  const { provider, counts, calls, callbacks } = exotelData;
  const isLive = provider?.mode === 'LIVE';

  return (
    <div>
      <PageHeader
        title="Booking & Communication Inbox"
        subtitle="WhatsApp chatbot bookings arrive as PENDING for manual confirmation by the Booking Manager — never auto-confirmed. Also tracks Exotel calls and callbacks."
        actions={
          <Button variant="outline" size="sm" icon={RefreshCw} onClick={handleRefresh}>
            Refresh
          </Button>
        }
      />

      {/* KPIs */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Pending WhatsApp Bookings"
          value={waCounts.pending ?? 0}
          subtitle={`${waCounts.confirmed ?? 0} confirmed · ${waCounts.total ?? 0} total`}
          icon={MessageSquare}
          tone={(waCounts.pending ?? 0) > 0 ? 'warning' : 'success'}
        />
        <StatCard
          title="Pending Callbacks"
          value={counts.pending_callbacks ?? 0}
          subtitle={`${counts.completed_callbacks ?? 0} completed`}
          icon={PhoneCall}
          tone={(counts.pending_callbacks ?? 0) > 0 ? 'danger' : 'success'}
        />
        <StatCard title="Incoming Calls" value={counts.total_calls ?? 0} icon={PhoneIncoming} />
        <StatCard
          title="Matched Farmers"
          value={counts.matched_farmers ?? 0}
          subtitle={`${counts.missed_calls ?? 0} missed call(s)`}
          icon={UserCheck}
          tone="info"
        />
      </div>

      {/* Tabs */}
      <div className="mb-4 flex flex-wrap gap-2 border-b border-border">
        <button
          type="button"
          onClick={() => setTab('whatsapp')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-[13px] font-medium transition-colors ${
            tab === 'whatsapp' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          <MessageSquare className="h-4 w-4" />
          WhatsApp Bookings
          {(waCounts.pending ?? 0) > 0 && (
            <span className="rounded-full bg-warning/20 px-2 py-0.5 text-[11px] font-bold text-[#92400e]">
              {waCounts.pending} pending
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab('callbacks')}
          className={`border-b-2 px-4 py-2.5 text-[13px] font-medium transition-colors ${
            tab === 'callbacks' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          Callback Queue ({callbacks.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('calls')}
          className={`border-b-2 px-4 py-2.5 text-[13px] font-medium transition-colors ${
            tab === 'calls' ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
          }`}
        >
          Incoming Call Logs ({calls.length})
        </button>
      </div>

      {tab === 'whatsapp' ? (
        <div className="space-y-3">
          {/* Quick Status Filter Pills */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { value: '', label: `All (${waCounts.total ?? 0})` },
              { value: 'PENDING', label: `Pending (${waCounts.pending ?? 0})` },
              { value: 'CONFIRMED', label: `Confirmed (${waCounts.confirmed ?? 0})` },
              { value: 'CANCELLED', label: `Cancelled (${waCounts.cancelled ?? 0})` },
            ].map((f) => (
              <button
                key={f.value || 'all'}
                type="button"
                onClick={() => setWaFilter(f.value)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition-colors ${
                  waFilter === f.value
                    ? 'border-primary bg-primary text-white'
                    : 'border-border bg-card text-ink hover:bg-app-bg'
                }`}
              >
                {f.label}
              </button>
            ))}
            <span className="ml-auto text-[11px] text-muted">Auto-refreshes every 10s</span>
          </div>

          <DataTable
            data={waItems}
            emptyTitle="No WhatsApp booking requests yet"
            emptyDescription="When a farmer completes a booking via the WhatsApp chatbot, it appears here as PENDING for manual confirmation."
            columns={[
              {
                key: 'booking_code',
                label: 'Booking / Inquiry',
                render: (r) => (
                  <div>
                    <div className="font-mono text-[13px] font-semibold text-ink">
                      {r.booking_code || 'Legacy Inquiry'}
                    </div>
                    <div className="text-[11px] text-muted">{r.inquiry_code}</div>
                    <span className="mt-0.5 inline-block rounded bg-secondary/70 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                      {r.source === 'WHATSAPP_VOICE' ? 'WhatsApp Voice' : 'WhatsApp Text'}
                    </span>
                  </div>
                ),
              },
              {
                key: 'farmer',
                label: 'Farmer / Village',
                render: (r) => (
                  <div>
                    <div className="font-medium text-ink">{r.farmer_name || r.caller_name || 'WhatsApp Farmer'}</div>
                    <div className="text-[12px] text-muted">
                      {r.village_name ? `${r.village_name} · ` : ''}
                      {r.phone}
                    </div>
                  </div>
                ),
              },
              {
                key: 'service',
                label: 'Service / Rate',
                render: (r) => {
                  const rate = r.snapshot_rate ?? r.standard_rate;
                  const unconfigured = rate == null && !r.is_rate_configured;
                  return (
                    <div>
                      <div className="font-medium text-ink">{r.service_name || '—'}</div>
                      <div className="text-[12px] text-muted">
                        {unconfigured ? (
                          <span className="font-medium text-warning">Set agreed rate to confirm</span>
                        ) : (
                          `${formatINRPrecise(rate)} / ${humanizeEnum(r.billing_unit || '')}`
                        )}
                      </div>
                    </div>
                  );
                },
              },
              {
                key: 'area',
                label: 'Crop / Qty',
                render: (r) => (
                  <div>
                    <div className="font-medium text-ink">
                      {r.estimated_quantity != null ? `${Number(r.estimated_quantity)} ` : '—'}
                      {r.billing_unit === 'PER_DAY' ? 'day(s)' : 'ac'}
                    </div>
                    <div className="text-[12px] text-muted">{r.crop_type || '—'}</div>
                  </div>
                ),
              },
              {
                key: 'date',
                label: 'Preferred Date',
                render: (r) => (
                  <div className="text-[12px]">
                    <div className="font-medium text-ink">
                      {r.preferred_date_start ? formatDateTimeIST(r.preferred_date_start) : '—'}
                    </div>
                    <div className="text-muted">Recv: {formatDateTimeIST(r.received_at)}</div>
                  </div>
                ),
              },
              {
                key: 'booking_status',
                label: 'Status',
                render: (r) => <StatusBadge status={r.booking_status || 'PENDING'} />,
              },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (r) =>
                  r.booking_status === 'PENDING' ? (
                    <div className="flex justify-end gap-1.5">
                      <Button
                        size="sm"
                        icon={CheckCircle2}
                        onClick={() => {
                          setConfirmTarget(r);
                          setAgreedRate(
                            r.snapshot_rate != null
                              ? String(r.snapshot_rate)
                              : r.standard_rate != null
                              ? String(r.standard_rate)
                              : ''
                          );
                          setConfirmNotes('');
                        }}
                      >
                        Confirm
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        icon={XCircle}
                        onClick={() => {
                          setRejectTarget(r);
                          setRejectReason('');
                        }}
                      >
                        Reject
                      </Button>
                    </div>
                  ) : (
                    <span className="text-[12px] text-muted">
                      {r.booking_status === 'CONFIRMED' ? 'Confirmed' : 'Closed'}
                    </span>
                  ),
              },
            ]}
          />
        </div>
      ) : (
        <>
          {/* Exotel Provider Connectivity Status Banner */}
          <div
            className={`mb-5 rounded-card border p-4 ${
              isLive ? 'border-success/30 bg-[#dcfce7]/40' : 'border-warning/30 bg-[#fef3c7]/50'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                {isLive ? (
                  <Radio className="h-5 w-5 text-success" />
                ) : (
                  <AlertTriangle className="h-5 w-5 text-warning" />
                )}
                <div>
                  <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                    <span>Provider: Exotel (Indian Virtual Number)</span>
                    <StatusBadge
                      status={isLive ? 'ACTIVE' : 'PENDING'}
                      label={isLive ? 'LIVE CONFIGURED' : 'SIMULATED READY'}
                    />
                    <StatusBadge
                      status={provider.webhookAuthConfigured ? 'ACTIVE' : 'PENDING'}
                      label={`Auth: ${provider.webhookAuthMode}`}
                    />
                  </div>
                  <p className="mt-0.5 text-[12px] text-muted">
                    Webhooks: <code>GET/POST {provider.webhookPaths.voice}</code> ·{' '}
                    <code>GET/POST {provider.webhookPaths.callStatus}</code> · Updates: auto-refresh every 15s
                  </p>
                </div>
              </div>
              {!isLive && provider.missingVars?.length > 0 && (
                <div className="text-[11px] text-muted">
                  Missing env vars: <span className="font-medium text-ink">{provider.missingVars.join(', ')}</span>
                </div>
              )}
            </div>
          </div>

          {tab === 'callbacks' ? (
            <DataTable
              data={callbacks}
              emptyTitle="No callback tasks yet"
              emptyDescription="Incoming Exotel Passthru calls automatically create pending callback tasks here."
              columns={[
                {
                  key: 'task_code',
                  label: 'Task / Mode',
                  render: (r) => (
                    <div>
                      <div className="font-semibold text-ink">{r.task_code}</div>
                      {r.is_simulated && (
                        <span className="inline-block rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                          SIMULATED
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'caller',
                  label: 'Caller / Farmer',
                  render: (r) =>
                    r.farmer_id ? (
                      <div>
                        <div className="font-medium text-ink">{r.farmer_name}</div>
                        <div className="text-[12px] text-muted">
                          {r.farmer_code} · {r.village_name || 'Indore'} · {r.caller_phone}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div className="font-medium text-ink">Unknown Caller</div>
                        <div className="text-[12px] text-muted">{r.caller_phone}</div>
                      </div>
                    ),
                },
                { key: 'inquiry_code', label: 'Inquiry', render: (r) => r.inquiry_code || '—' },
                { key: 'created_at', label: 'Received (IST)', render: (r) => formatDateTimeIST(r.created_at) },
                { key: 'attempt_count', label: 'Attempts' },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                {
                  key: 'actions',
                  label: 'Actions',
                  align: 'right',
                  render: (r) => (
                    <div className="flex justify-end gap-1.5">
                      {r.status === 'PENDING' && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            updateMut.mutate({
                              id: r.id,
                              payload: { status: 'IN_PROGRESS', logAttempt: true },
                            })
                          }
                          loading={updateMut.isPending}
                        >
                          Start Call
                        </Button>
                      )}
                      {['PENDING', 'IN_PROGRESS', 'RESCHEDULED'].includes(r.status) && (
                        <Button
                          size="sm"
                          icon={CheckCircle2}
                          onClick={() =>
                            updateMut.mutate({
                              id: r.id,
                              payload: { status: 'COMPLETED', outcome: 'CONTACTED', logAttempt: true },
                            })
                          }
                          loading={updateMut.isPending}
                        >
                          Complete
                        </Button>
                      )}
                      {['PENDING', 'IN_PROGRESS'].includes(r.status) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            updateMut.mutate({
                              id: r.id,
                              payload: { status: 'UNREACHABLE', logAttempt: true },
                            })
                          }
                        >
                          Unreachable
                        </Button>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          ) : (
            <DataTable
              data={calls}
              emptyTitle="No incoming Exotel calls logged yet"
              columns={[
                {
                  key: 'call_sid',
                  label: 'CallSid',
                  render: (r) => (
                    <div>
                      <div className="font-mono text-[12px] font-medium text-ink">{r.call_sid}</div>
                      {r.is_simulated && (
                        <span className="inline-block rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-semibold text-warning">
                          SIMULATED
                        </span>
                      )}
                    </div>
                  ),
                },
                {
                  key: 'farmer',
                  label: 'Caller / Farmer',
                  render: (r) => (
                    <div>
                      <div className="font-medium text-ink">{r.farmer_name || 'Unknown Caller'}</div>
                      <div className="text-[12px] text-muted">{r.call_from_raw || r.call_from_normalized}</div>
                    </div>
                  ),
                },
                { key: 'call_status', label: 'Call Status', render: (r) => <StatusBadge status={String(r.call_status || '').toUpperCase()} label={humanizeEnum(r.call_status)} /> },
                { key: 'duration_seconds', label: 'Duration', render: (r) => (r.duration_seconds != null ? `${r.duration_seconds}s` : '—') },
                { key: 'inquiry_code', label: 'Inquiry', render: (r) => r.inquiry_code || '—' },
                { key: 'started_at', label: 'Received (IST)', render: (r) => formatDateTimeIST(r.started_at) },
              ]}
            />
          )}
        </>
      )}

      {/* Confirm WhatsApp Booking Modal */}
      <Modal
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        title={`Confirm WhatsApp Booking — ${confirmTarget?.booking_code || confirmTarget?.inquiry_code || ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            confirmWaMut.mutate({
              inquiryId: confirmTarget.inquiry_id,
              agreedRateOverride: agreedRate,
              notes: confirmNotes,
            });
          }}
          className="space-y-4"
        >
          <div className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-1">
            <p>
              <strong>Farmer:</strong> {confirmTarget?.farmer_name || confirmTarget?.caller_name} ({confirmTarget?.phone})
            </p>
            <p>
              <strong>Service:</strong> {confirmTarget?.service_name} · <strong>Qty:</strong>{' '}
              {confirmTarget?.estimated_quantity} {confirmTarget?.billing_unit === 'PER_DAY' ? 'day(s)' : 'ac'}
            </p>
            {confirmTarget?.notes && (
              <p className="text-[12px] text-muted">{confirmTarget.notes}</p>
            )}
          </div>

          <Input
            id="confirm-wa-rate"
            label={
              confirmTarget?.is_rate_configured
                ? 'Applied Rate (₹ — optional override)'
                : 'Agreed Rate (₹ — required for this service)'
            }
            type="number"
            step="0.01"
            min="1"
            required={!confirmTarget?.is_rate_configured}
            value={agreedRate}
            onChange={(e) => setAgreedRate(e.target.value)}
            placeholder="e.g., 1000"
          />

          <Textarea
            id="confirm-wa-notes"
            label="Confirmation Notes (sent to farmer on WhatsApp)"
            value={confirmNotes}
            onChange={(e) => setConfirmNotes(e.target.value)}
            placeholder="e.g., Tractor will reach your field by 8:30 AM."
          />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setConfirmTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" icon={CheckCircle2} loading={confirmWaMut.isPending}>
              Confirm Booking &amp; Notify Farmer
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reject WhatsApp Booking Modal */}
      <Modal
        open={Boolean(rejectTarget)}
        onClose={() => setRejectTarget(null)}
        title={`Reject WhatsApp Booking — ${rejectTarget?.booking_code || rejectTarget?.inquiry_code || ''}`}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            rejectWaMut.mutate({
              inquiryId: rejectTarget.inquiry_id,
              reason: rejectReason || 'Slot unavailable',
            });
          }}
          className="space-y-4"
        >
          <p className="text-[13px] text-muted">
            Marks the booking <strong>CANCELLED</strong>, closes the inquiry, and notifies{' '}
            <strong>{rejectTarget?.farmer_name || rejectTarget?.caller_name}</strong> on WhatsApp.
          </p>
          <Textarea
            id="reject-wa-reason"
            label="Reason (sent to farmer)"
            required
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g., All seed drills are booked on that date. Please choose the next day."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRejectTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" icon={XCircle} loading={rejectWaMut.isPending}>
              Reject &amp; Notify Farmer
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
