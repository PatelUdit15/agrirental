import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CalendarClock,
  CloudRain,
  Wrench,
  XCircle,
  RefreshCw,
  CheckCircle2,
  Tractor,
} from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  StatusBadge,
  Input,
  Textarea,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatINR, formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

const LIFECYCLE_STEPS = [
  'REQUESTED',
  'WAITLISTED',
  'ALLOCATED',
  'CONFIRMED',
  'IN_PROGRESS',
  'AWAITING_CONFIRMATION',
  'COMPLETED',
];

function LifecycleStepper({ status, t }) {
  if (status === 'CANCELLED') {
    return (
      <div className="mt-3 rounded-btn bg-[#fef2f2] px-3 py-2 text-[12px] font-medium text-danger">
        {t('status_CANCELLED')}
      </div>
    );
  }
  const activeIdx = Math.max(0, LIFECYCLE_STEPS.indexOf(status === 'RESCHEDULE_REQUIRED' ? 'WAITLISTED' : status));

  return (
    <div className="mt-3 flex items-center gap-1 overflow-x-auto pb-1">
      {LIFECYCLE_STEPS.map((step, idx) => {
        const done = idx < activeIdx || status === 'COMPLETED';
        const current = idx === activeIdx && status !== 'COMPLETED';
        return (
          <div key={step} className="flex shrink-0 items-center gap-1">
            <div
              className={`flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                done
                  ? 'bg-primary text-white'
                  : current
                  ? 'border border-primary bg-secondary text-ink'
                  : 'bg-app-bg text-muted'
              }`}
            >
              {done && <CheckCircle2 className="h-3 w-3" />}
              <span>{t(`status_${step}`)}</span>
            </div>
            {idx < LIFECYCLE_STEPS.length - 1 && (
              <span className={`h-0.5 w-3 ${idx < activeIdx ? 'bg-primary' : 'bg-border'}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

export default function FarmerBookingsPage() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [filterStatus, setFilterStatus] = useState('');
  const [cancelTarget, setCancelTarget] = useState(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reschedTarget, setReschedTarget] = useState(null);
  const [reschedDate, setReschedDate] = useState('');
  const [reschedReason, setReschedReason] = useState('');

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['farmer-bookings', filterStatus],
    queryFn: async () =>
      (await api.get(`/farmer/bookings${filterStatus ? `?status=${filterStatus}` : ''}`)).data?.data?.items || [],
  });

  const cancelMutation = useMutation({
    mutationFn: async ({ id, reason }) =>
      (await api.post(`/farmer/bookings/${id}/cancel`, { reason })).data?.data,
    onSuccess: () => {
      toast.success(t('status_CANCELLED'));
      queryClient.invalidateQueries({ queryKey: ['farmer-bookings'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
      setCancelTarget(null);
      setCancelReason('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const reschedMutation = useMutation({
    mutationFn: async ({ id, requestedStart, reason }) =>
      (await api.post(`/farmer/bookings/${id}/reschedule-request`, { requestedStart, reason })).data?.data,
    onSuccess: () => {
      toast.success(t('pendingRescheduleBadge'));
      queryClient.invalidateQueries({ queryKey: ['farmer-bookings'] });
      setReschedTarget(null);
      setReschedDate('');
      setReschedReason('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={5} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const bookings = data || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader
          title={t('bookingsTitle')}
          subtitle={t('bookingsSubtitle')}
          actions={
            <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
              {t('refresh')}
            </Button>
          }
        />

        {/* Status Filter Chips */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setFilterStatus('')}
            className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
              filterStatus === '' ? 'bg-primary text-white' : 'border border-border bg-card text-ink hover:bg-secondary/40'
            }`}
          >
            {t('allStatuses')}
          </button>
          {[...LIFECYCLE_STEPS, 'RESCHEDULE_REQUIRED', 'CANCELLED'].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setFilterStatus(st)}
              className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium transition-colors ${
                filterStatus === st ? 'bg-primary text-white' : 'border border-border bg-card text-ink hover:bg-secondary/40'
              }`}
            >
              {t(`status_${st}`)}
            </button>
          ))}
        </div>

        {bookings.length === 0 ? (
          <EmptyState title={t('noBookingsTitle')} description={t('noBookingsDesc')} icon={CalendarClock} />
        ) : (
          <div className="space-y-4">
            {bookings.map((b) => {
              const canModify = ['PENDING', 'WAITLISTED', 'CONFIRMED', 'RESCHEDULE_REQUIRED'].includes(b.status);
              return (
                <div key={b.id} className="rounded-card border border-border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Tractor className="h-4 w-4 text-primary" />
                        <h3 className="text-[16px] font-semibold text-ink">{b.serviceName}</h3>
                        <span className="text-[12px] text-muted">({b.code})</span>
                        {b.groupBookingCode && (
                          <span className="rounded bg-secondary px-2 py-0.5 text-[11px] font-medium text-ink">
                            {b.groupBookingCode}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[13px] text-muted">
                        {b.fieldName} ({b.villageName}) · {formatDateTimeIST(b.requestedStart)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {b.queuePosition != null && (
                        <span className="rounded-full bg-secondary/70 px-3 py-1 text-[12px] font-semibold text-ink">
                          {t('queuePos')} #{b.queuePosition}
                        </span>
                      )}
                      <StatusBadge status={b.lifecycleStatus} label={t(`status_${b.lifecycleStatus}`)} />
                    </div>
                  </div>

                  <LifecycleStepper status={b.lifecycleStatus} t={t} />

                  <div className="mt-4 grid grid-cols-2 gap-3 rounded-btn bg-app-bg p-3 text-[12px] sm:grid-cols-4">
                    <div>
                      <p className="text-muted">{t('quantity')}</p>
                      <p className="font-semibold text-ink">
                        {b.estimatedQuantity} {b.billingUnit?.replace('PER_', '')}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted">{t('estimatedCost')}</p>
                      <p className="font-semibold text-primary">
                        {b.estimatedAmount != null ? formatINR(b.estimatedAmount) : '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted">{t('assignedMachine')}</p>
                      <p className="font-semibold text-ink">
                        {b.assignedEquipment?.length
                          ? b.assignedEquipment.map((e) => e.label).join(', ')
                          : '—'}
                      </p>
                    </div>
                    <div>
                      <p className="text-muted">{t('assignedOperator')}</p>
                      <p className="font-semibold text-ink">{b.assignedOperator || '—'}</p>
                    </div>
                  </div>

                  {b.weatherDelay && (
                    <div className="mt-3 flex items-start gap-2 rounded-btn border border-warning/30 bg-[#fffbeb] p-3 text-[12px] text-ink">
                      <CloudRain className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                      <div>
                        <p className="font-semibold text-warning">{t('weatherDelay')}</p>
                        <p>{b.weatherDelay.reason}</p>
                        {b.weatherDelay.preservedPriority && (
                          <p className="font-medium text-primary">{t('priorityPreserved')}</p>
                        )}
                      </div>
                    </div>
                  )}

                  {b.breakdownUpdate && (
                    <div className="mt-3 flex items-start gap-2 rounded-btn border border-danger/30 bg-[#fef2f2] p-3 text-[12px] text-ink">
                      <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                      <div>
                        <p className="font-semibold text-danger">{t('breakdownUpdate')}</p>
                        <p>{b.breakdownUpdate.reason}</p>
                      </div>
                    </div>
                  )}

                  {b.pendingRescheduleRequest && (
                    <div className="mt-3 rounded-btn border border-info/30 bg-[#eff6ff] p-2.5 text-[12px] text-ink">
                      <strong>{t('pendingRescheduleBadge')}:</strong>{' '}
                      {formatDateTimeIST(b.pendingRescheduleRequest.requestedStart)} — {b.pendingRescheduleRequest.reason}
                    </div>
                  )}

                  {canModify && (
                    <div className="mt-4 flex flex-wrap justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        icon={CalendarClock}
                        onClick={() => {
                          setReschedTarget(b);
                          setReschedDate('');
                          setReschedReason('');
                        }}
                      >
                        {t('requestReschedule')}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        icon={XCircle}
                        onClick={() => {
                          setCancelTarget(b);
                          setCancelReason('');
                        }}
                      >
                        {t('cancelBooking')}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Cancel Modal */}
        <Modal
          open={Boolean(cancelTarget)}
          onClose={() => setCancelTarget(null)}
          title={`${t('cancelBooking')} (${cancelTarget?.code || ''})`}
          size="sm"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              cancelMutation.mutate({ id: cancelTarget.id, reason: cancelReason });
            }}
            className="space-y-4"
          >
            <Textarea
              label={t('cancelReason')}
              required
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCancelTarget(null)}>
                {t('close')}
              </Button>
              <Button type="submit" variant="danger" loading={cancelMutation.isPending}>
                {t('cancelBooking')}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Reschedule Request Modal */}
        <Modal
          open={Boolean(reschedTarget)}
          onClose={() => setReschedTarget(null)}
          title={`${t('requestReschedule')} (${reschedTarget?.code || ''})`}
          size="sm"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              reschedMutation.mutate({
                id: reschedTarget.id,
                requestedStart: new Date(reschedDate).toISOString(),
                reason: reschedReason,
              });
            }}
            className="space-y-4"
          >
            <Input
              label={t('newPreferredDate')}
              type="datetime-local"
              required
              value={reschedDate}
              onChange={(e) => setReschedDate(e.target.value)}
            />
            <Textarea
              label={t('rescheduleReason')}
              required
              rows={3}
              value={reschedReason}
              onChange={(e) => setReschedReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setReschedTarget(null)}>
                {t('close')}
              </Button>
              <Button type="submit" loading={reschedMutation.isPending}>
                {t('submit')}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </FarmerPortalShell>
  );
}
