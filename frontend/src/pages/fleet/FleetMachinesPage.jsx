import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Tractor, History, ArrowRightLeft, AlertTriangle, RefreshCw } from 'lucide-react';
import { api } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatusBadge,
  Button,
  Select,
  Textarea,
  Modal,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function FleetMachinesPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [filterKind, setFilterKind] = useState('');
  const [transitionTarget, setTransitionTarget] = useState(null);
  const [toStatus, setToStatus] = useState('');
  const [reason, setReason] = useState('');

  const [historyTarget, setHistoryTarget] = useState(null);
  const [historyData, setHistoryData] = useState(null);

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['fleet-machines'],
    queryFn: async () => (await api.get('/fleet/machines')).data?.data?.items || [],
  });

  const transitionMutation = useMutation({
    mutationFn: async ({ id, toStatus: st, reason: rsn }) =>
      (await api.patch(`/fleet/machines/${id}/status`, { toStatus: st, reason: rsn })).data?.data,
    onSuccess: () => {
      toast.success('Machine status transitioned cleanly.');
      queryClient.invalidateQueries({ queryKey: ['fleet-machines'] });
      queryClient.invalidateQueries({ queryKey: ['fleet-dashboard'] });
      setTransitionTarget(null);
      setReason('');
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const openHistory = async (machine) => {
    setHistoryTarget(machine);
    setHistoryData(null);
    try {
      const res = await api.get(`/fleet/machines/${machine.id}/history`);
      setHistoryData(res.data?.data);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const machines = data || [];
  const filtered = filterKind ? machines.filter((m) => m.typeCode === filterKind) : machines;
  const types = [...new Set(machines.map((m) => m.typeCode))];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Machines & Status FSM"
        subtitle="Manage tractors, seed drills, combine harvesters, straw reapers, and attachments with backend-enforced status transitions"
        actions={
          <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
            Refresh
          </Button>
        }
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setFilterKind('')}
          className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium ${
            filterKind === '' ? 'bg-primary text-white' : 'border border-border bg-card text-ink'
          }`}
        >
          All ({machines.length})
        </button>
        {types.map((tc) => (
          <button
            key={tc}
            type="button"
            onClick={() => setFilterKind(tc)}
            className={`rounded-full px-3.5 py-1.5 text-[12px] font-medium ${
              filterKind === tc ? 'bg-primary text-white' : 'border border-border bg-card text-ink'
            }`}
          >
            {tc} ({machines.filter((m) => m.typeCode === tc).length})
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filtered.map((m) => (
          <div key={m.id} className="rounded-card border border-border bg-card p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-btn bg-primary/10 text-primary">
                  <Tractor className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-ink">{m.name}</h3>
                  <p className="text-[12px] text-muted">{m.equipmentCode} · {m.typeName}</p>
                </div>
              </div>
              <StatusBadge status={m.fleetStatus} />
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-btn bg-app-bg p-3 text-[12px]">
              <div>
                <p className="text-muted">Engine Hours</p>
                <p className="font-semibold text-ink">{m.currentEngineHours ?? 0} hrs</p>
              </div>
              <div>
                <p className="text-muted">Condition</p>
                <p className="font-semibold text-ink">{m.condition}</p>
              </div>
              <div className="col-span-2">
                <p className="text-muted">Location</p>
                <p className="font-medium text-ink">{m.currentVillageName || 'Base Depot (Indore)'}</p>
              </div>
            </div>

            {m.overdueMaintenance && (
              <div className="flex items-center gap-2 rounded-btn border border-warning/40 bg-[#fffbeb] px-3 py-2 text-[12px] text-warning">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>Service overdue — blocked from new allocations</span>
              </div>
            )}

            <div className="flex gap-2 pt-1">
              <Button
                size="sm"
                className="flex-1"
                icon={ArrowRightLeft}
                onClick={() => {
                  setTransitionTarget(m);
                  setToStatus(m.allowedTransitions?.[0] || '');
                  setReason('');
                }}
              >
                Change Status
              </Button>
              <Button size="sm" variant="outline" icon={History} onClick={() => openHistory(m)}>
                History
              </Button>
            </div>
          </div>
        ))}
      </div>

      {/* FSM Transition Modal */}
      <Modal
        open={Boolean(transitionTarget)}
        onClose={() => setTransitionTarget(null)}
        title={`Transition Status — ${transitionTarget?.equipmentCode || ''}`}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            transitionMutation.mutate({ id: transitionTarget.id, toStatus, reason });
          }}
          className="space-y-4"
        >
          <p className="text-[13px] text-muted">
            Current FSM Status: <strong className="text-ink">{transitionTarget?.fleetStatus}</strong>
          </p>
          <Select
            label="Target Status (FSM-Validated)"
            required
            value={toStatus}
            onChange={(e) => setToStatus(e.target.value)}
            options={(transitionTarget?.allowedTransitions || []).map((st) => ({ value: st, label: st }))}
          />
          <Textarea
            label="Reason (Required for Audit Trail)"
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTransitionTarget(null)}>Cancel</Button>
            <Button type="submit" loading={transitionMutation.isPending}>Apply Transition</Button>
          </div>
        </form>
      </Modal>

      {/* History Modal */}
      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={`History — ${historyTarget?.equipmentCode || ''}`}
        size="md"
      >
        {!historyData ? (
          <LoadingSkeleton rows={4} />
        ) : (
          <div className="space-y-4 text-[13px]">
            <div>
              <h4 className="mb-2 font-semibold text-ink">Status Transitions</h4>
              {historyData.statusHistory?.length === 0 ? (
                <p className="text-muted">No status transitions logged yet.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {historyData.statusHistory.map((h) => (
                    <div key={h.id} className="rounded-btn border border-border p-2.5">
                      <p className="font-medium text-ink">
                        {h.fromStatus} → {h.toStatus}
                      </p>
                      <p className="text-[12px] text-muted">{h.reason}</p>
                      <p className="text-[11px] text-muted">
                        {h.actorName} · {formatDateTimeIST(h.createdAt)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <h4 className="mb-2 font-semibold text-ink">Recent Reservations</h4>
              {historyData.allocations?.length === 0 ? (
                <p className="text-muted">No reservations recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-52 overflow-y-auto">
                  {historyData.allocations.map((a) => (
                    <div key={a.id} className="rounded-btn border border-border p-2.5 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-medium text-ink">{a.allocationType} {a.bookingCode ? `(${a.bookingCode})` : ''}</p>
                        <p className="text-[11px] text-muted">
                          {formatDateTimeIST(a.startTime)} → {formatDateTimeIST(a.endTime)}
                        </p>
                      </div>
                      <StatusBadge status={a.status} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
