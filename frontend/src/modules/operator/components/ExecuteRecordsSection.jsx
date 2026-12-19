import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Gauge,
  Ruler,
  Clock,
  Wrench,
  Fuel,
  Camera,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Layers,
} from 'lucide-react';
import {
  StatusBadge,
  Button,
  Input,
} from '../../../components/shared/index.js';
import { useAuth } from '../../../context/AuthContext.jsx';
import { useToast } from '../../../context/ToastContext.jsx';
import { operatorApi } from '../operatorApi.js';
import { MediaPreview } from './MediaPreview.jsx';
import {
  extractErrorMessage,
  formatDateTimeIST,
  formatINRPrecise,
  humanizeEnum,
} from '../../../utils/format.js';

const PHOTO_LABELS = {
  ARRIVAL_SITE: 'Arrival Proof',
  METER_START: 'Start Meter',
  METER_END: 'End Meter',
  FIELD_COMPLETION: 'Work Completed',
  DOWNTIME_PROOF: 'Pause / Resume Proof',
  BREAKDOWN_PROOF: 'Breakdown Proof',
  OTHER: 'Receipt / Other',
};

/**
 * Displays all persisted operational records, evidence photos, and manager review actions
 * below the step-by-step Execute workflow (keeps 100% parity with the removed standalone
 * Measurements, Downtime, Fuel, and Breakdown pages).
 */
