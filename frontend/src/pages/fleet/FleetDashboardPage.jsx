import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Tractor,
  CheckCircle2,
  CalendarClock,
  Activity,
  AlertTriangle,
  Wrench,
  Users,
  Clock,
  RefreshCw,
  Cpu,
  CloudRain,
  BarChart3,
} from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import { api } from '../../services/api.js';
import {
  PageHeader,
  StatCard,
  StatusBadge,
  Button,
  ChartCard,
  LoadingSkeleton,
  ErrorState,
  EmptyState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function FleetDashboardPage() {
  const navigate = useNavigate();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['fleet-dashboard'],
    queryFn: async () => (await api.get('/fleet/dashboard')).data?.data,
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const kpis = data?.kpis || {};
  const openBreakdowns = data?.openBreakdowns || [];
  const recentJobs = data?.recentJobs || [];
  const villageDemand = data?.villageDemand || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fleet Manager Dashboard"
        subtitle="Real-time machine availability, operator capacity, FCFS queue, and breakdown alerts"
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
              Refresh
            </Button>
            <Button icon={Cpu} onClick={() => navigate('/fleet/scheduler')}>
              Open Scheduler &amp; Queue
            </Button>
          </div>
        }
      />

      {/* Alert Banner for Active Breakdowns / Overdue Maintenance */}
      {(kpis.activeBreakdownsCount > 0 || kpis.overdueMaintenanceCount > 0) && (
        <div className="flex flex-col gap-3 rounded-card border border-danger/30 bg-[#fef2f2] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-danger" />
            <div>
              <p className="text-[14px] font-semibold text-danger">
                Fleet Attention Required: {kpis.activeBreakdownsCount} active breakdown(s) ·{' '}
                {kpis.overdueMaintenanceCount} overdue engine-hour service(s)
              </p>
              <p className="text-[13px] text-ink/80">
                Blocked and overdue machines are automatically excluded from new allocations until cleared.
              </p>
            </div>
          </div>
          <Button size="sm" variant="danger" onClick={() => navigate('/fleet/disruptions')}>
            Manage Disruptions
          </Button>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <StatCard title="Total Machines" value={kpis.totalMachines ?? 0} icon={Tractor} />
        <StatCard title="Available" value={kpis.availableMachines ?? 0} icon={CheckCircle2} />
        <StatCard title="Reserved" value={kpis.reservedMachines ?? 0} icon={CalendarClock} />
        <StatCard title="Operating / Transit" value={kpis.operatingMachines ?? 0} icon={Activity} />
        <StatCard title="Broken" value={kpis.brokenMachines ?? 0} icon={AlertTriangle} />
        <StatCard title="Under Maintenance" value={kpis.maintenanceMachines ?? 0} icon={Wrench} />
        <StatCard
          title="Available Operators"
          value={`${kpis.availableOperators ?? 0} / ${kpis.totalOperators ?? 0}`}
          icon={Users}
        />
        <StatCard
          title="Pending / Waitlisted"
          value={`${kpis.pendingBookings ?? 0} / ${kpis.waitlistedBookings ?? 0}`}
          icon={Clock}
          subtitle={kpis.rescheduleRequired > 0 ? `${kpis.rescheduleRequired} need reschedule` : undefined}
        />
      </div>

      {/* Quick Actions */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: 'Scheduler & FCFS', icon: Cpu, to: '/fleet/scheduler' },
          { label: 'Machines & FSM', icon: Tractor, to: '/fleet/machines' },
          { label: 'Operators & Leaves', icon: Users, to: '/fleet/operators' },
          { label: 'Calendar & Travel', icon: CalendarClock, to: '/fleet/calendar' },
          { label: 'Rain & Breakdowns', icon: CloudRain, to: '/fleet/disruptions' },
        ].map((q) => {
          const Icon = q.icon;
          return (
            <button
              key={q.to}
              type="button"
              onClick={() => navigate(q.to)}
              className="flex flex-col items-center gap-2 rounded-card border border-border bg-card p-4 text-center transition-colors hover:border-primary hover:bg-secondary/40"
            >
              <Icon className="h-5 w-5 text-primary" />
              <span className="text-[13px] font-medium text-ink">{q.label}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ChartCard title="Village-Wise Equipment Demand" subtitle="Active & completed bookings by village">
          {villageDemand.length === 0 ? (
            <EmptyState title="No village demand data yet" description="Bookings will populate this chart automatically." icon={BarChart3} />
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={villageDemand}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                  <XAxis dataKey="village" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="bookings" fill="#287A50" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </ChartCard>

        <div className="rounded-card border border-border bg-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-ink">Active Breakdown Alerts</h2>
            <Button variant="ghost" size="sm" onClick={() => navigate('/fleet/disruptions')}>
              View All
            </Button>
          </div>
          {openBreakdowns.length === 0 ? (
            <EmptyState title="No active breakdowns" description="All operational equipment is clear." icon={CheckCircle2} />
          ) : (
            <div className="space-y-2.5">
              {openBreakdowns.map((br) => (
                <div key={br.id} className="rounded-btn border border-danger/30 bg-[#fef2f2]/60 p-3 text-[13px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
                      {br.equipment?.equipmentCode} — {br.equipment?.name}
                    </span>
                    <StatusBadge status={br.severity} />
                  </div>
                  <p className="mt-1 text-[12px] text-ink/80">{br.description}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    {br.breakdownCode} · Affected bookings: {br.affectedBookingCount}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Recent Jobs */}
      <div className="rounded-card border border-border bg-card p-5 space-y-3">
        <h2 className="text-[15px] font-semibold text-ink">Recent Operator Field Jobs</h2>
        {recentJobs.length === 0 ? (
          <EmptyState title="No operator jobs yet" description="Allocating a booking automatically creates an ASSIGNED job." icon={Tractor} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-border bg-app-bg text-[12px] text-muted">
                <tr>
                  <th className="px-4 py-2.5">Job #</th>
                  <th className="px-4 py-2.5">Service</th>
                  <th className="px-4 py-2.5">Operator</th>
                  <th className="px-4 py-2.5">Village</th>
                  <th className="px-4 py-2.5">Scheduled</th>
                  <th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recentJobs.map((j) => (
                  <tr key={j.id}>
                    <td className="px-4 py-2.5 font-medium text-ink">{j.jobNumber}</td>
                    <td className="px-4 py-2.5">{j.rentalServiceName}</td>
                    <td className="px-4 py-2.5">{j.operatorNameSnapshot}</td>
                    <td className="px-4 py-2.5">{j.villageNameSnapshot}</td>
                    <td className="px-4 py-2.5">{formatDateTimeIST(j.scheduledStartAt)}</td>
                    <td className="px-4 py-2.5"><StatusBadge status={j.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
