import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Clock, Cpu, BarChart3, Users, RefreshCw } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { api } from '../../services/api.js';
import {
  PageHeader,
  StatCard,
  ChartCard,
  StatusBadge,
  Button,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function FleetAnalyticsPage() {
  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['fleet-analytics'],
    queryFn: async () => (await api.get('/fleet/analytics')).data?.data,
  });

  if (isLoading) return <LoadingSkeleton rows={6} />;
  if (isError) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const machineUtil = data?.machineUtilization || [];
  const opWorkload = data?.operatorWorkload || [];
  const villageDemand = data?.villageDemand || [];
  const jobHistory = data?.jobHistory || [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Fleet Analytics & Efficiency"
        subtitle="Real PostgreSQL metrics for utilization, idle hours, operator workload, waiting time, and allocation efficiency"
        actions={
          <Button variant="outline" icon={RefreshCw} loading={isFetching} onClick={() => refetch()}>
            Refresh
          </Button>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard title="Allocation Efficiency" value={`${data?.allocationEfficiencyPct ?? 0}%`} icon={Cpu} />
        <StatCard title="Avg Waiting Time" value={`${data?.avgWaitingHours ?? 0} hrs`} icon={Clock} />
        <StatCard title="Allocated Decisions" value={data?.decisionCounts?.ALLOCATED ?? 0} icon={BarChart3} />
        <StatCard title="Waitlisted Decisions" value={data?.decisionCounts?.WAITLISTED ?? 0} icon={Users} />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <ChartCard title="Machine Booked vs Idle Hours" subtitle="160 hr active window baseline per machine">
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={machineUtil.slice(0, 12)}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                <XAxis dataKey="equipmentCode" tick={{ fontSize: 10 }} angle={-25} textAnchor="end" height={55} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="bookedHours" name="Booked (h)" fill="#287A50" />
                <Bar dataKey="downtimeHours" name="Downtime (h)" fill="#DC2626" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard title="Operator Workload (Scheduled Hours)" subtitle="Active booking allocations per operator">
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={opWorkload.slice(0, 10)}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                <XAxis dataKey="code" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="scheduledHours" name="Scheduled (h)" fill="#173F35" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
      </div>

      <ChartCard title="Village-Wise Equipment Demand" subtitle="Bookings excluding cancelled requests">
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
      </ChartCard>

      <div className="rounded-card border border-border bg-card p-5 space-y-3">
        <h2 className="text-[15px] font-semibold text-ink">Machine-Wise Job History</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead className="border-b border-border bg-app-bg text-[12px] text-muted">
              <tr>
                <th className="px-4 py-2.5">Job #</th>
                <th className="px-4 py-2.5">Service</th>
                <th className="px-4 py-2.5">Machines</th>
                <th className="px-4 py-2.5">Operator</th>
                <th className="px-4 py-2.5">Village</th>
                <th className="px-4 py-2.5">Scheduled</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {jobHistory.map((j) => (
                <tr key={j.id}>
                  <td className="px-4 py-2.5 font-medium text-ink">{j.jobNumber}</td>
                  <td className="px-4 py-2.5">{j.serviceName}</td>
                  <td className="px-4 py-2.5">{(j.machines || []).join(', ') || '—'}</td>
                  <td className="px-4 py-2.5">{j.operatorName}</td>
                  <td className="px-4 py-2.5">{j.villageName}</td>
                  <td className="px-4 py-2.5">{formatDateTimeIST(j.scheduledStartAt)}</td>
                  <td className="px-4 py-2.5"><StatusBadge status={j.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
