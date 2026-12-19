import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { History, IndianRupee, Fuel, Wrench } from 'lucide-react';
import {
  PageHeader,
  StatusBadge,
  Select,
  LoadingSkeleton,
  EmptyState,
  ErrorState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { formatDateIST, formatDateTimeIST, formatINRPrecise, extractErrorMessage } from '../../utils/format.js';

export default function OperatorHistoryPage() {
  const [period, setPeriod] = useState('season');
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'history', period],
    queryFn: () => operatorApi.getHistory({ period }),
  });

  if (isLoading) return <LoadingSkeleton rows={4} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const jobs = data?.jobs || [];
  const payrollItems = data?.payrollItems || [];
  const fuelLogs = data?.fuelLogs || [];
  const breakdowns = data?.breakdowns || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operator Work History & Reports"
        subtitle="Completed jobs, fuel submissions, breakdowns, and Daksh payroll status"
        actions={
          <div className="w-48">
            <Select
              id="operator-history-period"
              name="period"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              options={[
                { value: 'today', label: 'Today' },
                { value: 'week', label: 'This Week' },
                { value: 'season', label: 'This Season' },
              ]}
              className="min-h-[44px]"
            />
          </div>
        }
      />

      <section className="rounded-card border border-border bg-card p-card space-y-3">
        <div className="flex items-center gap-2">
          <History className="h-5 w-5 text-primary" />
          <h3 className="text-[16px] font-semibold text-ink">Jobs ({jobs.length})</h3>
        </div>

        {jobs.length === 0 ? (
          <EmptyState
            title="No jobs found for this period"
            description={
              period === 'season'
                ? 'Completed, interrupted, and cancelled jobs will appear here once recorded.'
                : 'Try switching to This Season to see older records.'
            }
          />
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-card border border-border bg-card p-card space-y-2.5">
          <div className="flex items-center gap-2">
            <Fuel className="h-4 w-4 text-primary" />
            <h3 className="text-[15px] font-semibold text-ink">Fuel Submission History ({fuelLogs.length})</h3>
          </div>
          {fuelLogs.length === 0 ? (
            <p className="text-[13px] text-muted">No fuel logs recorded.</p>
          ) : (
            fuelLogs.slice(0, 10).map((fl) => (
              <div key={fl.id} className="rounded-btn border border-border bg-app-bg p-3 text-[12px] flex justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink">{fl.fuelLogCode} · {fl.equipment?.equipmentCode}</p>
                  <p className="text-muted">{fl.litres} L · {formatINRPrecise(fl.totalCost)} · {formatDateTimeIST(fl.filledAt)}</p>
                </div>
                <StatusBadge status={fl.approvalStatus} />
              </div>
            ))
          )}
        </section>

        <section className="rounded-card border border-border bg-card p-card space-y-2.5">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-danger" />
            <h3 className="text-[15px] font-semibold text-ink">Breakdown History ({breakdowns.length})</h3>
          </div>
          {breakdowns.length === 0 ? (
            <p className="text-[13px] text-muted">No breakdown reports submitted.</p>
          ) : (
            breakdowns.slice(0, 10).map((b) => (
              <div key={b.id} className="rounded-btn border border-border bg-app-bg p-3 text-[12px] flex justify-between gap-2">
                <div>
                  <p className="font-semibold text-ink">{b.breakdownCode} · {b.equipment?.equipmentCode}</p>
                  <p className="text-muted">{b.description}</p>
                </div>
                <StatusBadge status={b.repairTask?.status || b.severity} />
              </div>
            ))
          )}
        </section>
      </div>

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
