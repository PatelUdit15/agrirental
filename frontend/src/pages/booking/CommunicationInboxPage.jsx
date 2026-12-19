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
  const [tab, setTab] = useState('callbacks');

  const q = useQuery({
    queryKey: ['telephony-inbox'],
    queryFn: () => unwrap(api.get('/telephony/inbox')),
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

  if (q.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (q.error) return <ErrorState message={extractErrorMessage(q.error)} onRetry={q.refetch} />;

  const { provider, counts, calls, callbacks } = q.data;
  const isLive = provider.mode === 'LIVE';

  return (
    <div>
      <PageHeader
        title="Communication Inbox (Exotel)"
        subtitle="Incoming calls, missed-call requests, farmer caller identification, and pending callbacks. Passthru + Hangup calls never auto-confirm bookings."
        actions={
          <Button variant="outline" size="sm" icon={RefreshCw} onClick={() => q.refetch()}>
            Refresh
          </Button>
        }
      />

      {/* Provider Connectivity Status Banner */}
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

      {/* KPIs */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Incoming Calls" value={counts.total_calls} icon={PhoneIncoming} />
        <StatCard title="Missed-Call Requests" value={counts.missed_calls} icon={PhoneMissed} tone="warning" />
        <StatCard title="Pending Callbacks" value={counts.pending_callbacks} subtitle={`${counts.completed_callbacks} completed`} icon={PhoneCall} tone={counts.pending_callbacks > 0 ? 'danger' : 'success'} />
        <StatCard title="Matched Farmers" value={counts.matched_farmers} subtitle={`${counts.simulated_events} simulated event(s)`} icon={UserCheck} tone="info" />
      </div>

      {/* Tabs */}
      <div className="mb-4 flex gap-2 border-b border-border">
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
    </div>
  );
}
