import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Gauge, Ruler, Camera, RefreshCw, AlertTriangle } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  FileUpload,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { MediaPreview } from '../../modules/operator/components/MediaPreview.jsx';
import { extractErrorMessage, formatDateTimeIST, formatINRPrecise } from '../../utils/format.js';

export default function OperatorJobMeasurementsPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const equipmentOptions = (job?.resources || [])
    .filter((r) => r.equipmentId)
    .map((r) => ({
      value: r.equipmentId,
      label: `${r.equipmentCodeSnapshot || r.equipmentId} — ${r.equipmentNameSnapshot || r.resourceRole}`,
    }));

  const [selectedEq, setSelectedEq] = useState('');
  const [startReading, setStartReading] = useState('');
  const [endReading, setEndReading] = useState('');
  const [actualAcres, setActualAcres] = useState('');
  const [discrepancyReason, setDiscrepancyReason] = useState('');

  // Photo upload with progress and retry support
  const [photoCategory, setPhotoCategory] = useState('FIELD_COMPLETION');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [failedFile, setFailedFile] = useState(null);

  // Correction modal state
  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [corrStart, setCorrStart] = useState('');
  const [corrEnd, setCorrEnd] = useState('');
  const [corrReason, setCorrReason] = useState('');

  const meterMut = useMutation({
    mutationFn: (payload) => operatorApi.recordMeter(id, payload),
    onSuccess: (res) => {
      toast.success('Engine-hour meter reading saved');
      if (res?.rohitComparison?.note) toast.info(res.rohitComparison.note);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const areaMut = useMutation({
    mutationFn: (payload) => operatorApi.recordArea(id, payload),
    onSuccess: (res) => {
      toast.success(
        res.requiresReview
          ? 'Actual acreage saved and flagged for manager discrepancy review'
          : 'Actual acreage saved'
      );
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const photoMut = useMutation({
    mutationFn: (file) =>
      operatorApi.uploadPhoto(id, file, {
        category: photoCategory,
        onProgress: setUploadProgress,
      }),
    onSuccess: () => {
      toast.success('Photograph uploaded and attached to job');
      setUploadProgress(0);
      setFailedFile(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err, file) => {
      setFailedFile(file);
      setUploadProgress(0);
      toast.error(extractErrorMessage(err, 'Photo upload failed. Use Retry.'));
    },
  });

  const corrReqMut = useMutation({
    mutationFn: ({ readingId, payload }) => operatorApi.requestMeterCorrection(id, readingId, payload),
    onSuccess: () => {
      toast.success('Meter correction request submitted');
      setCorrectionTarget(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const corrReviewMut = useMutation({
    mutationFn: ({ readingId, decision }) =>
      operatorApi.reviewMeterCorrection(id, readingId, { decision }),
    onSuccess: () => {
      toast.success('Meter correction reviewed');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const activeEqId = selectedEq || equipmentOptions[0]?.value || '';
  const activeEqObj = (job.resources || []).find((r) => r.equipmentId === activeEqId);
  const hours = job.approvedWorkHours?.[0];
  const latestArea = job.areaMeasurements?.[0];
  const canReview = user?.role === 'FLEET_MANAGER' || user?.role === 'SUPER_ADMIN';

  const handleSaveMeter = (e) => {
    e.preventDefault();
    meterMut.mutate({
      equipmentId: activeEqId,
      equipmentCodeSnapshot: activeEqObj?.equipmentCodeSnapshot,
      equipmentNameSnapshot: activeEqObj?.equipmentNameSnapshot,
      startReading,
      endReading: endReading === '' ? null : endReading,
    });
  };

  const approveHoursMut = useMutation({
    mutationFn: (payload) => operatorApi.approveWorkHours(id, payload),
    onSuccess: () => {
      toast.success('Operator payable hours approved for payroll');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const handleSaveArea = (e) => {
    e.preventDefault();
    areaMut.mutate({
      actualAreaAcres: actualAcres,
      discrepancyReason: discrepancyReason || undefined,
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Meters, Area & Photos: ${job.jobNumber}`}
        subtitle={`${job.rentalServiceName} · ${job.farmerNameSnapshot}`}
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      {/* 3 Independent Working-Hour Metrics Summary */}
      {hours && (
        <div className="rounded-card border border-primary/25 bg-card p-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-ink">Independent Hour &amp; Charge Breakdown</h3>
            <StatusBadge status={hours.approvalStatus} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-[13px]">
            <div className="rounded-btn bg-app-bg p-2.5">
              <p className="text-muted text-[11px]">Engine Hours (Rohit)</p>
              <p className="font-semibold text-ink">{hours.engineHours} hrs</p>
            </div>
            <div className="rounded-btn bg-app-bg p-2.5">
              <p className="text-muted text-[11px]">Non-Billable Downtime</p>
              <p className="font-semibold text-ink">{hours.approvedNonBillableDowntimeHrs} hrs</p>
            </div>
            <div className="rounded-btn bg-secondary/40 p-2.5">
              <p className="text-muted text-[11px]">Billable Hours (Daksh)</p>
              <p className="font-semibold text-primary">{hours.approvedBillableHours} hrs</p>
            </div>
            <div className="rounded-btn bg-app-bg p-2.5">
              <p className="text-muted text-[11px]">Proposed Payable</p>
              <p className="font-semibold text-ink">{hours.proposedPayableHours ?? hours.approvedBillableHours} hrs</p>
            </div>
            <div className="rounded-btn bg-secondary/40 p-2.5">
              <p className="text-muted text-[11px]">Approved Payable (Payroll)</p>
              <p className="font-semibold text-primary">{hours.approvedPayableHours} hrs</p>
            </div>
            <div className="rounded-btn bg-secondary/40 p-2.5">
              <p className="text-muted text-[11px]">Expected Charge</p>
              <p className="font-semibold text-ink">{formatINRPrecise(hours.expectedChargeAmount)}</p>
            </div>
          </div>
          {canReview && hours.approvalStatus !== 'APPROVED' && (
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="primary"
                className="min-h-[40px]"
                loading={approveHoursMut.isPending}
                onClick={() =>
                  approveHoursMut.mutate({
                    approvedPayableHours: Number(hours.proposedPayableHours || hours.approvedBillableHours || 0),
                    notes: 'Manager approved payable hours for payroll',
                  })
                }
              >
                Approve Payable Hours ({hours.proposedPayableHours ?? hours.approvedBillableHours} hrs)
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Engine-Hour Meter Readings */}
        <form onSubmit={handleSaveMeter} className="rounded-card border border-border bg-card p-card space-y-3">
          <div className="flex items-center gap-2">
            <Gauge className="h-5 w-5 text-primary" />
            <h3 className="text-[16px] font-semibold text-ink">Engine-Hour Meter Reading</h3>
          </div>
          <Select
            label="Equipment"
            value={activeEqId}
            onChange={(e) => setSelectedEq(e.target.value)}
            options={equipmentOptions}
            className="min-h-[44px]"
          />
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Start Meter (hrs)"
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              required
              value={startReading}
              onChange={(e) => setStartReading(e.target.value)}
              placeholder="e.g. 1250"
              className="min-h-[44px]"
            />
            <Input
              label="End Meter (hrs)"
              type="number"
              inputMode="decimal"
              step="0.1"
              min="0"
              value={endReading}
              onChange={(e) => setEndReading(e.target.value)}
              placeholder="e.g. 1255"
              className="min-h-[44px]"
            />
          </div>
          <Button type="submit" variant="primary" className="w-full min-h-[44px]" loading={meterMut.isPending}>
            Save Meter Reading
          </Button>

          {(job.meterReadings || []).length > 0 && (
            <div className="space-y-2 pt-2 border-t border-border">
              <p className="text-[12px] font-semibold text-muted uppercase">Recorded Meters</p>
              {job.meterReadings.map((mr) => (
                <div key={mr.id} className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-ink">{mr.equipmentCodeSnapshot || mr.equipmentId}</span>
                    <StatusBadge status={mr.correctionStatus} />
                  </div>
                  <p className="text-ink">
                    Start: <strong>{mr.startReading}</strong> · End: <strong>{mr.endReading ?? '—'}</strong> · Usage: <strong>{mr.engineUsageHours ?? '—'} hrs</strong>
                  </p>
                  {mr.rohitComparisonNote && (
                    <p className="text-[11px] text-muted">{mr.rohitComparisonNote}</p>
                  )}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCorrectionTarget(mr.id);
                        setCorrStart(mr.startReading);
                        setCorrEnd(mr.endReading ?? '');
                      }}
                    >
                      Request Correction
                    </Button>
                    {canReview && mr.correctionStatus === 'CORRECTION_REQUESTED' && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => corrReviewMut.mutate({ readingId: mr.id, decision: 'APPROVED' })}
                      >
                        Approve Correction
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {correctionTarget && (
            <div className="rounded-btn border border-warning/40 bg-[#fffbeb] p-3 space-y-2">
              <p className="text-[13px] font-semibold text-ink">Request Meter Correction (Manager Review)</p>
              <div className="grid grid-cols-2 gap-2">
                <Input label="Corrected Start" type="number" step="0.1" value={corrStart} onChange={(e) => setCorrStart(e.target.value)} />
                <Input label="Corrected End" type="number" step="0.1" value={corrEnd} onChange={(e) => setCorrEnd(e.target.value)} />
              </div>
              <Input label="Reason" required value={corrReason} onChange={(e) => setCorrReason(e.target.value)} />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  loading={corrReqMut.isPending}
                  onClick={() =>
                    corrReqMut.mutate({
                      readingId: correctionTarget,
                      payload: {
                        proposedCorrectedStart: corrStart,
                        proposedCorrectedEnd: corrEnd === '' ? null : corrEnd,
                        correctionReason: corrReason,
                      },
                    })
                  }
                >
                  Submit Request
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setCorrectionTarget(null)}>Cancel</Button>
              </div>
            </div>
          )}
        </form>

        {/* Actual Area Measurement */}
        <form onSubmit={handleSaveArea} className="rounded-card border border-border bg-card p-card space-y-3">
          <div className="flex items-center gap-2">
            <Ruler className="h-5 w-5 text-primary" />
            <h3 className="text-[16px] font-semibold text-ink">Actual Field Area Measurement</h3>
          </div>
          <div className="grid grid-cols-2 gap-3 rounded-btn border border-border bg-app-bg p-3 text-[13px]">
            <div>
              <p className="text-[11px] text-muted">Registered Field (Read-Only)</p>
              <p className="font-semibold text-ink">
                {job.registeredAreaOriginal || '—'} ({job.registeredAreaAcres || '—'} ac)
              </p>
            </div>
            <div>
              <p className="text-[11px] text-muted">Booking Estimate (Read-Only)</p>
              <p className="font-semibold text-ink">{job.estimatedAcres} acres</p>
            </div>
          </div>

          <Input
            label="Actual Completed Area (Acres)"
            type="number"
            inputMode="decimal"
            step="0.01"
            min="0.01"
            required
            value={actualAcres}
            onChange={(e) => setActualAcres(e.target.value)}
            placeholder="e.g. 3.0"
            className="min-h-[44px]"
          />
          <Textarea
            label="Discrepancy Explanation (required if ≥ 15% difference)"
            value={discrepancyReason}
            onChange={(e) => setDiscrepancyReason(e.target.value)}
            placeholder="e.g., Farmer stated 12 bigha, actual rotavator pass covered 3.0 acres."
          />
          <Button type="submit" variant="primary" className="w-full min-h-[44px]" loading={areaMut.isPending}>
            Save Actual Acreage
          </Button>

          {latestArea && (
            <div className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-ink">Latest Actual: {latestArea.actualAreaAcres} acres</span>
                <StatusBadge status={latestArea.reviewStatus} />
              </div>
              {latestArea.requiresReview && (
                <p className="flex items-center gap-1 text-[12px] text-warning font-medium">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Discrepancy {latestArea.discrepancyPercent}% flagged for manager review
                </p>
              )}
              {latestArea.discrepancyReason && <p className="text-[12px] text-muted">{latestArea.discrepancyReason}</p>}
            </div>
          )}
        </form>
      </div>

      {/* Completion Photographs */}
      <div className="rounded-card border border-border bg-card p-card space-y-4">
        <div className="flex items-center gap-2">
          <Camera className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Field & Meter Photographs</h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            label="Photo Category"
            value={photoCategory}
            onChange={(e) => setPhotoCategory(e.target.value)}
            options={[
              { value: 'FIELD_COMPLETION', label: 'Field Completion' },
              { value: 'METER_START', label: 'Start Meter Reading' },
              { value: 'METER_END', label: 'End Meter Reading' },
              { value: 'ARRIVAL_SITE', label: 'Field Arrival' },
            ]}
            className="min-h-[44px]"
          />
          <FileUpload
            label="Capture or Select Photo"
            accept=".png,.jpg,.jpeg,.webp,.pdf"
            uploading={photoMut.isPending}
            onFileSelect={(file) => photoMut.mutate(file)}
            helperText="PNG, JPG, WEBP or PDF up to 5 MB"
          />
        </div>

        {photoMut.isPending && (
          <div className="space-y-1">
            <div className="flex justify-between text-[12px] text-muted">
              <span>Uploading photograph...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-app-bg overflow-hidden">
              <div className="h-full bg-primary transition-all" style={{ width: `${uploadProgress}%` }} />
            </div>
          </div>
        )}

        {failedFile && (
          <Button variant="outline" icon={RefreshCw} onClick={() => photoMut.mutate(failedFile)} className="min-h-[44px]">
            Retry Upload ({failedFile.name})
          </Button>
        )}

        {(job.photos || []).length > 0 && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {job.photos.map((p) => {
              const isCloud = p.fileUrl?.startsWith('http');
              return (
                <div key={p.id} className="rounded-btn border border-border bg-app-bg p-2.5 text-[12px] space-y-2">
                  <MediaPreview
                    url={p.fileUrl}
                    fileName={p.fileName}
                    mimeType={p.mimeType}
                    className="h-36 w-full object-cover"
                  />
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-ink truncate">{p.fileName}{p.isLockedAfterVerification ? ' 🔒' : ''}</p>
                      <StatusBadge status={isCloud ? 'LIVE' : 'SIMULATED'} label={isCloud ? 'Cloud' : 'Local'} />
                    </div>
                    <p className="text-muted">{p.category} · {formatDateTimeIST(p.uploadedAt)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
