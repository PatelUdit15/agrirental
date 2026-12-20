import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  Copy,
  Mic,
  ArrowRight,
  Archive,
  XCircle,
  MessageSquarePlus,
  Eye,
  MessageSquare,
  Send,
} from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  DataTable,
  Button,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

export default function CommunicationInboxPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState('voice-inquiries');
  const [callModalOpen, setCallModalOpen] = useState(false);
  const [callForm, setCallForm] = useState({
    targetPhone: '',
    preferredLanguage: 'hi',
    scenario: 'COLLECT_REQUIREMENTS',
    consentConfirmed: false,
  });
  const [createdSession, setCreatedSession] = useState(null);
  const [noteModalInq, setNoteModalInq] = useState(null);
  const [noteText, setNoteText] = useState('');
  const [scriptPreview, setScriptPreview] = useState(null);
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [smsModalOpen, setSmsModalOpen] = useState(false);
  const [smsForm, setSmsForm] = useState({
    toPhone: '',
    farmerName: '',
    bookingCode: '',
    eventType: 'BOOKING_CONFIRMED',
    consentConfirmed: false,
  });

  const q = useQuery({
    queryKey: ['telephony-inbox'],
    queryFn: () => unwrap(api.get('/telephony/inbox')),
    refetchInterval: 15_000,
  });

  const tvStatusQ = useQuery({
    queryKey: ['twilio-voice-status'],
    queryFn: () => unwrap(api.get('/telephony/twilio-voice/status')),
  });

  const tvInqQ = useQuery({
    queryKey: ['twilio-voice-inquiries'],
    queryFn: () => unwrap(api.get('/telephony/twilio-voice/inquiries')),
    refetchInterval: 15_000,
  });

  const tvSessQ = useQuery({
    queryKey: ['twilio-voice-sessions'],
    queryFn: () => unwrap(api.get('/telephony/twilio-voice/sessions')),
    refetchInterval: 15_000,
  });

  const smsStatusQ = useQuery({
    queryKey: ['twilio-sms-status'],
    queryFn: () => unwrap(api.get('/telephony/sms/status')),
  });

  const smsHistQ = useQuery({
    queryKey: ['twilio-sms-history'],
    queryFn: () => unwrap(api.get('/telephony/sms/history')),
    refetchInterval: 15_000,
  });

  const updateMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.patch(`/telephony/callbacks/${id}`, payload)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['telephony-inbox'] });
      toast.success('Callback task updated');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const reviewInqMut = useMutation({
    mutationFn: ({ id, action, rejectionReason }) =>
      unwrap(api.patch(`/telephony/twilio-voice/inquiries/${id}`, { action, rejectionReason })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['twilio-voice-inquiries'] });
      toast.success('Voice inquiry updated');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const createSessionMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/telephony/twilio-voice/sessions', payload)),
    onSuccess: (res) => {
      setCreatedSession(res);
      qc.invalidateQueries({ queryKey: ['twilio-voice-sessions'] });
      toast.success('Console-assisted call session authorized');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const addNoteMut = useMutation({
    mutationFn: ({ id, note }) => unwrap(api.post(`/booking/inquiries/${id}/follow-ups`, { note, outcome: 'NOTE' })),
    onSuccess: () => {
      setNoteModalInq(null);
      setNoteText('');
      qc.invalidateQueries({ queryKey: ['twilio-voice-inquiries'] });
      toast.success('Follow-up note added');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const openScriptPreview = async (sessionId) => {
    try {
      const data = await unwrap(api.get(`/telephony/twilio-voice/sessions/${sessionId}/twiml-preview`));
      setScriptPreview(data);
    } catch (e) {
      toast.error(extractErrorMessage(e));
    }
  };

  const sendSmsMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/telephony/sms/send', payload)),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['twilio-sms-history'] });
      setSmsModalOpen(false);
      setSmsForm((f) => ({ ...f, toPhone: '', farmerName: '', bookingCode: '', consentConfirmed: false }));
      if (res.deduplicated) toast.info('Duplicate SMS prevented — already submitted today.');
      else toast.success('SMS submitted to Twilio (status: queued, not yet marked delivered)');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const refreshSmsStatusMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/telephony/sms/${id}/refresh-status`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['twilio-sms-history'] });
      toast.success('Delivery status refreshed from Twilio');
    },
    onError: (e) => toast.error(extractErrorMessage(e)),
  });

  const refreshAll = () => {
    q.refetch();
    tvStatusQ.refetch();
    tvInqQ.refetch();
    tvSessQ.refetch();
    smsStatusQ.refetch();
    smsHistQ.refetch();
  };

  const copyText = (text, label) => {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`${label} copied`),
      () => toast.error('Could not copy to clipboard')
    );
  };

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const { provider, counts, calls, callbacks } = q.data;
  const isLive = provider.mode === 'LIVE';
  const tvStatus = tvStatusQ.data;
  const voiceInquiries = tvInqQ.data || [];
  const voiceSessions = tvSessQ.data || [];
  const smsStatus = smsStatusQ.data;
  const smsHistory = smsHistQ.data || [];
  const activeSmsTpl = smsStatus?.templates?.find((t) => t.eventType === smsForm.eventType);

  return (
    <div>
      <PageHeader
        title="Communication Inbox"
        subtitle="Unified Twilio Voice IVR, Twilio SMS, Exotel calls, and missed-call callbacks. Automated SMS sending is disabled by default; accepted requests are never marked delivered until provider-confirmed."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              icon={MessageSquare}
              onClick={() => setSmsModalOpen(true)}
            >
              Send SMS
            </Button>
            <Button
              size="sm"
              icon={PhoneCall}
              onClick={() => {
                setCreatedSession(null);
                setCallModalOpen(true);
              }}
            >
              Call Farmer (Assisted)
            </Button>
            <Button variant="outline" size="sm" icon={RefreshCw} onClick={refreshAll}>
              Refresh
            </Button>
          </div>
        }
      />

      {/* Twilio SMS Status Banner */}
      {smsStatus && (
        <div
          className={`mb-4 rounded-card border p-4 ${
            smsStatus.isConfigured ? 'border-primary/25 bg-[#eff6ff]/60' : 'border-warning/30 bg-[#fef3c7]/40'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <MessageSquare className="mt-0.5 h-5 w-5 text-primary" />
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-ink">
                  <span>Twilio SMS</span>
                  <StatusBadge status={smsStatus.mode === 'TRIAL_TEMPLATE' ? 'PENDING' : 'ACTIVE'} label={smsStatus.mode} />
                  <StatusBadge status={smsStatus.autoSendEnabled ? 'ACTIVE' : 'PENDING'} label={`Auto-Send: ${smsStatus.autoSendEnabled ? 'ON' : 'OFF'}`} />
                  {smsStatus.senderLabel && (
                    <span className="text-[12px] font-normal text-muted">Sender: {smsStatus.senderLabel}</span>
                  )}
                </div>
                <p className="mt-0.5 text-[12px] text-muted">{smsStatus.trialLimitations?.note}</p>
                {!smsStatus.isConfigured && smsStatus.missingVars?.length > 0 && (
                  <p className="mt-0.5 text-[11px] font-medium text-warning">
                    Missing env vars: {smsStatus.missingVars.join(', ')}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Twilio Voice Phase 2 Status Banner */}
      {tvStatus && (
        <div className="mb-4 rounded-card border border-primary/25 bg-[#f0fdf4]/70 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Mic className="mt-0.5 h-5 w-5 text-primary" />
              <div>
                <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-ink">
                  <span>Twilio Voice IVR (Phase 2)</span>
                  <StatusBadge status="ACTIVE" label={tvStatus.accountType} />
                  <StatusBadge status="PENDING" label="CONSOLE-ASSISTED" />
                </div>
                <p className="mt-1 text-[12px] text-muted">
                  Custom TwiML URL:{' '}
                  <code className="rounded bg-white px-1.5 py-0.5 text-ink">{tvStatus.customTwimlUrl}</code>
                  <button
                    type="button"
                    onClick={() => copyText(tvStatus.customTwimlUrl, 'Custom TwiML URL')}
                    className="ml-2 inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    <Copy className="h-3 w-3" /> Copy
                  </button>
                </p>
                <p className="mt-0.5 text-[11px] text-muted">{tvStatus.directApiNote}</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Exotel Provider Connectivity Banner */}
      <div
        className={`mb-5 rounded-card border p-4 ${
          isLive ? 'border-success/30 bg-[#dcfce7]/40' : 'border-warning/30 bg-[#fef3c7]/50'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {isLive ? <Radio className="h-5 w-5 text-success" /> : <AlertTriangle className="h-5 w-5 text-warning" />}
            <div>
              <div className="flex items-center gap-2 text-[14px] font-semibold text-ink">
                <span>Provider: Exotel (Indian Virtual Number)</span>
                <StatusBadge status={isLive ? 'ACTIVE' : 'PENDING'} label={isLive ? 'LIVE CONFIGURED' : 'SIMULATED READY'} />
                <StatusBadge status={provider.webhookAuthConfigured ? 'ACTIVE' : 'PENDING'} label={`Auth: ${provider.webhookAuthMode}`} />
              </div>
              <p className="mt-0.5 text-[12px] text-muted">
                Webhooks: <code>GET/POST {provider.webhookPaths.voice}</code> ·{' '}
                <code>GET/POST {provider.webhookPaths.callStatus}</code> · Auto-refresh: 15s
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Voice Inquiries" value={voiceInquiries.length} icon={Mic} tone="info" />
        <StatCard title="Incoming Calls" value={counts.total_calls} icon={PhoneIncoming} />
        <StatCard
          title="Pending Callbacks"
          value={counts.pending_callbacks}
          subtitle={`${counts.completed_callbacks} completed`}
          icon={PhoneCall}
          tone={counts.pending_callbacks > 0 ? 'danger' : 'success'}
        />
        <StatCard
          title="Matched Farmers"
          value={counts.matched_farmers}
          subtitle={`${counts.missed_calls} missed · ${counts.simulated_events} simulated`}
          icon={UserCheck}
          tone="success"
        />
      </div>

      {/* Unified Channel Filter */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-[12px] font-medium text-muted">Channel:</span>
        {[
          { key: 'ALL', label: 'All Channels', targetTab: tab },
          { key: 'TWILIO_VOICE', label: `Twilio Voice (${voiceInquiries.length})`, targetTab: 'voice-inquiries' },
          { key: 'SMS', label: `SMS (${smsHistory.length})`, targetTab: 'sms' },
          { key: 'EXOTEL', label: `Exotel / Calls (${calls.length})`, targetTab: 'calls' },
        ].map((ch) => (
          <button
            key={ch.key}
            type="button"
            onClick={() => {
              setChannelFilter(ch.key);
              if (ch.key !== 'ALL') setTab(ch.targetTab);
            }}
            className={`rounded-full border px-3 py-1 text-[12px] font-medium transition-colors ${
              channelFilter === ch.key
                ? 'border-primary bg-primary text-white'
                : 'border-border bg-white text-muted hover:text-ink'
            }`}
          >
            {ch.label}
          </button>
        ))}
      </div>

      {/* Tabs */}
      <div className="mb-4 flex flex-wrap gap-2 border-b border-border">
        {[
          { key: 'voice-inquiries', label: `Voice Inquiries (${voiceInquiries.length})` },
          { key: 'sms', label: `SMS Messages (${smsHistory.length})` },
          { key: 'voice-sessions', label: `Assisted Call Sessions (${voiceSessions.length})` },
          { key: 'callbacks', label: `Callback Queue (${callbacks.length})` },
          { key: 'calls', label: `Call Logs (${calls.length})` },
        ].map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setTab(t.key)}
            className={`border-b-2 px-4 py-2.5 text-[13px] font-medium transition-colors ${
              tab === t.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'voice-inquiries' && (
        <DataTable
          data={voiceInquiries}
          emptyTitle="No Twilio Voice inquiries yet"
          emptyDescription="Completed bilingual IVR requests appear here with PENDING_VERIFICATION status for manager review."
          columns={[
            {
              key: 'code',
              label: 'Inquiry / Lang',
              render: (r) => (
                <div>
                  <div className="font-semibold text-ink">{r.code}</div>
                  <div className="text-[11px] text-muted">
                    {String(r.detected_language || 'en').toUpperCase()} · {r.external_call_id?.slice(0, 10) || '—'}
                  </div>
                </div>
              ),
            },
            {
              key: 'farmer',
              label: 'Farmer / Mobile',
              render: (r) => (
                <div>
                  <div className="font-medium text-ink">{r.farmer_name || r.caller_name || 'Unverified Farmer'}</div>
                  <div className="text-[12px] text-muted">
                    {r.phone} {r.village_name ? `· ${r.village_name}` : ''}
                    {r.group_name ? ` · ${r.group_name}` : ''}
                  </div>
                </div>
              ),
            },
            {
              key: 'service',
              label: 'Service / Date / Qty',
              render: (r) => (
                <div>
                  <div className="font-medium text-ink">{r.service_name || r.extracted_data?.serviceName || 'Callback Only'}</div>
                  <div className="text-[12px] text-muted">
                    {r.preferred_date_start ? `${new Date(r.preferred_date_start).toLocaleDateString('en-IN')} · ` : ''}
                    {r.estimated_quantity ? `${r.estimated_quantity} ${r.measurement_unit || ''}` : ''}
                    {r.duration_value ? `${r.duration_value} ${r.duration_unit || ''}` : ''}
                    {!r.estimated_quantity && !r.duration_value ? 'To verify with farmer' : ''}
                  </div>
                  {r.follow_up_count > 0 && (
                    <div className="text-[11px] text-primary">{r.follow_up_count} follow-up note(s)</div>
                  )}
                </div>
              ),
            },
            {
              key: 'missing',
              label: 'Needs Verification',
              render: (r) => {
                const mf = Array.isArray(r.missing_fields) ? r.missing_fields : [];
                return mf.length ? (
                  <div className="flex flex-wrap gap-1">
                    {mf.map((f) => (
                      <span key={f} className="rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-medium text-warning">
                        {humanizeEnum(f)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-[12px] text-success">Complete</span>
                );
              },
            },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <StatusBadge status={r.lifecycle_stage || r.status} />,
            },
            {
              key: 'received_at',
              label: 'Received (IST)',
              render: (r) => formatDateTimeIST(r.received_at || r.created_at),
            },
            {
              key: 'actions',
              label: 'Actions',
              align: 'right',
              render: (r) => (
                <div className="flex flex-wrap justify-end gap-1.5">
                  {!r.converted_booking_id && r.lifecycle_stage !== 'REJECTED' && r.lifecycle_stage !== 'ARCHIVED' && (
                    <Button
                      size="sm"
                      icon={ArrowRight}
                      onClick={() =>
                        navigate(
                          `/booking/new?inquiryId=${r.id}&farmerId=${r.farmer_id || ''}&serviceId=${r.requested_service_id || ''}`
                        )
                      }
                    >
                      Convert
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    icon={MessageSquarePlus}
                    onClick={() => {
                      setNoteModalInq(r);
                      setNoteText('');
                    }}
                  >
                    Note
                  </Button>
                  {!r.reviewed_at && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => reviewInqMut.mutate({ id: r.id, action: 'MARK_REVIEWED' })}
                    >
                      Review
                    </Button>
                  )}
                  {r.lifecycle_stage !== 'REJECTED' && !r.converted_booking_id && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={XCircle}
                      onClick={() =>
                        reviewInqMut.mutate({
                          id: r.id,
                          action: 'REJECT',
                          rejectionReason: 'Rejected from Communication Inbox',
                        })
                      }
                    >
                      Reject
                    </Button>
                  )}
                  {r.lifecycle_stage !== 'ARCHIVED' && (
                    <Button
                      variant="ghost"
                      size="sm"
                      icon={Archive}
                      onClick={() => reviewInqMut.mutate({ id: r.id, action: 'ARCHIVE' })}
                    >
                      Archive
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {tab === 'sms' && (
        <DataTable
          data={smsHistory}
          emptyTitle="No SMS messages logged yet"
          emptyDescription='Click "Send SMS" to send a consent-verified notification via Twilio.'
          columns={[
            {
              key: 'recipientAddress',
              label: 'Farmer / Mobile',
              render: (r) => (
                <div>
                  <div className="font-medium text-ink">{r.recipientName || 'Farmer'}</div>
                  <div className="text-[12px] text-muted">{r.recipientAddress}</div>
                </div>
              ),
            },
            {
              key: 'eventType',
              label: 'Type / Preview',
              render: (r) => (
                <div>
                  <div className="font-medium text-ink">{humanizeEnum(r.eventType)}</div>
                  <div className="font-mono text-[11px] text-muted">{r.message}</div>
                  {r.trialTemplateMode && (
                    <span className="inline-block rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-medium text-warning">
                      GENERIC TRIAL TEMPLATE
                    </span>
                  )}
                </div>
              ),
            },
            {
              key: 'status',
              label: 'Delivery Status',
              render: (r) => (
                <div>
                  <StatusBadge status={r.status} label={`${r.status} (${r.twilioStatus || 'unknown'})`} />
                  {r.errorMessage && (
                    <div className="mt-0.5 text-[11px] text-danger">
                      {r.errorCode ? `[${r.errorCode}] ` : ''}
                      {r.errorMessage}
                    </div>
                  )}
                </div>
              ),
            },
            { key: 'providerMessageIdRedacted', label: 'Message SID', render: (r) => <span className="font-mono text-[11px]">{r.providerMessageIdRedacted || '—'}</span> },
            { key: 'bookingCode', label: 'Booking', render: (r) => r.bookingCode || '—' },
            { key: 'sentAt', label: 'Sent (IST)', render: (r) => (r.sentAt ? formatDateTimeIST(r.sentAt) : '—') },
            {
              key: 'actions',
              label: 'Action',
              align: 'right',
              render: (r) =>
                r.providerMessageIdRedacted ? (
                  <Button
                    variant="outline"
                    size="sm"
                    icon={RefreshCw}
                    loading={refreshSmsStatusMut.isPending}
                    onClick={() => refreshSmsStatusMut.mutate(r.id)}
                  >
                    Check Status
                  </Button>
                ) : (
                  '—'
                ),
            },
          ]}
        />
      )}

      {tab === 'voice-sessions' && (
        <DataTable
          data={voiceSessions}
          emptyTitle="No console-assisted call sessions yet"
          emptyDescription='Click "Call Farmer (Assisted)" to authorize a consent-verified session.'
          columns={[
            { key: 'target_phone_e164', label: 'Farmer / Mobile', render: (r) => `${r.farmer_name || 'Unlinked'} · ${r.target_phone_e164}` },
            { key: 'scenario', label: 'Scenario / Stage', render: (r) => (
              <div>
                <div className="font-medium text-ink">{humanizeEnum(r.scenario)}</div>
                <div className="text-[11px] text-muted">{r.current_stage || 'ENTRY'} · {r.confirmation_status || 'PENDING'}</div>
              </div>
            )},
            { key: 'auth_method', label: 'Verification', render: (r) => (
              <div className="text-[11px] text-muted">{r.auth_method || r.initiation_mode}</div>
            )},
            { key: 'preferred_language', label: 'Lang', render: (r) => String(r.preferred_language || 'hi').toUpperCase() },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            { key: 'inquiry_code', label: 'Linked Inquiry', render: (r) => r.inquiry_code || '—' },
            { key: 'created_at', label: 'Created (IST)', render: (r) => formatDateTimeIST(r.created_at) },
            {
              key: 'actions',
              label: 'Script',
              align: 'right',
              render: (r) => (
                <Button variant="outline" size="sm" icon={Eye} onClick={() => openScriptPreview(r.id)}>
                  Preview
                </Button>
              ),
            },
          ]}
        />
      )}

      {tab === 'callbacks' && (
        <DataTable
          data={callbacks}
          emptyTitle="No callback tasks yet"
          emptyDescription="Incoming Exotel Passthru and Twilio Voice callback requests appear here."
          columns={[
            {
              key: 'task_code',
              label: 'Task / Provider',
              render: (r) => (
                <div>
                  <div className="font-semibold text-ink">{r.task_code}</div>
                  <div className="text-[11px] text-muted">{r.provider}</div>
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
              render: (r) => (
                <div>
                  <div className="font-medium text-ink">{r.farmer_name || 'Unknown Caller'}</div>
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
                      onClick={() => updateMut.mutate({ id: r.id, payload: { status: 'IN_PROGRESS', logAttempt: true } })}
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
                        updateMut.mutate({ id: r.id, payload: { status: 'COMPLETED', outcome: 'CONTACTED', logAttempt: true } })
                      }
                      loading={updateMut.isPending}
                    >
                      Complete
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      )}

      {tab === 'calls' && (
        <DataTable
          data={calls}
          emptyTitle="No call logs recorded yet"
          columns={[
            {
              key: 'call_sid',
              label: 'CallSid / Provider',
              render: (r) => (
                <div>
                  <div className="font-mono text-[12px] font-medium text-ink">{r.call_sid}</div>
                  <div className="text-[11px] text-muted">{r.provider}</div>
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

      {/* Console-Assisted Call Farmer Modal */}
      {callModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-card border border-border bg-white p-6 shadow-xl">
            <h3 className="text-[16px] font-semibold text-ink">Call Farmer — Console-Assisted (Twilio Trial)</h3>
            <p className="mt-1 text-[12px] text-muted">
              This Twilio free trial account does not have a purchased phone number for direct REST API outbound calls.
              Authorize a consent-verified session below, then place the call from your Twilio Console using the Custom TwiML URL.
            </p>

            {!createdSession ? (
              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink">Farmer Mobile Number</label>
                  <input
                    type="tel"
                    placeholder="+91 98260 11001"
                    value={callForm.targetPhone}
                    onChange={(e) => setCallForm((f) => ({ ...f, targetPhone: e.target.value }))}
                    className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-ink">Language</label>
                    <select
                      value={callForm.preferredLanguage}
                      onChange={(e) => setCallForm((f) => ({ ...f, preferredLanguage: e.target.value }))}
                      className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                    >
                      <option value="hi">Hindi (हिंदी)</option>
                      <option value="en">English</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[12px] font-medium text-ink">Scenario</label>
                    <select
                      value={callForm.scenario}
                      onChange={(e) => setCallForm((f) => ({ ...f, scenario: e.target.value }))}
                      className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                    >
                      <option value="COLLECT_REQUIREMENTS">Collect Booking Requirements</option>
                      <option value="BOOKING_CONFIRMED">Booking Confirmed Notice</option>
                      <option value="BOOKING_RESCHEDULED">Rescheduled Booking Notice</option>
                      <option value="EQUIPMENT_DISPATCH">Equipment Dispatch Notice</option>
                      <option value="BOOKING_REMINDER">Upcoming Booking Reminder</option>
                      <option value="CALLBACK_REQUEST">Request Callback</option>
                    </select>
                  </div>
                </div>
                <label className="flex items-start gap-2 rounded bg-[#fef3c7]/50 p-2.5 text-[12px] text-ink">
                  <input
                    type="checkbox"
                    checked={callForm.consentConfirmed}
                    onChange={(e) => setCallForm((f) => ({ ...f, consentConfirmed: e.target.checked }))}
                    className="mt-0.5"
                  />
                  <span>I confirm the farmer has consented to receive this automated KrishiSetu voice call.</span>
                </label>

                <div className="flex justify-end gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => setCallModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    loading={createSessionMut.isPending}
                    disabled={!callForm.consentConfirmed || !callForm.targetPhone.trim()}
                    onClick={() => createSessionMut.mutate(callForm)}
                  >
                    Authorize Session
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                <div className="rounded border border-success/30 bg-[#dcfce7]/40 p-3 text-[12px] text-ink">
                  <div className="font-semibold">Session Authorized (Console-Assisted)</div>
                  <p className="mt-1 text-muted">{createdSession.note}</p>
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink">Custom TwiML URL for Twilio Console</label>
                  <div className="flex gap-2">
                    <input
                      readOnly
                      value={createdSession.customTwimlUrl}
                      className="w-full rounded-btn border border-border bg-surface px-3 py-2 font-mono text-[12px]"
                    />
                    <Button
                      variant="outline"
                      size="sm"
                      icon={Copy}
                      onClick={() => copyText(createdSession.customTwimlUrl, 'Custom TwiML URL')}
                    >
                      Copy
                    </Button>
                  </div>
                </div>
                <div className="flex justify-end pt-2">
                  <Button size="sm" onClick={() => setCallModalOpen(false)}>
                    Done
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Follow-Up Note Modal */}
      {noteModalInq && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-card border border-border bg-white p-6 shadow-xl">
            <h3 className="text-[16px] font-semibold text-ink">Add Follow-Up Note</h3>
            <p className="mt-1 text-[12px] text-muted">
              Inquiry: <span className="font-medium text-ink">{noteModalInq.code}</span> · {noteModalInq.farmer_name || noteModalInq.phone}
            </p>
            <textarea
              rows={4}
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
              placeholder="Enter call follow-up details, field verification notes, or preferred timing..."
              className="mt-3 w-full rounded-btn border border-border px-3 py-2 text-[13px]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setNoteModalInq(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={addNoteMut.isPending}
                disabled={!noteText.trim()}
                onClick={() => addNoteMut.mutate({ id: noteModalInq.id, note: noteText.trim() })}
              >
                Save Note
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Voice Script Preview Modal */}
      {scriptPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-card border border-border bg-white p-6 shadow-xl">
            <h3 className="text-[16px] font-semibold text-ink">Voice Notification Script Preview</h3>
            <p className="mt-1 text-[12px] text-muted">
              Scenario: {humanizeEnum(scriptPreview.scenario)} · Lang: {String(scriptPreview.language || 'hi').toUpperCase()}
              {scriptPreview.bookingCode ? ` · Booking: ${scriptPreview.bookingCode} (${scriptPreview.bookingStatus})` : ''}
            </p>
            <div className="mt-3 rounded border border-border bg-surface p-3 text-[13px] leading-relaxed text-ink">
              {scriptPreview.messageText}
            </div>
            <div className="mt-4 flex justify-end">
              <Button size="sm" onClick={() => setScriptPreview(null)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Send Twilio SMS Modal */}
      {smsModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-card border border-border bg-white p-6 shadow-xl">
            <h3 className="text-[16px] font-semibold text-ink">
              Send SMS Notification {smsStatus?.mode === 'TRIAL_TEMPLATE' ? '(Trial Template Mode)' : ''}
            </h3>
            <p className="mt-1 text-[12px] text-muted">
              Trial accounts restrict SMS to verified recipients (max 100 messages) and generic predefined templates.
            </p>

            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink">Farmer Mobile Number *</label>
                  <input
                    type="tel"
                    placeholder="+91 96649 19302"
                    value={smsForm.toPhone}
                    onChange={(e) => setSmsForm((f) => ({ ...f, toPhone: e.target.value }))}
                    className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink">Farmer Name (Optional)</label>
                  <input
                    type="text"
                    placeholder="Ramesh Patel"
                    value={smsForm.farmerName}
                    onChange={(e) => setSmsForm((f) => ({ ...f, farmerName: e.target.value }))}
                    className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink">Notification Type</label>
                  <select
                    value={smsForm.eventType}
                    onChange={(e) => setSmsForm((f) => ({ ...f, eventType: e.target.value }))}
                    className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                  >
                    {(smsStatus?.templates || []).map((t) => (
                      <option key={t.eventType} value={t.eventType} disabled={smsStatus?.mode === 'TRIAL_TEMPLATE' && !t.enabledInTrial}>
                        {t.label} {!t.enabledInTrial && smsStatus?.mode === 'TRIAL_TEMPLATE' ? '(Disabled in trial)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[12px] font-medium text-ink">Booking Code (Optional)</label>
                  <input
                    type="text"
                    placeholder="BKG-2026-0001"
                    value={smsForm.bookingCode}
                    onChange={(e) => setSmsForm((f) => ({ ...f, bookingCode: e.target.value }))}
                    className="w-full rounded-btn border border-border px-3 py-2 text-[13px]"
                  />
                </div>
              </div>

              {activeSmsTpl && (
                <div className="rounded border border-warning/30 bg-[#fef3c7]/40 p-3 text-[12px]">
                  <div className="font-semibold text-ink">
                    Template Preview: <code>{activeSmsTpl.templateKey}</code>
                  </div>
                  <p className="mt-1 text-muted">{activeSmsTpl.disclaimer}</p>
                </div>
              )}

              <label className="flex items-start gap-2 rounded bg-surface p-2.5 text-[12px] text-ink">
                <input
                  type="checkbox"
                  checked={smsForm.consentConfirmed}
                  onChange={(e) => setSmsForm((f) => ({ ...f, consentConfirmed: e.target.checked }))}
                  className="mt-0.5"
                />
                <span>I confirm the farmer consented to receive this SMS and understands trial template limitations.</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setSmsModalOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  icon={Send}
                  loading={sendSmsMut.isPending}
                  disabled={
                    !smsForm.consentConfirmed ||
                    !smsForm.toPhone.trim() ||
                    (smsStatus?.mode === 'TRIAL_TEMPLATE' && activeSmsTpl && !activeSmsTpl.enabledInTrial)
                  }
                  onClick={() => sendSmsMut.mutate(smsForm)}
                >
                  Send SMS
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
