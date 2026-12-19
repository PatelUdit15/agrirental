import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { History, IndianRupee } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { formatDateIST, formatINRPrecise, extractErrorMessage } from '../../utils/format.js';

export default function OperatorHistoryPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'history'],
    queryFn: operatorApi.getHistory,
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const jobs = data?.jobs || [];
  const payrollItems = data?.payrollItems || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operator Job History"
        subtitle="Completed and interrupted jobs, verified hours, and Daksh payroll status"
      />

      <section className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Completed & Interrupted Jobs ({jobs.length})</h3>
        </div>

        {jobs.length === 0 ? (
          <EmptyState title="No completed or interrupted jobs yet" description="Finished field work will appear here." />
        ) : (
          <div className="space-y-3">
            {jobs.map((job) => {
              const hours = job.approvedWorkHours?.[0];
              const area = job.areaMeasurements?.[0];
              const eqNames = (job.resources || [])
                .filter((r) => r.equipmentCodeSnapshot || r.equipmentNameSnapshot)
                .map((r) => r.equipmentCodeSnapshot || r.equipmentNameSnapshot)
                .join(', ');

              return (
                <Link
                  key={job.id}
                  to={`/operator/jobs/${job.id}`}
                  className="block rounded-btn border border-border bg-app-bg/40 p-3.5 hover:border-primary/40"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-[14px] font-semibold text-ink">
                        {job.jobNumber} · {job.rentalServiceName}
                      </p>
                      <p className="text-[13px] text-muted">
                        {job.farmerNameSnapshot} · {formatDateIST(job.completedAt || job.interruptedAt || job.scheduledStartAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={job.status} />
                      {job.verification && <StatusBadge status={job.verification.status} />}
                    </div>
                  </div>
                  <div className="mt-2.5 grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
                    <span>Equipment: <strong>{eqNames || '—'}</strong></span>
                    <span>Actual Area: <strong>{area?.actualAreaAcres ?? job.estimatedAcres} ac</strong></span>
                    <span>Engine Hrs: <strong>{hours?.engineHours ?? '0.000'}</strong></span>
                    <span>Payable Hrs: <strong>{hours?.approvedPayableHours ?? '0.000'}</strong></span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </section>

      {/* Payroll from Daksh's service */}
      <section className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <IndianRupee className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Payroll Records (Daksh Payroll Service)</h3>
        </div>
        {payrollItems.length === 0 ? (
          <p className="text-[13px] text-muted">No payroll statements generated yet for your operator account.</p>
        ) : (
          <div className="space-y-2">
            {payrollItems.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-btn border border-border bg-app-bg p-3 text-[13px]">
                <div>
                  <p className="font-semibold text-ink">
                    {item.payroll?.payrollNumber} · {item.payroll?.periodLabel}
                  </p>
                  <p className="text-[12px] text-muted">
                    Payable Hours: {item.approvedPayableHours} hrs · Net Amount: {formatINRPrecise(item.netAmount)}
                  </p>
                </div>
                <StatusBadge status={item.paymentStatus} />
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
