import React, { useEffect, useState } from 'react';
import { CalendarClock, Cpu, RefreshCw } from 'lucide-react';
import { api } from '../../services/api';
import {
  PageHeader,
  Button,
  StatusBadge,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
  DataTable,
} from '../../components/shared';

export default function BookingSchedulerPage() {
  const [bookings, setBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [allocationNote, setAllocationNote] = useState('');

  const loadBookings = async () => {
    try {
      setLoading(true);
      setError('');
      const res = await api.get('/omnichannel/dashboard');
      const payload = res.data?.data || res.data;
      setBookings(payload?.bookings || []);
    } catch (err) {
      setError(err?.response?.data?.message || 'Failed to load bookings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBookings();
  }, []);

  const handleTransition = async (id, toStatus) => {
    try {
      setAllocationNote('');
      await api.post(`/omnichannel/bookings/${id}/transition`, {
        toStatus,
        reason: `Staff transition to ${toStatus}`,
      });
      loadBookings();
    } catch (err) {
      alert(err?.response?.data?.message || 'Invalid state transition');
    }
  };

  const handleAllocate = async (id) => {
    try {
      setAllocationNote('');
      const res = await api.post(`/omnichannel/bookings/${id}/allocate`);
      const data = res.data?.data || res.data;
      if (data?.waitlisted) {
        setAllocationNote(`Booking ${id} waitlisted: ${data.reason || 'No eligible machine/operator'}`);
      } else {
        setAllocationNote(
          `Allocated ${data?.equipment?.code || 'machine'} & ${data?.operator?.name || 'operator'} — ${
            data?.explanation || ''
          }`
        );
      }
      loadBookings();
    } catch (err) {
      alert(err?.response?.data?.message || 'Allocation failed');
    }
  };

  if (loading && bookings.length === 0) return <LoadingSkeleton rows={5} />;
  if (error) return <ErrorState message={error} onRetry={loadBookings} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Constraint-Based Booking Scheduler"
        subtitle="Backend-enforced FSM transitions & explainable weighted resource allocation"
        actions={
          <Button variant="secondary" onClick={loadBookings}>
            <RefreshCw className="w-4 h-4 mr-2" />
            Refresh
          </Button>
        }
      />

      {allocationNote && (
        <div className="p-4 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900">
          {allocationNote}
        </div>
      )}

      <div className="bg-white rounded-xl border border-gray-200 p-5">
        {bookings.length === 0 ? (
          <EmptyState
            title="No bookings found"
            description="Bookings created via omnichannel intake or bulk groups will appear here."
            icon={CalendarClock}
          />
        ) : (
          <DataTable
            columns={[
              { key: 'bookingCode', label: 'Booking #' },
              {
                key: 'farmer',
                label: 'Farmer',
                render: (row) => row.farmer?.name || row.farmerId,
              },
              {
                key: 'status',
                label: 'FSM Status',
                render: (row) => <StatusBadge status={row.status} />,
              },
              {
                key: 'actions',
                label: 'FSM & Allocation',
                render: (row) => (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" onClick={() => handleAllocate(row.id)}>
                      <Cpu className="w-3.5 h-3.5 mr-1" />
                      Auto-Allocate
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleTransition(row.id, 'CONFIRMED')}
                    >
                      Confirm
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => handleTransition(row.id, 'CANCELLED')}
                    >
                      Cancel
                    </Button>
                  </div>
                ),
              },
            ]}
            data={bookings}
          />
        )}
      </div>
    </div>
  );
}
