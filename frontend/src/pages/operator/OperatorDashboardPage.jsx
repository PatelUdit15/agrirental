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
  Wrench,
  ShieldAlert,
  Hourglass,
  PauseCircle,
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

function getQuickActionsForJob(job) {
  const actions = [{ label: 'View Job', to: `/operator/jobs/${job.id}`, variant: 'outline' }];
  if (job.status === 'ASSIGNED') {
    actions.push({ label: 'Inspect', to: `/operator/jobs/${job.id}/inspection`, variant: 'secondary' });
    actions.push({ label: 'Start Journey', to: `/operator/jobs/${job.id}/execute`, variant: 'primary' });
  } else if (job.status === 'DISPATCHED') {
    actions.push({ label: 'Mark Arrival', to: `/operator/jobs/${job.id}/execute`, variant: 'primary' });
  } else if (job.status === 'ARRIVED') {
    actions.push({ label: 'Inspect', to: `/operator/jobs/${job.id}/inspection`, variant: 'secondary' });
    actions.push({ label: 'Start Work', to: `/operator/jobs/${job.id}/execute`, variant: 'primary' });
  } else if (job.status === 'IN_PROGRESS') {
    actions.push({ label: 'Pause', to: `/operator/jobs/${job.id}/execute?step=pause`, variant: 'secondary' });
    actions.push({ label: 'Fuel', to: `/operator/jobs/${job.id}/execute?step=pause&reason=FUEL_REFILL`, variant: 'outline' });
    actions.push({ label: 'Finish / Meters', to: `/operator/jobs/${job.id}/execute?step=finish`, variant: 'primary' });
    actions.push({ label: 'Breakdown', to: `/operator/jobs/${job.id}/execute?step=pause&reason=EQUIPMENT_BREAKDOWN`, variant: 'danger' });
  } else if (job.status === 'PAUSED') {
    actions.push({ label: 'Resume Work', to: `/operator/jobs/${job.id}/execute?step=resume`, variant: 'primary' });
  } else if (job.status === 'PENDING_VERIFICATION') {
    actions.push({ label: 'Verify', to: `/operator/jobs/${job.id}/verification`, variant: 'primary' });
  } else if (job.status === 'INTERRUPTED') {
    actions.push({ label: 'Repair / Resume', to: `/operator/jobs/${job.id}/execute?step=resume`, variant: 'danger' });
  }
  return actions;
}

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
  const interruptedJobs = data?.interruptedJobs || [];
  const pendingVerificationJobs = data?.pendingVerificationJobs || [];
  const disputedJobs = data?.disputedJobs || [];
  const assignedEquipment = data?.assignedEquipment || [];
  const activeBreakdowns = data?.activeBreakdowns || [];
  const notifications = data?.notifications || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Operator Dashboard"
        subtitle="Live PostgreSQL-backed field job schedule, equipment, hours & alerts"
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/operator/work-hours">
              <Button variant="outline" className="min-h-[44px]" icon={Clock}>
                Working Hours
              </Button>
            </Link>
            <Link to="/operator/jobs">
              <Button variant="primary" className="min-h-[44px]" icon={Tractor}>
                All My Jobs
              </Button>
            </Link>
          </div>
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
                {activeJob.farmerNameSnapshot} ({activeJob.farmerPhoneSnapshot || 'No phone'}) · {activeJob.villageNameSnapshot} — {activeJob.fieldNameSnapshot} ({activeJob.cropType})
              </p>
            </div>
            <StatusBadge status={activeJob.status} />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {getQuickActionsForJob(activeJob).map((act) => (
              <Link key={act.label} to={act.to} className="flex-1 min-w-[120px]">
                <Button variant={act.variant} className="w-full min-h-[44px]">
                  {act.label}
                </Button>
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard title="Today's Jobs" value={s.todayCount ?? 0} icon={CalendarClock} tone="info" />
        <StatCard title="Upcoming" value={s.upcomingCount ?? 0} icon={Tractor} />
        <StatCard title="Completed" value={s.completedCount ?? 0} icon={CheckCircle2} tone="success" />
        <StatCard title="Approved Payable Hrs" value={`${Number(s.approvedWorkingHours || 0).toFixed(2)}`} icon={Clock} tone="success" />
        <StatCard title="Pending Hr Approvals" value={s.pendingWorkingHourApprovals ?? 0} icon={Hourglass} tone="warning" />
        <StatCard title="Interrupted Jobs" value={s.interruptedCount ?? 0} icon={PauseCircle} tone="danger" />
        <StatCard title="Disputed Jobs" value={s.disputedCount ?? 0} icon={ShieldAlert} tone="danger" />
        <StatCard title="Active Breakdowns" value={s.activeBreakdownCount ?? 0} icon={Wrench} tone="warning" />
      </div>

      {/* Attention Panels: Delayed / Disputed / Pending Verification */}
      {(delayedJobs.length > 0 || disputedJobs.length > 0 || pendingVerificationJobs.length > 0 || interruptedJobs.length > 0) && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {(delayedJobs.length > 0 || interruptedJobs.length > 0) && (
            <div className="rounded-card border border-danger/30 bg-[#fef2f2] p-card space-y-2.5">
              <div className="flex items-center gap-2 text-danger">
                <AlertTriangle className="h-5 w-5" />
                <h3 className="text-[15px] font-semibold">
                  Delayed / Interrupted ({delayedJobs.length + interruptedJobs.length})
                </h3>
              </div>
              {[...interruptedJobs, ...delayedJobs].map((j) => (
                <Link
                  key={j.id}
                  to={`/operator/jobs/${j.id}`}
                  className="flex min-h-[44px] items-center justify-between rounded-btn border border-danger/20 bg-white px-3 py-2 text-[13px]"
                >
                  <div>
                    <p className="font-semibold text-ink">{j.jobNumber} · {j.farmerNameSnapshot}</p>
                    <p className="text-[12px] text-muted">{j.interruptionReason || `Scheduled: ${formatDateTimeIST(j.scheduledStartAt)}`}</p>
                  </div>
                  <StatusBadge status={j.status} />
                </Link>
              ))}
            </div>
          )}

          {(disputedJobs.length > 0 || pendingVerificationJobs.length > 0) && (
            <div className="rounded-card border border-warning/30 bg-[#fffbeb] p-card space-y-2.5">
              <div className="flex items-center gap-2 text-warning">
                <ClipboardCheck className="h-5 w-5" />
                <h3 className="text-[15px] font-semibold">
                  Verification / Disputes ({pendingVerificationJobs.length + disputedJobs.length})
                </h3>
              </div>
              {[...disputedJobs, ...pendingVerificationJobs].map((j) => (
                <Link
                  key={j.id}
                  to={`/operator/jobs/${j.id}/verification`}
                  className="flex min-h-[44px] items-center justify-between rounded-btn border border-warning/20 bg-white px-3 py-2 text-[13px]"
                >
                  <div>
                    <p className="font-semibold text-ink">{j.jobNumber} · {j.farmerNameSnapshot}</p>
                    <p className="text-[12px] text-muted">{j.rentalServiceName} · {j.villageNameSnapshot}</p>
                  </div>
                  <StatusBadge status={j.verification?.status || j.status} />
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Today's Jobs with state-driven quick actions */}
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
            {todayJobs.map((job) => {
              const eqList = (job.resources || [])
                .filter((r) => r.equipmentCodeSnapshot)
                .map((r) => r.equipmentCodeSnapshot)
                .join(', ');
              return (
                <div key={job.id} className="rounded-btn border border-border bg-app-bg/40 p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[14px] font-semibold text-ink">
                        {job.jobNumber} · {job.rentalServiceName}
                      </p>
                      <p className="text-[13px] text-ink">
                        {job.farmerNameSnapshot} {job.farmerPhoneSnapshot ? `(${job.farmerPhoneSnapshot})` : ''}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 text-[12px] text-muted">
                        <MapPin className="h-3.5 w-3.5" />
                        {job.villageNameSnapshot} — {job.fieldNameSnapshot} ({job.cropType})
                      </p>
                      <p className="mt-0.5 text-[12px] text-muted">
                        Equipment: {eqList || '—'} · Est: {job.estimatedAcres} ac
                        {job.estimatedDurationMins ? ` (${job.estimatedDurationMins} min)` : ''}
                      </p>
                      <p className="text-[12px] text-muted">
                        Window: {formatDateTimeIST(job.scheduledStartAt)} → {formatDateTimeIST(job.scheduledEndAt)}
                      </p>
                    </div>
                    <StatusBadge status={job.status} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {getQuickActionsForJob(job).map((act) => (
                      <Link key={act.label} to={act.to}>
                        <Button size="sm" variant={act.variant} className="min-h-[40px]">
                          {act.label}
                        </Button>
                      </Link>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Assigned Equipment & Active Breakdowns & Notifications */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section className="rounded-card border border-border bg-card p-card">
          <h3 className="mb-3 text-[15px] font-semibold text-ink">Assigned Equipment</h3>
          {assignedEquipment.length === 0 ? (
            <p className="text-[13px] text-muted">No active equipment assigned.</p>
          ) : (
            <div className="space-y-2">
              {assignedEquipment.map((eq) => (
                <div key={eq.equipmentId} className="rounded-btn border border-border bg-app-bg/50 p-2.5 text-[13px]">
                  <p className="font-semibold text-ink">{eq.code} — {eq.name}</p>
                  <p className="text-[11px] text-muted">{eq.role} · Job {eq.jobNumber}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-card border border-border bg-card p-card">
          <h3 className="mb-3 text-[15px] font-semibold text-ink">Upcoming Jobs</h3>
          {upcomingJobs.length === 0 ? (
            <p className="text-[13px] text-muted">No upcoming jobs queued.</p>
          ) : (
            <div className="space-y-2">
              {upcomingJobs.map((job) => (
                <Link
                  key={job.id}
                  to={`/operator/jobs/${job.id}`}
                  className="flex min-h-[44px] items-center justify-between rounded-btn border border-border p-2.5 text-[13px] hover:bg-app-bg"
                >
                  <div>
                    <p className="font-semibold text-ink">{job.jobNumber} · {job.rentalServiceName}</p>
                    <p className="text-[11px] text-muted">{formatDateTimeIST(job.scheduledStartAt)}</p>
                  </div>
                  <ArrowRight className="h-4 w-4 text-muted" />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-card border border-border bg-card p-card">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-primary" />
              <h3 className="text-[15px] font-semibold text-ink">Alerts & Breakdowns</h3>
            </div>
            <Link to="/operator/notifications" className="text-[12px] text-primary hover:underline">All</Link>
          </div>
          {activeBreakdowns.length > 0 && (
            <div className="mb-2 space-y-1.5">
              {activeBreakdowns.map((b) => (
                <div key={b.id} className="rounded-btn border border-danger/30 bg-[#fef2f2] p-2.5 text-[12px]">
                  <p className="font-semibold text-danger">{b.breakdownCode} · {b.equipment?.equipmentCode}</p>
                  <p className="text-ink">{b.description}</p>
                </div>
              ))}
            </div>
          )}
          {notifications.slice(0, 4).map((n) => (
            <div key={n.id} className="mb-2 rounded-btn border border-border bg-app-bg/50 p-2.5 text-[12px]">
              <p className="font-semibold text-ink">{n.subject || n.eventType}</p>
              <p className="text-muted line-clamp-2">{n.message}</p>
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
