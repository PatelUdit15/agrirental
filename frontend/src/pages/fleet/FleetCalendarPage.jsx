import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, Route, Plus, RefreshCw } from 'lucide-react';
import { api } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatusBadge,
  Button,
  Input,
  Select,
  Modal,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function FleetCalendarPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [view, setView] = useState('week');
  const [travelModal, setTravelModal] = useState(false);
  const [originVillageId, setOriginVillageId] = useState('');
  const [destinationVillageId, setDestinationVillageId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('25');
  const [distanceKm, setDistanceKm] = useState('12');

  const { data: calData, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['fleet-calendar', view],
    queryFn: async () => (await api.get(`/fleet/calendar?view=${view}`)).data?.data,
  });

  const { data: travelData } = useQuery({
    queryKey: ['fleet-travel-times'],
    queryFn: async () => (await api.get('/fleet/travel-times')).data?.data?.items || [],
  });

  const { data: villagesData } = useQuery({
    queryKey: ['fleet-villages'],
    queryFn: async () => (await api.get('/fleet/villages')).data?.data?.items || [],
  });

  const saveTravelMutation = useMutation({
    mutationFn: async (payload) => (await api.post('/fleet/travel-times', payload)).data,
    onSuccess: () => {
      toast.success('Village travel time saved.');
      queryClient.invalidateQueries({ queryKey: ['fleet-travel-times'] });
      setTravelModal(false);
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const allocations = calData?.allocations || [];
  const travelTimes = travelData || [];
  const villages = villagesData || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Scheduling Calendar & Travel Matrix"
        subtitle="Daily, weekly, and monthly active reservations (including travel buffers, leaves & breakdown blocks)"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
              Refresh
            </Button>
            <Button icon={Plus} onClick={() => setTravelModal(true)}>
              Set Travel Time
            </Button>
          </div>
        }
      />

      <div className="flex gap-2">
        {['day', 'week', 'month'].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`rounded-btn px-4 py-2 text-[13px] font-medium capitalize ${
              view === v ? 'bg-primary text-white' : 'border border-border bg-card text-ink'
            }`}
          >
            {v} View
          </button>
        ))}
      </div>

      <div className="rounded-card border border-border bg-card p-5 space-y-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <CalendarClock className="h-4 w-4 text-primary" />
          Active Resource Reservations ({allocations.length})
        </h2>
        {allocations.length === 0 ? (
          <EmptyState title="No reservations in selected window" description="Allocate bookings to populate the schedule." icon={CalendarClock} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-border bg-app-bg text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2.5">Resource</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Booking / Village</th>
                  <th className="px-4 py-2.5">Start (IST)</th>
                  <th className="px-4 py-2.5">End (IST)</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {allocations.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-2.5 font-medium text-ink">{a.resourceLabel || a.resourceKind}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={a.allocationType} /></td>
                    <td className="px-4 py-2.5">
                      {a.bookingCode ? `${a.bookingCode} (${a.farmerName || ''}, ${a.villageName || ''})` : a.notes || '—'}
                    </td>
                    <td className="px-4 py-2.5">{formatDateTimeIST(a.startTime)}</td>
                    <td className="px-4 py-2.5">{formatDateTimeIST(a.endTime)}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={a.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="rounded-card border border-border bg-card p-5 space-y-3">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
          <Route className="h-4 w-4 text-primary" />
          Village-to-Village Travel Times ({travelTimes.length})
        </h2>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-[12px]">
          {travelTimes.map((tt) => (
            <div key={tt.id} className="flex items-center justify-between rounded-btn border border-border bg-app-bg p-3">
              <span className="font-medium text-ink">
                {tt.originVillageName} ↔ {tt.destinationVillageName}
              </span>
              <span className="font-semibold text-primary">
                {tt.durationMinutes} min{tt.distanceKm ? ` (${tt.distanceKm} km)` : ''}
              </span>
            </div>
          ))}
        </div>
      </div>

      <Modal open={travelModal} onClose={() => setTravelModal(false)} title="Configure Village Travel Time" size="sm">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveTravelMutation.mutate({
              originVillageId,
              destinationVillageId,
              durationMinutes: Number(durationMinutes),
              distanceKm: distanceKm ? Number(distanceKm) : null,
              bidirectional: true,
            });
          }}
          className="space-y-4"
        >
          <Select label="Origin Village" required value={originVillageId} onChange={(e) => setOriginVillageId(e.target.value)} placeholder="Select origin" options={villages.map((v) => ({ value: v.id, label: v.name }))} />
          <Select label="Destination Village" required value={destinationVillageId} onChange={(e) => setDestinationVillageId(e.target.value)} placeholder="Select destination" options={villages.map((v) => ({ value: v.id, label: v.name }))} />
          <div className="grid grid-cols-2 gap-3">
            <Input label="Duration (min)" type="number" min="0" required value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} />
            <Input label="Distance (km)" type="number" step="0.1" value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setTravelModal(false)}>Cancel</Button>
            <Button type="submit" loading={saveTravelMutation.isPending}>Save Travel Time</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
