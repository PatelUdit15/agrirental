import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { UserCheck, Clock, CheckCircle2, IndianRupee } from 'lucide-react';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { extractErrorMessage, formatDateTimeIST, formatINRPrecise } from '../../utils/format.js';

export default function OperatorProfilePage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'profile'],
    queryFn: operatorApi.getProfile,
  });

  if (isLoading) return <LoadingSkeleton rows={4} variant="cards" />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const op = data?.operator || {};
  const stats = data?.stats || {};
  const payrollItems = data?.payrollItems || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operator Profile"
        subtitle="Account details, cumulative approved hours, and Daksh payroll summary"
      />

      <div className="rounded-card border border-border bg-card p-card flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary text-primary">
            <UserCheck className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-[18px] font-semibold text-ink">{op.name}</h2>
            <p className="text-[13px] text-muted">
              {op.employeeCode} · {op.role?.name || 'Machine Operator'}
            </p>
            <p className="text-[12px] text-muted">
              {op.email} {op.phone ? `· ${op.phone}` : ''}
            </p>
          </div>
        </div>
        <div className="text-right">
          <StatusBadge status={op.isActive ? 'ACTIVE' : 'INACTIVE'} />
          <p className="mt-1 text-[11px] text-muted">Last login: {formatDateTimeIST(op.lastLoginAt)}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Completed Jobs" value={stats.completedJobs ?? 0} icon={CheckCircle2} tone="success" />
        <StatCard label="Approved Payable Hours" value={`${stats.totalApprovedPayableHours ?? '0.000'} hrs`} icon={Clock} tone="info" />
        <StatCard label="Recorded Engine Hours" value={`${stats.totalEngineHours ?? '0.000'} hrs`} icon={Clock} />
      </div>

      <div className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <IndianRupee className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Recent Wage Payouts (Daksh Payroll)</h3>
        </div>
        {payrollItems.length === 0 ? (
          <p className="text-[13px] text-muted">No payroll entries recorded yet.</p>
        ) : (
          <div className="space-y-2">
            {payrollItems.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-border bg-app-bg p-3 text-[13px]">
                <div>
                  <p className="font-semibold text-ink">{item.payroll?.periodLabel}</p>
                  <p className="text-[12px] text-muted">
                    {item.approvedPayableHours} hrs @ {formatINRPrecise(item.hourlyWage)}/hr
                  </p>
                </div>
                <div className="text-right">
                  <p className="font-semibold text-ink">{formatINRPrecise(item.netAmount)}</p>
                  <StatusBadge status={item.paymentStatus} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