export function ExecuteRecordsSection({ job }) {
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const canReview = user?.role === 'FLEET_MANAGER' || user?.role === 'SUPER_ADMIN';
  const jobId = job.id;

  const [correctionTarget, setCorrectionTarget] = useState(null);
  const [corrStart, setCorrStart] = useState('');
  const [corrEnd, setCorrEnd] = useState('');
  const [corrReason, setCorrReason] = useState('');

  const approveDowntimeMut = useMutation({
    mutationFn: ({ downtimeId, approvalStatus }) =>
      operatorApi.approveDowntime(jobId, downtimeId, { approvalStatus }),
    onSuccess: () => {
      toast.success('Downtime decision saved and hours recalculated');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const approveHoursMut = useMutation({
    mutationFn: (payload) => operatorApi.approveWorkHours(jobId, payload),
    onSuccess: () => {
      toast.success('Operator payable hours approved for payroll');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const corrReqMut = useMutation({
    mutationFn: ({ readingId, payload }) =>
      operatorApi.requestMeterCorrection(jobId, readingId, payload),
    onSuccess: () => {
      toast.success('Meter correction request submitted for manager review');
      setCorrectionTarget(null);
      setCorrReason('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const corrReviewMut = useMutation({
    mutationFn: ({ readingId, decision }) =>
      operatorApi.reviewMeterCorrection(jobId, readingId, { decision }),
    onSuccess: () => {
      toast.success('Meter correction reviewed');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const hours = job.approvedWorkHours?.[0];
  const meterReadings = job.meterReadings || [];
  const areaMeasurements = job.areaMeasurements || [];
  const segments = job.segments || [];
  const downtimes = job.downtimes || [];
  const breakdowns = job.breakdowns || [];
  const fuelLogs = job.fuelLogs || [];
  const photos = job.photos || [];

  const hasAnyRecord =
    Boolean(hours) ||
    meterReadings.length > 0 ||
    areaMeasurements.length > 0 ||
    segments.length > 0 ||
    downtimes.length > 0 ||
    breakdowns.length > 0 ||
    fuelLogs.length > 0 ||
    photos.length > 0;

  if (!hasAnyRecord) return null;

  return (
    <div className="space-y-4 pt-2">
      <div className="flex items-center gap-2 px-1">
        <h2 className="text-[14px] font-semibold uppercase tracking-wider text-muted">
          Saved Job Records &amp; Evidence
        </h2>
        <div className="h-px flex-1 bg-border" />
      </div>

      {/* Independent Hour & Charge Breakdown */}
      {hours && (
        <div className="rounded-card border border-primary/25 bg-card p-card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[15px] font-semibold text-ink">
              Independent Hour &amp; Charge Breakdown
            </h3>
            <StatusBadge status={hours.approvalStatus} />
          </div>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-[13px]">
            <div className="rounded-btn bg-app-bg p-2.5">
              <p className="text-muted text-[11px]">Engine Hrs (Rohit)</p>
              <p className="font-semibold text-ink">{hours.engineHours} hrs</p>
            </div>
            <div className="rounded-btn bg-app-bg p-2.5">
              <p className="text-muted text-[11px]">Non-Billable Downtime</p>
              <p className="font-semibold text-ink">{hours.approvedNonBillableDowntimeHrs} hrs</p>
            </div>
            <div className="rounded-btn bg-secondary/40 p-2.5">
              <p className="text-muted text-[11px]">Billable Hrs (Daksh)</p>
              <p className="font-semibold text-primary">{hours.approvedBillableHours} hrs</p>
            </div>
            <div className="rounded-btn bg-app-bg p-2.5">
              <p className="text-muted text-[11px]">Proposed Payable</p>
              <p className="font-semibold text-ink">
                {hours.proposedPayableHours ?? hours.approvedBillableHours} hrs
              </p>
            </div>
            <div className="rounded-btn bg-secondary/40 p-2.5">
              <p className="text-muted text-[11px]">Approved Payable</p>
              <p className="font-semibold text-primary">{hours.approvedPayableHours} hrs</p>
            </div>
            <div className="rounded-btn bg-secondary/40 p-2.5">
              <p className="text-muted text-[11px]">Expected Charge</p>
              <p className="font-semibold text-ink">
                {formatINRPrecise(hours.expectedChargeAmount)}
              </p>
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
                    approvedPayableHours: Number(
                      hours.proposedPayableHours || hours.approvedBillableHours || 0
                    ),
                    notes: 'Manager approved payable hours for payroll',
                  })
                }
              >
                Approve Payable Hours ({hours.proposedPayableHours ?? hours.approvedBillableHours}{' '}
                hrs)
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Recorded Meters & Area Measurements */}
      {(meterReadings.length > 0 || areaMeasurements.length > 0) && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {meterReadings.length > 0 && (
            <div className="rounded-card border border-border bg-card p-card space-y-2.5">
              <div className="flex items-center gap-2">
                <Gauge className="h-4 w-4 text-primary" />
                <h3 className="text-[15px] font-semibold text-ink">
                  Recorded Meter Readings ({meterReadings.length})
                </h3>
              </div>
              {meterReadings.map((mr) => (
                <div
                  key={mr.id}
                  className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      {mr.equipmentCodeSnapshot || mr.equipmentId}
                    </span>
                    <StatusBadge status={mr.correctionStatus} />
                  </div>
                  <p className="text-ink">
                    Start: <strong>{mr.startReading}</strong> · End:{' '}
                    <strong>{mr.endReading ?? '—'}</strong> · Usage:{' '}
                    <strong>{mr.engineUsageHours ?? '—'} hrs</strong>
                  </p>
                  {mr.rohitComparisonNote && (
                    <p className="text-[11px] text-muted">{mr.rohitComparisonNote}</p>
                  )}
                  {(mr.startPhotoUrl || mr.endPhotoUrl) && (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {mr.startPhotoUrl && (
                        <div>
                          <p className="mb-1 text-[10px] font-semibold uppercase text-muted">
                            Start Meter Photo
                          </p>
                          <MediaPreview
                            url={mr.startPhotoUrl}
                            fileName="start-meter"
                            className="h-24 w-full object-cover"
                          />
                        </div>
                      )}
                      {mr.endPhotoUrl && (
                        <div>
                          <p className="mb-1 text-[10px] font-semibold uppercase text-muted">
                            End Meter Photo
                          </p>
                          <MediaPreview
                            url={mr.endPhotoUrl}
                            fileName="end-meter"
                            className="h-24 w-full object-cover"
                          />
                        </div>
                      )}
                    </div>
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
                        onClick={() =>
                          corrReviewMut.mutate({ readingId: mr.id, decision: 'APPROVED' })
                        }
                      >
                        Approve Correction
                      </Button>
                    )}
                  </div>
                </div>
              ))}

              {correctionTarget && (
                <div className="rounded-btn border border-warning/40 bg-[#fffbeb] p-3 space-y-2">
                  <p className="text-[13px] font-semibold text-ink">
                    Request Meter Correction (Manager Review)
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      label="Corrected Start"
                      type="number"
                      step="0.1"
                      value={corrStart}
                      onChange={(e) => setCorrStart(e.target.value)}
                    />
                    <Input
                      label="Corrected End"
                      type="number"
                      step="0.1"
                      value={corrEnd}
                      onChange={(e) => setCorrEnd(e.target.value)}
                    />
                  </div>
                  <Input
                    label="Reason"
                    required
                    value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    placeholder="Why is this meter correction needed?"
                  />
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      loading={corrReqMut.isPending}
                      onClick={() => {
                        if (corrReason.trim().length < 3) {
                          toast.error('Please enter a reason (min 3 characters).');
                          return;
                        }
                        corrReqMut.mutate({
                          readingId: correctionTarget,
                          payload: {
                            proposedCorrectedStart: corrStart,
                            proposedCorrectedEnd: corrEnd === '' ? null : corrEnd,
                            correctionReason: corrReason,
                          },
                        });
                      }}
                    >
                      Submit Request
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setCorrectionTarget(null)}>
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {areaMeasurements.length > 0 && (
            <div className="rounded-card border border-border bg-card p-card space-y-2.5">
              <div className="flex items-center gap-2">
                <Ruler className="h-4 w-4 text-primary" />
                <h3 className="text-[15px] font-semibold text-ink">
                  Field Area Measurements ({areaMeasurements.length})
                </h3>
              </div>
              {areaMeasurements.map((am) => (
                <div
                  key={am.id}
                  className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      Actual: {am.actualAreaAcres} acres
                    </span>
                    <StatusBadge status={am.reviewStatus} />
                  </div>
                  <p className="text-[12px] text-muted">
                    Est: {am.estimatedBookingAcres} ac · Registered:{' '}
                    {am.registeredAreaOriginal || `${am.registeredAreaAcres || '—'} ac`} ·{' '}
                    {formatDateTimeIST(am.recordedAt)}
                  </p>
                  {am.requiresReview && (
                    <p className="flex items-center gap-1 text-[12px] font-medium text-warning">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      Discrepancy {am.discrepancyPercent}% flagged for manager review
                    </p>
                  )}
                  {am.discrepancyReason && (
                    <p className="text-[12px] text-ink">{am.discrepancyReason}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Execution Segments */}
      {segments.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-2.5">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">
              Execution Segments ({segments.length})
            </h3>
          </div>
          <div className="space-y-2">
            {segments.map((seg) => (
              <div
                key={seg.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-border bg-app-bg/50 p-3 text-[13px]"
              >
                <div>
                  <p className="font-semibold text-ink">
                    Segment #{seg.segmentNumber} {seg.isReplacement ? '(Replacement)' : ''} ·{' '}
                    {seg.operatorNameSnapshot}
                  </p>
                  <p className="text-[12px] text-muted">
                    Started: {formatDateTimeIST(seg.startedAt)} · Acres: {seg.completedAcres} ·
                    Engine: {seg.engineHours} hrs
                  </p>
                  {seg.interruptionReason && (
                    <p className="text-[12px] text-danger">{seg.interruptionReason}</p>
                  )}
                </div>
                <StatusBadge status={seg.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Logged Downtimes */}
      {downtimes.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-2.5">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">
              Logged Downtimes ({downtimes.length})
            </h3>
          </div>
          <div className="space-y-2.5">
            {downtimes.map((dt) => (
              <div
                key={dt.id}
                className="rounded-btn border border-border bg-app-bg/50 p-3 text-[13px]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{humanizeEnum(dt.reason)}</span>
                  <StatusBadge status={dt.approvalStatus} />
                </div>
                <p className="mt-1 text-muted">
                  {formatDateTimeIST(dt.startTime)} →{' '}
                  {dt.endTime ? formatDateTimeIST(dt.endTime) : 'Ongoing'} ({dt.durationHours} hrs)
                </p>
                <p className="mt-1 text-[12px] text-ink">
                  Treatment: <strong>{humanizeEnum(dt.proposedTreatment)}</strong> · Engine Running:{' '}
                  <strong>{dt.engineRunning ? 'Yes' : 'No'}</strong>
                </p>
                {dt.notes && <p className="mt-1 text-[12px] text-muted">{dt.notes}</p>}
                {dt.photoUrl && (
                  <div className="mt-2 max-w-[220px]">
                    <MediaPreview
                      url={dt.photoUrl}
                      fileName={`${dt.downtimeCode || 'downtime'}-photo`}
                      className="h-24 w-full object-cover"
                    />
                  </div>
                )}
                {canReview && dt.approvalStatus === 'PENDING' && (
                  <div className="mt-2.5 flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      icon={CheckCircle2}
                      onClick={() =>
                        approveDowntimeMut.mutate({
                          downtimeId: dt.id,
                          approvalStatus: 'APPROVED',
                        })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      icon={XCircle}
                      onClick={() =>
                        approveDowntimeMut.mutate({
                          downtimeId: dt.id,
                          approvalStatus: 'REJECTED',
                        })
                      }
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Reported Breakdowns */}
      {breakdowns.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-3">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-danger" />
            <h3 className="text-[15px] font-semibold text-ink">
              Reported Breakdown Details ({breakdowns.length})
            </h3>
          </div>
          {breakdowns.map((b) => {
            const latestSeg = segments.find((s) => s.status === 'INTERRUPTED');
            const preservedAcres =
              latestSeg?.completedAcres && Number(latestSeg.completedAcres) > 0
                ? latestSeg.completedAcres
                : areaMeasurements[0]?.actualAreaAcres ?? null;

            return (
              <div
                key={b.id}
                className="rounded-btn border border-danger/25 bg-[#fef2f2]/50 p-3.5 text-[13px] space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-danger/15 pb-2">
                  <div>
                    <p className="font-semibold text-ink">
                      {b.breakdownCode} · {b.equipment?.equipmentCode}
                      {b.equipment?.name ? ` — ${b.equipment.name}` : ''}
                    </p>
                    <p className="text-[12px] text-muted">
                      Reported: {formatDateTimeIST(b.reportedAt)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <StatusBadge status={b.severity} />
                    <StatusBadge status={b.equipment?.condition || 'BREAKDOWN'} />
                    {b.repairTask && <StatusBadge status={b.repairTask.status} />}
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 text-[12px]">
                  <div>
                    <dt className="text-muted">Category</dt>
                    <dd className="font-medium text-ink">
                      {humanizeEnum(b.breakdownCategory || 'OTHER')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Meter at Break</dt>
                    <dd className="font-medium text-ink">
                      {b.meterReadingAtBreak != null ? `${b.meterReadingAtBreak} hrs` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Preserved Acres</dt>
                    <dd className="font-medium text-ink">
                      {preservedAcres != null ? `${preservedAcres} acres` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Location</dt>
                    <dd className="font-medium text-ink">{b.locationText || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-muted">Mechanic</dt>
                    <dd className="font-medium text-ink">
                      {b.assignedMechanicName || 'Pending assignment'}
                    </dd>
                  </div>
                  {b.repairTask && (
                    <div>
                      <dt className="text-muted">Repair Task</dt>
                      <dd className="font-medium text-ink">
                        {b.repairTask.repairCode} ({humanizeEnum(b.repairTask.status)})
                      </dd>
                    </div>
                  )}
                </dl>
                <div className="rounded-btn border border-border bg-white p-2.5 text-[12px] space-y-1">
                  <p className="text-ink whitespace-pre-line">{b.description}</p>
                  {job.remainingWorkNotes && (
                    <p className="border-t border-border pt-1 text-muted">
                      <strong>Remaining Work:</strong> {job.remainingWorkNotes}
                    </p>
                  )}
                  {b.repairTask?.resolutionNotes && (
                    <p className="border-t border-border pt-1 text-success">
                      <strong>Resolution:</strong> {b.repairTask.resolutionNotes}
                    </p>
                  )}
                </div>
                {(b.photoUrls || []).length > 0 && (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {b.photoUrls.map((url, idx) => (
                      <MediaPreview
                        key={idx}
                        url={url}
                        fileName={`${b.breakdownCode}-photo-${idx + 1}.jpg`}
                        className="h-28 w-full object-cover"
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Fuel Submissions */}
      {fuelLogs.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-2.5">
          <div className="flex items-center gap-2">
            <Fuel className="h-4 w-4 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">
              Fuel Submissions ({fuelLogs.length})
            </h3>
          </div>
          <div className="space-y-2">
            {fuelLogs.map((fl) => (
              <div
                key={fl.id}
                className="rounded-btn border border-border bg-app-bg p-3 text-[13px] space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">
                      {fl.fuelLogCode} · {fl.equipment?.equipmentCode}
                    </p>
                    <p className="text-[12px] text-muted">
                      {fl.litres} L @ ₹{fl.unitPrice} ={' '}
                      <strong>{formatINRPrecise(fl.totalCost)}</strong> ·{' '}
                      {formatDateTimeIST(fl.filledAt)}
                    </p>
                    {fl.fuelStation && (
                      <p className="text-[12px] text-muted">Station: {fl.fuelStation}</p>
                    )}
                    {fl.receiptReference && (
                      <p className="text-[12px] text-muted">Ref: {fl.receiptReference}</p>
                    )}
                  </div>
                  <StatusBadge status={fl.approvalStatus} />
                </div>
                {fl.receiptUrl && (
                  <div className="max-w-xs">
                    <MediaPreview
                      url={fl.receiptUrl}
                      fileName={`${fl.fuelLogCode}-receipt`}
                      className="h-28 w-full object-cover"
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* All Job Evidence Photos Gallery */}
      {photos.length > 0 && (
        <div className="rounded-card border border-border bg-card p-card space-y-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">
              Uploaded Evidence Photos ({photos.length})
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((p) => {
              const isCloud = p.fileUrl?.startsWith('http');
              return (
                <div
                  key={p.id}
                  className="rounded-btn border border-border bg-app-bg p-2.5 text-[12px] space-y-2"
                >
                  <MediaPreview
                    url={p.fileUrl}
                    fileName={p.fileName}
                    mimeType={p.mimeType}
                    className="h-36 w-full object-cover"
                  />
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex rounded bg-secondary/60 px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                        {p.caption || PHOTO_LABELS[p.category] || p.category}
                      </span>
                      <StatusBadge
                        status={isCloud ? 'LIVE' : 'SIMULATED'}
                        label={isCloud ? 'Cloud' : 'Old'}
                      />
                    </div>
                    <p className="mt-1 font-medium text-ink truncate">
                      {p.fileName}
                      {p.isLockedAfterVerification ? ' 🔒' : ''}
                    </p>
                    <p className="text-muted">{formatDateTimeIST(p.uploadedAt)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
