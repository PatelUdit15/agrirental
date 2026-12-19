import React, { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Clock, CheckCircle2, XCircle } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { OperatorJobNav } from '../../modules/operator/components/OperatorJobNav.jsx';
import { extractErrorMessage, formatDateTimeIST, humanizeEnum } from '../../utils/format.js';

const REASONS = [
  { value: 'STUCK_IN_SOIL', label: 'Machine Stuck in Soil' },
  { value: 'EQUIPMENT_BREAKDOWN', label: 'Equipment Breakdown' },
  { value: 'RAIN', label: 'Rain / Wet Field' },
  { value: 'FARMER_DELAY', label: 'Farmer Delay' },
  { value: 'FUEL_REFILL', label: 'Fuel Refill' },
  { value: 'OPERATOR_BREAK', label: 'Operator Break' },
  { value: 'FIELD_ACCESS_ISSUE', label: 'Field Access Issue' },
  { value: 'OTHER', label: 'Other' },
];

export default function OperatorJobDowntimePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [reason, setReason] = useState('STUCK_IN_SOIL');
  const [proposedTreatment, setProposedTreatment] = useState('NON_BILLABLE');
  const [engineRunning, setEngineRunning] = useState(true);
  const [notes, setNotes] = useState('');

  const { data: job, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'job', id],
    queryFn: () => operatorApi.getJob(id),
  });

  const createMut = useMutation({
    mutationFn: (payload) => operatorApi.recordDowntime(id, payload),
    onSuccess: () => {
      toast.success('Downtime logged and awaiting manager approval');
      setNotes('');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const approveMut = useMutation({
    mutationFn: ({ downtimeId, approvalStatus }) =>
      operatorApi.approveDowntime(id, downtimeId, { approvalStatus }),
    onSuccess: () => {
      toast.success('Downtime decision saved and hours recalculated');
      queryClient.invalidateQueries({ queryKey: ['operator'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const canReview = user?.role === 'FLEET_MANAGER' || user?.role === 'SUPER_ADMIN';

  const handleSubmit = (e) => {
    e.preventDefault();
    createMut.mutate({
      startTime: new Date(startTime).toISOString(),
      endTime: endTime ? new Date(endTime).toISOString() : null,
      reason,
      proposedTreatment,
      engineRunning,
      notes: notes || undefined,
    });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={`Downtime Management: ${job.jobNumber}`}
        subtitle="Overlapping downtime windows are automatically prevented"
        badge={<StatusBadge status={job.status} />}
      />

      <OperatorJobNav jobId={job.id} />

      <form onSubmit={handleSubmit} className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Record Downtime Interval</h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Input
            label="Downtime Start"
            type="datetime-local"
            required
            value={startTime}
            onChange={(e) => setStartTime(e.target.value)}
            className="min-h-[44px]"
          />
          <Input
            label="Downtime End"
            type="datetime-local"
            value={endTime}
            onChange={(e) => setEndTime(e.target.value)}
            className="min-h-[44px]"
          />
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} options={REASONS} className="min-h-[44px]" />
          <Select
            label="Proposed Billable Treatment"
            value={proposedTreatment}
            onChange={(e) => setProposedTreatment(e.target.value)}
            options={[
              { value: 'NON_BILLABLE', label: 'Non-Billable (Deduct if engine ran)' },
              { value: 'BILLABLE', label: 'Billable to Farmer' },
              { value: 'PARTIAL', label: 'Partial / Manager Review' },
            ]}
            className="min-h-[44px]"
          />
        </div>

        <label className="flex items-center gap-2.5 rounded-btn border border-border bg-app-bg p-3 text-[13px] text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={engineRunning}
            onChange={(e) => setEngineRunning(e.target.checked)}
            className="h-5 w-5 accent-primary"
          />
          <span>
            Engine was running during this downtime (only deducts from engine meter hours when checked, preventing double-deduction)
          </span>
        </label>

        <Textarea
          label="Supporting Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="e.g., Tractor stuck in wet black soil for 1 hour..."
        />

        <Button type="submit" variant="primary" className="w-full min-h-[44px]" loading={createMut.isPending}>
          Record Downtime
        </Button>
      </form>

      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <h3 className="text-[15px] font-semibold text-ink">Logged Downtimes ({(job.downtimes || []).length})</h3>
        {(job.downtimes || []).length === 0 ? (
          <p className="text-[13px] text-muted">No downtime intervals recorded on this job.</p>
        ) : (
          <div className="space-y-2.5">
            {job.downtimes.map((dt) => (
              <div key={dt.id} className="rounded-btn border border-border bg-app-bg/50 p-3.5 text-[13px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{humanizeEnum(dt.reason)}</span>
                  <StatusBadge status={dt.approvalStatus} />
                </div>
                <p className="mt-1 text-muted">
                  {formatDateTimeIST(dt.startTime)} → {dt.endTime ? formatDateTimeIST(dt.endTime) : 'Ongoing'} ({dt.durationHours} hrs)
                </p>
                <p className="mt-1 text-[12px] text-ink">
                  Treatment: <strong>{humanizeEnum(dt.proposedTreatment)}</strong> · Engine Running: <strong>{dt.engineRunning ? 'Yes' : 'No'}</strong>
                </p>
                {dt.notes && <p className="mt-1 text-[12px] text-muted">{dt.notes}</p>}
                {canReview && dt.approvalStatus === 'PENDING' && (
                  <div className="mt-2.5 flex gap-2">
                    <Button
                      size="sm"
                      variant="primary"
                      icon={CheckCircle2}
                      onClick={() => approveMut.mutate({ downtimeId: dt.id, approvalStatus: 'APPROVED' })}
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      icon={XCircle}
                      onClick={() => approveMut.mutate({ downtimeId: dt.id, approvalStatus: 'REJECTED' })}
                    >
                      Reject
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
