import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { api, unwrap } from '../../services/api.js';
import {
  PageHeader,
  DateRangePicker,
  ChartCard,
  DataTable,
  StatusBadge,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatINR, todayIstIso } from '../../utils/format.js';

export default function EquipmentPerformancePage() {
  const [dateFilter, setDateFilter] = useState({
    period: 'season',
    startDate: todayIstIso(),
    endDate: todayIstIso(),
  });

  const params = { period: dateFilter.period };
  if (dateFilter.period === 'custom') {
    params.startDate = dateFilter.startDate;
    params.endDate = dateFilter.endDate;
  }

  const query = useQuery({
    queryKey: ['equipment-performance', params],
    queryFn: () => unwrap(api.get('/dashboard/equipment-performance', { params })),
    enabled: dateFilter.period !== 'custom' || Boolean(dateFilter.startDate && dateFilter.endDate),
  });

  const data = query.data;
  const machines = data?.machines || [];

  return (
    <div>
      <PageHeader
        title="Equipment Performance & Profitability"
        subtitle="Machine-wise allocated revenue (never double-counted), operating costs, operating contribution, downtime, and utilization %"
        actions={
          <DateRangePicker
            period={dateFilter.period}
            startDate={dateFilter.startDate}
            endDate={dateFilter.endDate}
            onChange={setDateFilter}
          />
        }
      />

      {data?.note && (
        <div className="mb-4 rounded-btn border border-info/25 bg-[#eff6ff] px-4 py-2.5 text-[13px] text-ink">
          <strong>Policy Note:</strong> {data.note} Allocation:{' '}
          {data.allocationPolicy?.primarySharePercent}% primary / {data.allocationPolicy?.attachmentSharePercent}% attachment.
        </div>
      )}

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <div className="space-y-5">
          {machines.some((m) => m.allocatedRevenue > 0 || m.totalOperatingCost > 0) && (
            <ChartCard title="Revenue vs Operating Cost vs Contribution">
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={machines.filter((m) => m.allocatedRevenue > 0 || m.totalOperatingCost > 0).slice(0, 12)}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                    <XAxis dataKey="equipmentCode" tick={{ fill: '#64748B', fontSize: 11 }} />
                    <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                    <Tooltip formatter={(v) => formatINR(v)} />
                    <Legend />
                    <Bar dataKey="allocatedRevenue" name="Allocated Revenue" fill="#287A50" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="totalOperatingCost" name="Operating Cost" fill="#D97706" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="operatingContribution" name="Contribution" fill="#2563EB" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </ChartCard>
          )}

          <DataTable
            loading={query.isLoading}
            rowKey="equipmentCode"
            data={machines}
            emptyTitle="No equipment records found"
            columns={[
              { key: 'equipmentCode', label: 'Code' },
              { key: 'name', label: 'Machine' },
              { key: 'category', label: 'Category', render: (r) => <StatusBadge status="INFO" label={r.category} tone="info" /> },
              { key: 'completedJobs', label: 'Jobs', align: 'right' },
              { key: 'productiveHours', label: 'Prod. Hrs', align: 'right' },
              { key: 'idleHours', label: 'Idle Hrs', align: 'right' },
              { key: 'breakdownDowntime', label: 'Break. Hrs', align: 'right' },
              { key: 'utilizationPercent', label: 'Util %', align: 'right', render: (r) => `${r.utilizationPercent}%` },
              { key: 'allocatedRevenue', label: 'Revenue', align: 'right', render: (r) => formatINR(r.allocatedRevenue) },
              { key: 'fuelExpenses', label: 'Fuel', align: 'right', render: (r) => formatINR(r.fuelExpenses) },
              { key: 'totalOperatingCost', label: 'Total Cost', align: 'right', render: (r) => formatINR(r.totalOperatingCost) },
              { key: 'operatingContribution', label: 'Contribution', align: 'right', render: (r) => formatINR(r.operatingContribution) },
            ]}
          />
        </div>
      )}
    </div>
  );
}
