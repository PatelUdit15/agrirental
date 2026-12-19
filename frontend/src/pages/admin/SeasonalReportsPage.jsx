import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend } from 'recharts';
import { api, unwrap } from '../../services/api.js';
import { PageHeader, ChartCard, DataTable, LoadingSkeleton, ErrorState } from '../../components/shared/index.js';
import { extractErrorMessage, formatINR } from '../../utils/format.js';

export default function SeasonalReportsPage() {
  const query = useQuery({
    queryKey: ['seasonal-comparison'],
    queryFn: () => unwrap(api.get('/dashboard/seasonal-comparison')),
  });

  const seasons = query.data?.seasons || [];

  return (
    <div>
      <PageHeader
        title="Seasonal Comparison — Soybean vs Wheat"
        subtitle="Compare Kharif (Soybean: Jun–Oct) and Rabi (Wheat: Nov–Apr) revenue, collections, operating costs, surplus, and receivables"
      />

      {query.isLoading && <LoadingSkeleton rows={4} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {!query.isLoading && !query.isError && (
        <div className="space-y-5">
          <ChartCard title="Soybean (Kharif) vs Wheat (Rabi) Financial Comparison">
            <div className="h-[320px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={seasons}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                  <XAxis dataKey="label" tick={{ fill: '#172B22', fontSize: 13 }} />
                  <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                  <Tooltip formatter={(v) => formatINR(v)} />
                  <Legend />
                  <Bar dataKey="revenue" name="Earned Revenue" fill="#287A50" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="collections" name="Collections" fill="#16A34A" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="operatingExpenses" name="Operating Cost" fill="#D97706" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="operatingSurplus" name="Operating Surplus" fill="#2563EB" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </ChartCard>

          <DataTable
            rowKey="seasonKey"
            data={seasons}
            columns={[
              { key: 'label', label: 'Season' },
              { key: 'range', label: 'IST Window', render: (r) => `${r.startDateIst} to ${r.endDateIst}` },
              { key: 'invoiceCount', label: 'Invoices', align: 'right' },
              { key: 'revenue', label: 'Earned Revenue', align: 'right', render: (r) => formatINR(r.revenue) },
              { key: 'collections', label: 'Collections', align: 'right', render: (r) => formatINR(r.collections) },
              { key: 'operatingExpenses', label: 'Operating Exp.', align: 'right', render: (r) => formatINR(r.operatingExpenses) },
              { key: 'operatingSurplus', label: 'Operating Surplus', align: 'right', render: (r) => formatINR(r.operatingSurplus) },
              { key: 'outstandingReceivables', label: 'Outstanding', align: 'right', render: (r) => formatINR(r.outstandingReceivables) },
            ]}
          />
        </div>
      )}
    </div>
  );
}
