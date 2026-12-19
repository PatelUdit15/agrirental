import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Clock, CheckCircle2, Hourglass } from 'lucide-react';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Select,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { extractErrorMessage, formatDateIST } from '../../utils/format.js';

export default function OperatorWorkHoursPage() {
  const [approvalStatus, setApprovalStatus] = useState('');
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'work-hours', approvalStatus],
    queryFn: () => operatorApi.getWorkHours({ approvalStatus: approvalStatus || undefined }),
  });

  if (isLoading) return <LoadingSkeleton rows={4} variant="cards" />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const items = data?.items || [];
  const t = data?.totals || {};

  return (
    <div className="space-y-4">
      <PageHeader
        title="Working Hours Statement"
        subtitle="Engine hours, billable hours, and payable operator hours tracked independently"
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Engine Hours" value={`${Number(t.engineHours || 0).toFixed(2)} hrs`} icon={Clock} />
        <StatCard title="Billable Hours" value={`${Number(t.billableHours || 0).toFixed(2)} hrs`} icon={Clock} tone="info" />
        <StatCard title="Approved Payable" value={`${Number(t.approvedPayableHours || 0).toFixed(2)} hrs`} icon={CheckCircle2} tone="success" />
        <StatCard title="Pending Approvals" value={t.pendingCount ?? 0} icon={Hourglass} tone="warning" />
      </div>

      <div className="flex justify-end">
        <div className="w-full sm:w-56">
          <Select
            id="operator-work-hours-status"
            name="approvalStatus"
            value={approvalStatus}
            onChange={(e) => setApprovalStatus(e.target.value)}
            options={[
              { value: '', label: 'All Approval States' },
              { value: 'PENDING', label: 'Pending Approval' },
              { value: 'APPROVED', label: 'Approved for Payroll' },
            ]}
            className="min-h-[44px]"
          />
        </div>
      </div>

      {items.length === 0 ? (
        <EmptyState title="No working hour records yet" description="Execute and record measurements on assigned jobs." />
      ) : (
        <div className="space-y-2.5">
          {items.map((row) => (
            <Link
              key={row.id}
              to={`/operator/jobs/${row.jobId}/execute?step=finish`}
              className="block rounded-card border border-border bg-card p-card hover:border-primary/40"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[14px] font-semibold text-ink">
                    {row.job?.jobNumber} · {row.job?.rentalServiceName}
                  </p>
                  <p className="text-[12px] text-muted">
                    {row.job?.farmerNameSnapshot} · {formatDateIST(row.workDate || row.updatedAt)}
                  </p>
                </div>
                <StatusBadge status={row.approvalStatus} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-5">
                <span>Engine: <strong>{row.engineHours} hrs</strong></span>
                <span>Downtime: <strong>{row.approvedNonBillableDowntimeHrs} hrs</strong></span>
                <span>Billable: <strong>{row.approvedBillableHours} hrs</strong></span>
                <span>Proposed Pay: <strong>{row.proposedPayableHours} hrs</strong></span>
                <span>Approved Pay: <strong className="text-primary">{row.approvedPayableHours} hrs</strong></span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
