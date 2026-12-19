import React, { useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Play, Pause, MapPin, Navigation, CheckCircle2, RotateCcw } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  Textarea,
  LoadingSkeleton,
  ErrorState,
  ConfirmDialog,
} from '../../components/shared/index.js';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';

export default function OperatorJobExecutePage() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [notes, setNotes] = useState('');
  const [arrivalNotes, setArrivalNotes] = useState('');
  const [coords, setCoords] = useState(null);
  const [locationConsent, setLocationConsent] = useState(false);
  const [pendingAction, setPendingAction] = useState(null);

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const transitionMut = useMutation({
    mutationFn: (payload) => operatorApi.transitionJob(id, payload),
    onSuccess: (_res, vars) => {
      toast.success(`Job status updated to ${vars.toStatus}`);
      setNotes('');
      setPendingAction(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const resumeMut = useMutation({
    mutationFn: (payload) => operatorApi.resumeSegment(id, payload),
    onSuccess: () => {
      toast.success('Resumed job with a new execution segment');
      setPendingAction(null);
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const captureOptionalLocation = () => {
    if (!locationConsent) {
      toast.error('Please tick the location consent checkbox first.');
      return;
    }
    if (!navigator.geolocation) {
      toast.error('Geolocation is not supported on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        toast.success('Field arrival coordinates captured for this check-in.');
      },
      () => toast.error('Location permission was denied or unavailable.')
    );
  };

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const executeConfirm = () => {
    if (!pendingAction) return;
    if (pendingAction.type === 'RESUME_SEGMENT') {
      resumeMut.mutate({ notes: notes || 'Resuming interrupted field job' });
      return;
    }
    transitionMut.mutate({
      toStatus: pendingAction.toStatus,
      notes: notes || undefined,
      arrivalNotes: pendingAction.toStatus === 'ARRIVED' ? arrivalNotes || notes : undefined,
      arrivalLatitude: pendingAction.toStatus === 'ARRIVED' && coords ? coords.lat : undefined,
      arrivalLongitude: pendingAction.toStatus === 'ARRIVED' && coords ? coords.lng : undefined,
      locationConsentGiven: Boolean(pendingAction.toStatus === 'ARRIVED' && coords && locationConsent),
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Execute: ${job.jobNumber}`}
        subtitle={`${job.rentalServiceName} · ${job.farmerNameSnapshot}`}
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      <div className="rounded-card border border-border bg-card p-card space-y-4">
        <h3 className="text-[16px] font-semibold text-ink">Dispatch, Arrival & Field Execution</h3>

        {job.status === 'DISPATCHED' && (
          <div className="space-y-3 rounded-btn border border-border bg-app-bg p-3.5">
            <Textarea
              label="Arrival Notes"
              value={arrivalNotes}
              onChange={(e) => setArrivalNotes(e.target.value)}
              placeholder="e.g., Reached field gate, soil condition checked..."
            />
            <div className="rounded-btn border border-border bg-card p-3 space-y-2">
              <label className="flex items-start gap-2.5 text-[13px] text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={locationConsent}
                  onChange={(e) => setLocationConsent(e.target.checked)}
                  className="mt-0.5 h-5 w-5 rounded border-border accent-primary"
                />
                <span>
                  Optional: I consent to capture one-time GPS arrival coordinates strictly to record field check-in location (not continuous tracking).
                </span>
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  icon={MapPin}
                  className="min-h-[44px]"
                  onClick={captureOptionalLocation}
                >
                  Capture Arrival Coordinates (Optional)
                </Button>
                {coords && (
                  <span className="text-[12px] text-success font-medium">
                    Captured: {coords.lat.toFixed(5)}, {coords.lng.toFixed(5)}
                  </span>
                )}
              </div>
            </div>
          </div>
        )}

        <Textarea
          label="Transition / Work Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional note recorded in immutable job log..."
        />

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {job.status === 'ASSIGNED' && (
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={Navigation}
              onClick={() => setPendingAction({ toStatus: 'DISPATCHED', title: 'Start Dispatch?', msg: 'Confirm you are departing with assigned machinery.' })}
            >
              Start Dispatch
            </Button>
          )}
          {job.status === 'DISPATCHED' && (
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={MapPin}
              onClick={() => setPendingAction({ toStatus: 'ARRIVED', title: 'Confirm Field Arrival?', msg: 'Confirm you have reached the farmer field.' })}
            >
              Confirm Arrival at Field
            </Button>
          )}
          {job.status === 'ARRIVED' && (
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={Play}
              onClick={() => setPendingAction({ toStatus: 'IN_PROGRESS', title: 'Start Field Work?', msg: 'Ensure start meter reading is recorded on Meters & Area tab.' })}
            >
              Start Field Work
            </Button>
          )}
          {job.status === 'IN_PROGRESS' && (
            <>
              <Button
                variant="secondary"
                className="min-h-[48px]"
                icon={Pause}
                onClick={() => setPendingAction({ toStatus: 'PAUSED', title: 'Pause Work?', msg: 'Pause active execution. Remember to log downtime reason if applicable.' })}
              >
                Pause Work
              </Button>
              <Button
                variant="primary"
                className="min-h-[48px]"
                icon={CheckCircle2}
                onClick={() => setPendingAction({ toStatus: 'PENDING_VERIFICATION', title: 'Finish Work & Request Verification?', msg: 'Move job to farmer verification stage.' })}
              >
                Submit for Farmer Verification
              </Button>
            </>
          )}
          {job.status === 'PAUSED' && (
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={Play}
              onClick={() => setPendingAction({ toStatus: 'IN_PROGRESS', title: 'Resume Work?', msg: 'Resume active field execution.' })}
            >
              Resume Work
            </Button>
          )}
          {job.status === 'INTERRUPTED' && (
            <Button
              variant="primary"
              className="min-h-[48px]"
              icon={RotateCcw}
              onClick={() => setPendingAction({ type: 'RESUME_SEGMENT', title: 'Resume Interrupted Job?', msg: 'Starts a new execution segment while preserving previously completed acres and hours.' })}
            >
              Start Replacement / Resumed Segment
            </Button>
          )}
          {job.status === 'PENDING_VERIFICATION' && (
            <Link to={`/operator/jobs/${job.id}/verification`} className="sm:col-span-2">
              <Button variant="primary" className="w-full min-h-[48px]" icon={CheckCircle2}>
                Open Farmer Verification Screen (हिंदी)
              </Button>
            </Link>
          )}
        </div>
      </div>

      {/* Execution Segments (for interrupted/resumed jobs) */}
      {(job.segments || []).length > 0 && (
        <div className="rounded-card border border-border bg-card p-card">
          <h3 className="mb-3 text-[15px] font-semibold text-ink">Execution Segments</h3>
          <div className="space-y-2">
            {job.segments.map((seg) => (
              <div key={seg.id} className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-border bg-app-bg/50 p-3 text-[13px]">
                <div>
                  <p className="font-semibold text-ink">Segment #{seg.segmentNumber} · {seg.operatorNameSnapshot}</p>
                  <p className="text-[12px] text-muted">Started: {formatDateTimeIST(seg.startedAt)}</p>
                </div>
                <StatusBadge status={seg.status} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Immutable Job Timeline */}
      <div className="rounded-card border border-border bg-card p-card">
        <h3 className="mb-3 text-[15px] font-semibold text-ink">Lifecycle Audit Timeline</h3>
        <div className="space-y-2.5">
          {(job.logs || []).map((log) => (
            <div key={log.id} className="flex items-start justify-between gap-2 border-b border-border pb-2 last:border-0 text-[13px]">
              <div>
                <p className="font-medium text-ink">
                  {log.fromStatus ? `${log.fromStatus} → ${log.toStatus}` : log.toStatus}
                </p>
                {log.notes && <p className="text-[12px] text-muted">{log.notes}</p>}
                <p className="text-[11px] text-muted">By {log.actorName || 'System'} ({log.actorRole || '—'})</p>
              </div>
              <span className="text-[11px] text-muted whitespace-nowrap">{formatDateTimeIST(log.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        onClose={() => setPendingAction(null)}
        onConfirm={executeConfirm}
        title={pendingAction?.title}
        description={pendingAction?.msg}
        confirmLabel="Confirm"
        loading={transitionMut.isPending || resumeMut.isPending}
      />
    </div>
  );
}
