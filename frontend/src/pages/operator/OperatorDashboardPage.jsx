import React from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Tractor,
  CalendarClock,
  CheckCircle2,
  AlertTriangle,
  Clock,
  ClipboardCheck,
  Bell,
  ArrowRight,
  MapPin,
} from 'lucide-react';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Button,
  LoadingSkeleton,
  ErrorState,
  EmptyState,
} from '../../components/shared/index.js';
import { operatorApi } from '../../modules/operator/operatorApi.js';
import { formatDateTimeIST, extractErrorMessage } from '../../utils/format.js';

export default function OperatorDashboardPage() {
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['operator', 'dashboard'],
    queryFn: operatorApi.getDashboard,
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Operator Dashboard" subtitle="Today's assigned field operations" />
        <LoadingSkeleton rows={4} variant="cards" />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="space-y-4">
        <PageHeader title="Operator Dashboard" subtitle="Today's assigned field operations" />
        <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />
      </div>
    );
  }

  const s = data?.summary || {};
  const activeJob = data?.activeJob;
  const todayJobs = data?.todayJobs || [];
  const upcomingJobs = data?.upcomingJobs || [];
  const delayedJobs = data?.delayedJobs || [];
  const pendingVerificationJobs = data?.pendingVerificationJobs || [];
  const notifications = data?.notifications || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operator Dashboard"
        subtitle="Mobile-first field job schedule, active work & verification queue"
        actions={
          <Link to="/operator/jobs">
            <Button variant="primary" className="min-h-[44px]" icon={Tractor}>
              All My Jobs
            </Button>
          </Link>
        }
      />

      {/* Active Job Spotlight */}
      {activeJob && (
        <div className="rounded-card border-2 border-primary bg-card p-card shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                Current Active Job
              </span>
              <h2 className="mt-0.5 text-[18px] font-semibold text-ink">
                {activeJob.jobNumber} · {activeJob.rentalServiceName}
              </h2>
              <p className="mt-1 text-[13px] text-muted">
                {activeJob.farmerNameSnapshot} · {activeJob.villageNameSnapshot} ({activeJob.fieldNameSnapshot})
              </p>
            </div>
            <StatusBadge status={activeJob.status} />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link to={`/operator/jobs/${activeJob.id}/execute`} className="flex-1 min-w-[140px]">
              <Button variant="primary" className="w-full min-h-[44px]" icon={ArrowRight}>
                Continue Work
              </Button>
            </Link>
            <Link to={`/operator/jobs/${activeJob.id}/measurements`} className="flex-1 min-w-[140px]">
              <Button variant="outline" className="w-full min-h-[44px]">
                Meters & Area
              </Button>
            </Link>
            <Link to={`/operator/jobs/${activeJob.id}/downtime`} className="flex-1 min-w-[120px]">
              <Button variant="secondary" className="w-full min-h-[44px]">
                Downtime
              </Button>
            </Link>
          </div>
        </div>
      )}

      {/* Key Metrics */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Today's Jobs" value={s.todayCount ?? 0} icon={CalendarClock} tone="info" />
        <StatCard label="Upcoming Jobs" value={s.upcomingCount ?? 0} icon={Tractor} />
        <StatCard label="Completed" value={s.completedCount ?? 0} icon={CheckCircle2} tone="success" />
        <StatCard
          label="Approved Hours"
          value={`${Number(s.approvedWorkingHours || 0).toFixed(2)} hrs`}
          icon={Clock}
          tone="success"
        />
      </div>

      {/* Delayed & Pending Verification Alerts */}
      {(delayedJobs.length > 0 || pendingVerificationJobs.length > 0) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {delayedJobs.length > 0 && (
            <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card">
              <div className="flex items-center gap-2 text-danger">
                <AlertTriangle className="h-5 w-5" />
                <h3 className="text-[15px] font-semibold">Delayed Jobs ({delayedJobs.length})</h3>
              </div>
              <div className="mt-3 space-y-2">
                {delayedJobs.map((j) => (
                  <Link
                    key={j.id}
                    to={`/operator/jobs/${j.id}`}
                    className="flex min-h-[44px] items-center justify-between rounded-btn border border-danger/20 bg-white px-3 py-2 text-[13px] hover:bg-app-bg"
                  >
                    <div>
                      <p className="font-semibold text-ink">{j.jobNumber} · {j.farmerNameSnapshot}</p>
                      <p className="text-[12px] text-muted">Scheduled: {formatDateTimeIST(j.scheduledStartAt)}</p>
                    </div>
                    <StatusBadge status={j.status} />
                  </Link>
                ))}
              </div>
            </div>
          )}

          {pendingVerificationJobs.length > 0 && (
            <div className="rounded-card border border-warning/30 bg-[#fffbeb] p-card">
              <div className="flex items-center gap-2 text-warning">
                <ClipboardCheck className="h-5 w-5" />
                <h3 className="text-[15px] font-semibold">
                  Pending Farmer Verification ({pendingVerificationJobs.length})
                </h3>
              </div>
              <div className="mt-3 space-y-2">
                {pendingVerificationJobs.map((j) => (
                  <Link
                    key={j.id}
                    to={`/operator/jobs/${j.id}/verification`}
                    className="flex min-h-[44px] items-center justify-between rounded-btn border border-warning/20 bg-white px-3 py-2 text-[13px] hover:bg-app-bg"
                  >
                    <div>
                      <p className="font-semibold text-ink">{j.jobNumber} · {j.farmerNameSnapshot}</p>
                      <p className="text-[12px] text-muted">{j.rentalServiceName} · {j.villageNameSnapshot}</p>
                    </div>
                    <Button variant="primary" size="sm" className="min-h-[38px]">
                      Verify
                    </Button>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Today's Assigned Jobs */}
      <section className="rounded-card border border-border bg-card p-card">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-[16px] font-semibold text-ink">Today&apos;s Assigned Jobs</h3>
          <Link to="/operator/jobs" className="text-[13px] font-medium text-primary hover:underline">
            View all
          </Link>
        </div>
        {todayJobs.length === 0 ? (
          <EmptyState
            title="No jobs scheduled for today"
            description="Check upcoming jobs or refresh to see newly dispatched bookings."
          />
        ) : (
          <div className="space-y-3">
            {todayJobs.map((job) => (
              <Link
                key={job.id}
                to={`/operator/jobs/${job.id}`}
                className="block rounded-btn border border-border bg-app-bg/50 p-3.5 transition-colors hover:border-primary/40 hover:bg-secondary/20"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-semibold text-ink">
                      {job.jobNumber} · {job.rentalServiceName}
                    </p>
                    <p className="mt-0.5 text-[13px] text-ink">{job.farmerNameSnapshot}</p>
                    <p className="mt-1 flex items-center gap-1 text-[12px] text-muted">
                      <MapPin className="h-3.5 w-3.5" />
                      {job.villageNameSnapshot} — {job.fieldNameSnapshot} ({job.estimatedAcres} ac)
                    </p>
                  </div>
                  <StatusBadge status={job.status} />
                </div>
                <p className="mt-2 text-[12px] text-muted">
                  Schedule: {formatDateTimeIST(job.scheduledStartAt)}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Upcoming Jobs & Notifications */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-card border border-border bg-card p-card">
          <h3 className="mb-3 text-[16px] font-semibold text-ink">Upcoming Jobs</h3>
          {upcomingJobs.length === 0 ? (
            <p className="text-[13px] text-muted">No upcoming jobs queued.</p>
          ) : (
            <div className="space-y-2.5">
              {upcomingJobs.map((job) => (
                <Link
                  key={job.id}
                  to={`/operator/jobs/${job.id}`}
                  className="flex min-h-[44px] items-center justify-between rounded-btn border border-border p-3 hover:bg-app-bg"
                >
                  <div>
                    <p className="text-[13px] font-semibold text-ink">{job.jobNumber} · {job.rentalServiceName}</p>
                    <p className="text-[12px] text-muted">
                      {job.farmerNameSnapshot} · {formatDateTimeIST(job.scheduledStartAt)}
                    </p>
                  </div>
                  <StatusBadge status={job.status} />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-card border border-border bg-card p-card">
          <div className="mb-3 flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" />
            <h3 className="text-[16px] font-semibold text-ink">Recent Notifications</h3>
          </div>
          {notifications.length === 0 ? (
            <p className="text-[13px] text-muted">No recent alerts.</p>
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => (
                <div key={n.id} className="rounded-btn border border-border bg-app-bg/50 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-ink">{n.subject || n.eventType}</p>
                    <StatusBadge status={n.status} />
                  </div>
                  <p className="mt-1 text-[12px] text-muted whitespace-pre-line">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
