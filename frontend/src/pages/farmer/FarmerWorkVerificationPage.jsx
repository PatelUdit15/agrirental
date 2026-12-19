import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ClipboardCheck, CheckCircle2, AlertTriangle, Camera, RefreshCw } from 'lucide-react';
import { api } from '../../services/api.js';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  StatusBadge,
  Select,
  Textarea,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { formatINR, formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';
import FarmerPortalShell from '../../components/farmer/FarmerPortalShell.jsx';

export default function FarmerWorkVerificationPage() {
  const { t } = useLanguage();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [confirmTarget, setConfirmTarget] = useState(null);
  const [ackChecked, setAckChecked] = useState(false);
  const [confirmNotes, setConfirmNotes] = useState('');

  const [disputeTarget, setDisputeTarget] = useState(null);
  const [disputeCategory, setDisputeCategory] = useState('AREA_MISMATCH');
  const [disputeReason, setDisputeReason] = useState('');

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['farmer-verifications'],
    queryFn: async () => (await api.get('/farmer/work-verifications')).data?.data?.items || [],
  });

  const confirmMutation = useMutation({
    mutationFn: async ({ id, notes }) =>
      (await api.post(`/farmer/work-verifications/${id}/confirm`, { acknowledged: true, notes })).data?.data,
    onSuccess: () => {
      toast.success(t('workConfirmed'));
      queryClient.invalidateQueries({ queryKey: ['farmer-verifications'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-bookings'] });
      setConfirmTarget(null);
      setAckChecked(false);
      setConfirmNotes('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const disputeMutation = useMutation({
    mutationFn: async ({ id, disputeCategory: cat, disputeReason: reason }) =>
      (await api.post(`/farmer/work-verifications/${id}/dispute`, { disputeCategory: cat, disputeReason: reason }))
        .data?.data,
    onSuccess: () => {
      toast.success(t('disputeSubmitted'));
      queryClient.invalidateQueries({ queryKey: ['farmer-verifications'] });
      queryClient.invalidateQueries({ queryKey: ['farmer-dashboard'] });
      setDisputeTarget(null);
      setDisputeReason('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <FarmerPortalShell><LoadingSkeleton rows={5} /></FarmerPortalShell>;
  if (isError) return <FarmerPortalShell><ErrorState message={extractErrorMessage(error)} onRetry={refetch} /></FarmerPortalShell>;

  const jobs = data || [];

  return (
    <FarmerPortalShell>
      <div className="space-y-6">
        <PageHeader
          title={t('verifyTitle')}
          subtitle={t('verifySubtitle')}
          actions={
            <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
              {t('refresh')}
            </Button>
          }
        />

        {jobs.length === 0 ? (
          <EmptyState title={t('noWorkTitle')} description={t('noWorkDesc')} icon={ClipboardCheck} />
        ) : (
          <div className="space-y-4">
            {jobs.map((job) => {
              const verStatus = job.verification?.status || 'PENDING';
              return (
                <div key={job.id} className="rounded-card border border-border bg-card p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="text-[16px] font-semibold text-ink">
                        {job.rentalServiceName} · <span className="text-[13px] font-normal text-muted">{job.jobNumber}</span>
                      </h3>
                      <p className="text-[13px] text-muted">
                        {job.fieldName} ({job.villageName}) · {t('assignedOperator')}: {job.operatorName}
                      </p>
                      {job.completedAt && (
                        <p className="text-[12px] text-muted">{formatDateTimeIST(job.completedAt)}</p>
                      )}
                    </div>
                    <StatusBadge status={verStatus} label={t(`status_${verStatus}`)} />
                  </div>

                  {/* Meter & Area Grid */}
                  <div className="mt-4 grid grid-cols-2 gap-3 rounded-btn bg-app-bg p-3.5 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
                    <div>
                      <p className="text-[11px] text-muted">{t('startMeter')}</p>
                      <p className="font-semibold text-ink">{job.startMeterReading ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('endMeter')}</p>
                      <p className="font-semibold text-ink">{job.endMeterReading ?? '—'}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('engineHours')}</p>
                      <p className="font-semibold text-ink">{job.engineHours} hrs</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('nonBillableHours')}</p>
                      <p className="font-semibold text-warning">{job.approvedNonBillableHours} hrs</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('billableHours')}</p>
                      <p className="font-semibold text-primary">{job.approvedBillableHours} hrs</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-muted">{t('actualArea')}</p>
                      <p className="font-semibold text-primary">
                        {job.actualAreaAcres} <span className="text-[11px] font-normal text-muted">/ {job.estimatedAcres}</span>
                      </p>
                    </div>
                  </div>

                  {/* Charges Banner */}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-btn border border-primary/30 bg-secondary/40 px-4 py-3">
                    <div className="text-[13px] text-ink">
                      Rate: <strong>{formatINR(job.appliedRate)}</strong> / {job.billingUnit}
                    </div>
                    <div className="text-right">
                      <span className="mr-2 text-[12px] text-muted">{t('calculatedCharge')}:</span>
                      <strong className="text-[18px] text-primary">{formatINR(job.calculatedCharge)}</strong>
                    </div>
                  </div>

                  {/* Field Photos */}
                  <div className="mt-4">
                    <p className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                      <Camera className="h-3.5 w-3.5 text-primary" />
                      {t('fieldPhotos')} ({job.photos?.length || 0})
                    </p>
                    {!job.photos?.length ? (
                      <p className="text-[12px] text-muted">{t('noPhotos')}</p>
                    ) : (
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {job.photos.map((p) => (
                          <a
                            key={p.id}
                            href={p.fileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="overflow-hidden rounded-btn border border-border bg-app-bg"
                          >
                            <img
                              src={p.fileUrl}
                              alt={p.caption || p.category}
                              className="h-28 w-full object-cover"
                            />
                            <p className="truncate px-2 py-1 text-[11px] text-muted">{p.caption || p.category}</p>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>

                  {job.verification?.disputeReason && (
                    <div className="mt-3 rounded-btn border border-danger/30 bg-[#fef2f2] p-3 text-[12px] text-danger">
                      <strong>{t('status_DISPUTED')}:</strong> {job.verification.disputeReason}
                    </div>
                  )}

                  {job.canVerify && (
                    <div className="mt-4 flex flex-wrap justify-end gap-2">
                      <Button
                        variant="outline"
                        icon={AlertTriangle}
                        onClick={() => {
                          setDisputeTarget(job);
                          setDisputeReason('');
                        }}
                      >
                        {t('raiseDispute')}
                      </Button>
                      <Button
                        icon={CheckCircle2}
                        onClick={() => {
                          setConfirmTarget(job);
                          setAckChecked(false);
                          setConfirmNotes('');
                        }}
                      >
                        {t('confirmWork')}
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Confirm Modal */}
        <Modal
          open={Boolean(confirmTarget)}
          onClose={() => setConfirmTarget(null)}
          title={`${t('confirmWork')} (${confirmTarget?.jobNumber || ''})`}
          size="sm"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              confirmMutation.mutate({ id: confirmTarget.id, notes: confirmNotes });
            }}
            className="space-y-4"
          >
            <div className="rounded-btn bg-app-bg p-3 text-[13px]">
              <p className="font-semibold text-ink">{confirmTarget?.rentalServiceName}</p>
              <p className="text-muted">
                {t('billableHours')}: {confirmTarget?.approvedBillableHours} · {t('actualArea')}:{' '}
                {confirmTarget?.actualAreaAcres} ac
              </p>
              <p className="mt-1 text-[16px] font-bold text-primary">
                {t('calculatedCharge')}: {formatINR(confirmTarget?.calculatedCharge)}
              </p>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-[13px] text-ink">
              <input
                type="checkbox"
                checked={ackChecked}
                onChange={(e) => setAckChecked(e.target.checked)}
                required
                className="mt-0.5 h-4 w-4 rounded border-border text-primary focus:ring-primary"
              />
              <span>{t('acknowledgeCheck')}</span>
            </label>

            <Textarea
              label={t('bookingNotes')}
              rows={2}
              value={confirmNotes}
              onChange={(e) => setConfirmNotes(e.target.value)}
            />

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setConfirmTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" disabled={!ackChecked} loading={confirmMutation.isPending}>
                {t('confirmWork')}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Dispute Modal */}
        <Modal
          open={Boolean(disputeTarget)}
          onClose={() => setDisputeTarget(null)}
          title={`${t('raiseDispute')} (${disputeTarget?.jobNumber || ''})`}
          size="sm"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              disputeMutation.mutate({
                id: disputeTarget.id,
                disputeCategory,
                disputeReason,
              });
            }}
            className="space-y-4"
          >
            <Select
              label={t('disputeCategory')}
              value={disputeCategory}
              onChange={(e) => setDisputeCategory(e.target.value)}
              options={[
                { value: 'AREA_MISMATCH', label: 'Area Mismatch' },
                { value: 'HOURS_MISMATCH', label: 'Hours / Meter Mismatch' },
                { value: 'DOWNTIME_DISPUTE', label: 'Downtime / Idle Hours' },
                { value: 'QUALITY_ISSUE', label: 'Work Quality Issue' },
                { value: 'RATE_MISMATCH', label: 'Rate Mismatch' },
                { value: 'OTHER', label: 'Other' },
              ]}
            />
            <Textarea
              label={t('disputeReason')}
              required
              rows={3}
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDisputeTarget(null)}>
                {t('cancel')}
              </Button>
              <Button type="submit" variant="danger" loading={disputeMutation.isPending}>
                {t('raiseDispute')}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </FarmerPortalShell>
  );
}
