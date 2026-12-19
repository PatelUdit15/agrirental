import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cpu, Play, CheckCircle2, ShieldAlert, RefreshCw, Sparkles } from 'lucide-react';
import { api } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Textarea,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST, formatINR } from '../../utils/format.js';

export default function FleetSchedulerPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [suggestion, setSuggestion] = useState(null);
  const [fcfsResult, setFcfsResult] = useState(null);
  const [overrideTarget, setOverrideTarget] = useState(null);
  const [priorityScore, setPriorityScore] = useState('50');
  const [overrideReason, setOverrideReason] = useState('');

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['fleet-queue'],
    queryFn: async () => (await api.get('/fleet/queue')).data?.data?.items || [],
  });

  const runFcfsMutation = useMutation({
    mutationFn: async (dryRun) => (await api.post('/fleet/queue/run-fcfs', { dryRun })).data?.data,
    onSuccess: (res) => {
      setFcfsResult(res);
      toast.success(`FCFS processed ${res.totalProcessed}: ${res.allocatedCount} allocated, ${res.waitlistedCount} waitlisted.`);
      queryClient.invalidateQueries({ queryKey: ['fleet-queue'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const suggestMutation = useMutation({
    mutationFn: async (bookingId) => (await api.post(`/fleet/bookings/${bookingId}/suggest`)).data?.data,
    onSuccess: (res) => setSuggestion(res),
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const allocateMutation = useMutation({
    mutationFn: async ({ bookingId, fallbackToWaitlist }) =>
      (await api.post(`/fleet/bookings/${bookingId}/allocate`, { fallbackToWaitlist })).data?.data,
    onSuccess: (res) => {
      toast.success(res.waitlisted ? 'Booking waitlisted with alternative slots.' : `Allocated! Operator job ${res.jobNumber || ''} created.`);
      setSuggestion(null);
      queryClient.invalidateQueries({ queryKey: ['fleet-queue'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-machines'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const overrideMutation = useMutation({
    mutationFn: async ({ queueId, priorityScore: score, reason }) =>
      (await api.post(`/fleet/queue/${queueId}/override-priority`, { priorityScore: Number(score), reason })).data,
    onSuccess: () => {
      toast.success('Priority override audited and saved.');
      setOverrideTarget(null);
      setOverrideReason('');
      queryClient.invalidateQueries({ queryKey: ['fleet-queue'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const completeSyncMutation = useMutation({
    mutationFn: async (bookingId) => (await api.post(`/fleet/bookings/${bookingId}/complete-sync`)).data?.data,
    onSuccess: (res) => {
      toast.success(
        res.strawReaperFollowUp
          ? `Completed & Straw Reaper follow-up ${res.strawReaperFollowUp.linkedBooking?.code} created!`
          : 'Booking completed & resources released.'
      );
      queryClient.invalidateQueries({ queryKey: ['fleet-queue'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const queue = data || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Intelligent Scheduler & Fair FCFS Queue"
        subtitle="Constraint-based multi-resource allocation preserving First-Come, First-Served ordering and agreed group rates"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
              Refresh
            </Button>
            <Button variant="secondary" icon={Sparkles} loading={runFcfsMutation.isPending} onClick={() => runFcfsMutation.mutate(true)}>
              Dry-Run FCFS
            </Button>
            <Button icon={Play} loading={runFcfsMutation.isPending} onClick={() => runFcfsMutation.mutate(false)}>
              Run FCFS Allocation
            </Button>
          </div>
        }
      />

      {fcfsResult && (
        <div className="rounded-card border border-primary/30 bg-secondary/40 p-4 text-[13px]">
          <p className="font-semibold text-ink">
            FCFS Result: {fcfsResult.allocatedCount} allocated · {fcfsResult.waitlistedCount} waitlisted (of {fcfsResult.totalProcessed})
          </p>
        </div>
      )}

      {queue.length === 0 ? (
        <EmptyState title="Booking queue is empty" description="Bookings from farmers or Booking Manager appear here in FCFS order." icon={Cpu} />
      ) : (
        <div className="space-y-3">
          {queue.map((q) => (
            <div key={q.id} className="rounded-card border border-border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[12px] font-bold text-ink">
                      #{q.queuePosition}
                    </span>
                    <h3 className="text-[15px] font-semibold text-ink">
                      {q.bookingCode} — {q.serviceName}
                    </h3>
                    <StatusBadge status={q.bookingStatus} />
                    {q.priorityScore > 0 && (
                      <span className="rounded bg-[#fffbeb] px-2 py-0.5 text-[11px] font-semibold text-warning">
                        Override +{q.priorityScore}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[13px] text-muted">
                    {q.farmerName} · {q.fieldName} ({q.villageName}) · {formatDateTimeIST(q.requestedStart)}
                    {q.appliedRate != null && ` · Rate: ${formatINR(q.appliedRate)} (${q.rateSource})`}
                  </p>
                  {q.waitlistReason && (
                    <p className="mt-1 text-[12px] text-warning">{q.waitlistReason}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {['PENDING', 'WAITLISTED', 'RESCHEDULE_REQUIRED'].includes(q.bookingStatus) && (
                    <>
                      <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => suggestMutation.mutate(q.bookingId)}>
                        Suggest
                      </Button>
                      <Button size="sm" icon={Cpu} onClick={() => allocateMutation.mutate({ bookingId: q.bookingId, fallbackToWaitlist: true })}>
                        Allocate
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        icon={ShieldAlert}
                        onClick={() => {
                          setOverrideTarget(q);
                          setPriorityScore(String(q.priorityScore || 10));
                          setOverrideReason('');
                        }}
                      >
                        Override
                      </Button>
                    </>
                  )}
                  {q.bookingStatus === 'CONFIRMED' && (
                    <Button size="sm" variant="outline" icon={CheckCircle2} onClick={() => completeSyncMutation.mutate(q.bookingId)}>
                      Complete &amp; Release
                    </Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Suggestion Modal */}
      <Modal
        open={Boolean(suggestion)}
        onClose={() => setSuggestion(null)}
        title={`Explainable Suggestion — ${suggestion?.booking?.code || ''}`}
        size="md"
      >
        {suggestion && (
          <div className="space-y-4 text-[13px]">
            <div className={`rounded-btn border p-3.5 ${suggestion.plan?.available ? 'border-primary/30 bg-secondary/40' : 'border-danger/30 bg-[#fef2f2]'}`}>
              <p className="font-semibold text-ink">{suggestion.plan?.explanation}</p>
              <p className="mt-1 text-[12px] text-muted">
                Travel before: {suggestion.plan?.travelBeforeMinutes}m · After: {suggestion.plan?.travelAfterMinutes}m · Setup: {suggestion.plan?.setupMinutes}m
              </p>
            </div>

            {suggestion.plan?.chosenEquipment?.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-semibold text-ink">Selected Machines / Attachments</p>
                {suggestion.plan.chosenEquipment.map((eq) => (
                  <p key={eq.equipment.id} className="rounded bg-app-bg p-2 text-[12px]">
                    <strong>{eq.equipment.equipmentCode}</strong> — {eq.selectionReason}
                  </p>
                ))}
              </div>
            )}

            {suggestion.plan?.chosenOperator && (
              <p className="rounded bg-app-bg p-2 text-[12px]">
                <strong>Operator:</strong> {suggestion.plan.chosenOperator.selectionReason}
              </p>
            )}

            {!suggestion.plan?.available && suggestion.alternativeSlots?.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-semibold text-ink">Suggested Alternative Slots</p>
                {suggestion.alternativeSlots.map((s, idx) => (
                  <div key={idx} className="rounded border border-border p-2 text-[12px]">
                    {formatDateTimeIST(s.start)} — {s.equipment.join(' + ')} ({s.operator})
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setSuggestion(null)}>Close</Button>
              <Button
                loading={allocateMutation.isPending}
                onClick={() =>
                  allocateMutation.mutate({
                    bookingId: suggestion.booking.id,
                    fallbackToWaitlist: !suggestion.plan?.available,
                  })
                }
              >
                {suggestion.plan?.available ? 'Confirm & Allocate Atomically' : 'Move to Waitlist'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Audited Priority Override Modal */}
      <Modal
        open={Boolean(overrideTarget)}
        onClose={() => setOverrideTarget(null)}
        title={`Audited Priority Override — ${overrideTarget?.bookingCode || ''}`}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            overrideMutation.mutate({ queueId: overrideTarget.id, priorityScore, reason: overrideReason });
          }}
          className="space-y-4"
        >
          <Input label="Priority Score" type="number" required value={priorityScore} onChange={(e) => setPriorityScore(e.target.value)} />
          <Textarea
            label="Audit Reason (min 10 chars)"
            required
            minLength={10}
            rows={3}
            value={overrideReason}
            onChange={(e) => setOverrideReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOverrideTarget(null)}>Cancel</Button>
            <Button type="submit" variant="danger" loading={overrideMutation.isPending}>
              Record Audited Override
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
