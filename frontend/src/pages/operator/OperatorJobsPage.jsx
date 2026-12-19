import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { MapPin, Tractor, ArrowRight } from 'lucide-react';
import {
  PageHeader,
  SearchInput,
  Select,
  StatusBadge,
  Button,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';

const STATUS_FILTERS = [
  { value: '', label: 'All Statuses' },
  { value: 'ASSIGNED,DISPATCHED,ARRIVED', label: 'Ready / En Route' },
  { value: 'IN_PROGRESS,PAUSED', label: 'Active / Paused' },
  { value: 'PENDING_VERIFICATION', label: 'Pending Verification' },
  { value: 'INTERRUPTED', label: 'Interrupted' },
  { value: 'COMPLETED', label: 'Completed' },
];

export default function OperatorJobsPage() {
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data: jobs, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'jobs', statusFilter, debouncedSearch],
    queryFn: () => operatorApi.listJobs({ status: statusFilter || undefined, search: debouncedSearch || undefined }),
  });

  const hasActiveFilter = Boolean(debouncedSearch || statusFilter);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Assigned Field Jobs"
        subtitle="Only jobs assigned to your operator account are accessible"
      />

      <div className="flex flex-col gap-3 rounded-card border border-border bg-card p-4 sm:flex-row sm:items-center">
        <SearchInput
          value={search}
          onChange={setSearch}
          placeholder="Search job #, farmer, village..."
          className="sm:flex-1"
        />
        <div className="w-full sm:w-56">
          <Select
            id="operator-jobs-status-filter"
            name="status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={STATUS_FILTERS}
            className="min-h-[44px]"
          />
        </div>
      </div>

      {isLoading ? (
        <LoadingSkeleton rows={4} />
      ) : isError ? (
        <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />
      ) : !jobs || jobs.length === 0 ? (
        <EmptyState
          icon={Tractor}
          title={hasActiveFilter ? 'No assigned jobs match your filter' : 'No assigned jobs yet'}
          description={
            hasActiveFilter
              ? 'Try clearing your search or status filter.'
              : 'New field jobs assigned to you by the Fleet Manager will appear here.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {jobs.map((job) => (
            <div key={job.id} className="rounded-card border border-border bg-card p-card">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[12px] font-medium text-muted">
                    {job.jobNumber} · Booking {job.bookingRef}
                  </p>
                  <h3 className="mt-0.5 text-[16px] font-semibold text-ink">
                    {job.rentalServiceName}
                  </h3>
                </div>
                <StatusBadge status={job.status} />
              </div>

              <div className="mt-3 space-y-1 text-[13px] text-ink">
                <p className="font-medium">Farmer: {job.farmerNameSnapshot}</p>
                <p className="flex items-center gap-1 text-muted">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  {job.villageNameSnapshot} · {job.fieldNameSnapshot} ({job.cropType})
                </p>
                <p className="text-muted">
                  Est. Area: {job.estimatedAcres} acres · Scheduled: {formatDateTimeIST(job.scheduledStartAt)}
                </p>
              </div>

              <div className="mt-4 flex flex-wrap gap-2">
                <Link to={`/operator/jobs/${job.id}`} className="flex-1">
                  <Button variant="outline" className="w-full min-h-[44px]">
                    View Details
                  </Button>
                </Link>
                <Link to={`/operator/jobs/${job.id}/execute`} className="flex-1">
                  <Button variant="primary" className="w-full min-h-[44px]" icon={ArrowRight}>
                    Execute
                  </Button>
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
