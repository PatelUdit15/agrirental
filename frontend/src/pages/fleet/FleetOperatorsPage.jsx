import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Users, CalendarOff, CheckCircle2, RefreshCw } from 'lucide-react';
import { api } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Textarea,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function FleetOperatorsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [leaveModal, setLeaveModal] = useState(null);
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [reason, setReason] = useState('');
  const [approveNow, setApproveNow] = useState(true);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['fleet-operators'],
    queryFn: async () => (await api.get('/fleet/operators')).data?.data?.items || [],
  });

  const leaveMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/fleet/operators/leaves', payload)).data?.data,
    onSuccess: () => {
      toast.success('Operator leave recorded.');
      queryClient.invalidateQueries({ queryKey: ['fleet-operators'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
      setLeaveModal(null);
      setReason('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const approveMutation = useMutation({
    mutationFn: async (leaveId) => (await api.patch(`/fleet/operators/leaves/${leaveId}/approve`)).data,
    onSuccess: () => {
      toast.success('Leave approved and operator slot blocked.');
      queryClient.invalidateQueries({ queryKey: ['fleet-operators'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const operators = data || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Operators, Skills, Shifts & Leave"
        subtitle="Qualified operator roster synchronized with scheduling conflict prevention"
        actions={
          <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {operators.map((op) => (
          <div key={op.id} className="rounded-card border border-border bg-card p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-btn bg-primary/10 text-primary">
                  <Users className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-ink">{op.fullName}</h3>
                  <p className="text-[12px] text-muted">{op.code} · {op.phone}</p>
                </div>
              </div>
              <StatusBadge status={op.isActive ? 'ACTIVE' : 'INACTIVE'} />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(op.skills || []).map((sk) => (
                <span key={sk} className="rounded bg-secondary px-2 py-0.5 text-[11px] font-medium text-ink">
                  {sk}
                </span>
              ))}
            </div>

            <div className="rounded-btn bg-app-bg p-3 text-[12px] space-y-1">
              <p>Home Village: <strong>{op.homeVillageName || 'Base Depot'}</strong></p>
              <p>Active Assignments: <strong>{op.activeAssignments}</strong></p>
              {op.shifts?.length > 0 && (
                <p>Shift: <strong>{op.shifts[0].startTime} – {op.shifts[0].endTime} IST</strong></p>
              )}
            </div>

            {op.leaves?.length > 0 && (
              <div className="space-y-1.5">
                {op.leaves.slice(0, 2).map((lv) => (
                  <div key={lv.id} className="flex items-center justify-between gap-2 rounded border border-border px-2.5 py-1.5 text-[11px]">
                    <div>
                      <p className="font-medium text-ink">{lv.reason}</p>
                      <p className="text-muted">
                        {formatDateTimeIST(lv.startTime)} – {formatDateTimeIST(lv.endTime)}
                      </p>
                    </div>
                    {lv.status === 'PENDING' ? (
                      <Button size="sm" variant="secondary" icon={CheckCircle2} onClick={() => approveMutation.mutate(lv.id)}>
                        Approve
                      </Button>
                    ) : (
                      <StatusBadge status={lv.status} />
                    )}
                  </div>
                ))}
              </div>
            )}

            <Button
              size="sm"
              variant="outline"
              className="w-full"
              icon={CalendarOff}
              onClick={() => {
                setLeaveModal(op);
                setStartTime('');
                setEndTime('');
                setReason('');
                setApproveNow(true);
              }}
            >
              Mark Leave / Unavailable
            </Button>
          </div>
        ))}
      </div>

      <Modal
        open={Boolean(leaveModal)}
        onClose={() => setLeaveModal(null)}
        title={`Record Leave — ${leaveModal?.fullName || ''}`}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            leaveMutation.mutate({
              operatorId: leaveModal.id,
              startTime: new Date(startTime).toISOString(),
              endTime: new Date(endTime).toISOString(),
              reason,
              approveImmediately: approveNow,
            });
          }}
          className="space-y-4"
        >
          <Input label="Start Date/Time" type="datetime-local" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          <Input label="End Date/Time" type="datetime-local" required value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          <Textarea label="Reason" required rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
          <label className="flex items-center gap-2 text-[13px] text-ink">
            <input type="checkbox" checked={approveNow} onChange={(e) => setApproveNow(e.target.checked)} />
            Approve immediately &amp; block operator slot
          </label>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setLeaveModal(null)}>Cancel</Button>
            <Button type="submit" loading={leaveMutation.isPending}>Save Leave</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
