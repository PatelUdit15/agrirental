import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Wallet, AlertTriangle, Clock } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import { api, unwrap } from '../../services/api.js';
import {
  PageHeader,
  StatCard,
  ChartCard,
  DataTable,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR } from '../../utils/format.js';

export default function ReceivablesPage() {
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: ['receivables'],
    queryFn: () => unwrap(api.get('/finance/receivables')),
  });

  const data = query.data;

  return (
    <div>
      <PageHeader
        title="Village-Wise Receivables"
        subtitle="Live snapshot of open balances and overdue aging buckets across villages"
        badge={<StatusBadge status="ACTIVE" label="LIVE SNAPSHOT" tone="success" />}
      />

      {query.isLoading && <LoadingSkeleton rows={4} variant="cards" />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {data && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard title="Total Receivable" value={formatINR(data.totalReceivable)} icon={Wallet} tone="info" />
            <StatCard title="Total Overdue" value={formatINR(data.totalOverdue)} icon={AlertTriangle} tone="danger" />
            <StatCard title="1–30 Days Overdue" value={formatINR(data.aging?.days1to30)} icon={Clock} tone="warning" />
            <StatCard title="31+ Days Overdue" value={formatINR((data.aging?.days31to60 || 0) + (data.aging?.days60Plus || 0))} icon={AlertTriangle} tone="danger" />
          </div>

          <ChartCard title="Outstanding Dues by Village" subtitle="Ranked highest outstanding first">
            {data.villages.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-muted">No open receivables across any village.</p>
            ) : (
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.villages}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                    <XAxis dataKey="villageName" tick={{ fill: '#64748B', fontSize: 12 }} />
                    <YAxis tick={{ fill: '#64748B', fontSize: 12 }} />
                    <Tooltip formatter={(val) => formatINR(val)} />
                    <Bar dataKey="outstandingAmount" name="Outstanding" fill="#287A50" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="overdueAmount" name="Overdue" fill="#DC2626" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </ChartCard>

          <div>
            <h3 className="mb-2 text-[15px] font-semibold text-ink">Village Breakdown</h3>
            <DataTable
              rowKey="villageName"
              data={data.villages}
              emptyTitle="All village accounts settled"
              columns={[
                { key: 'villageName', label: 'Village' },
                { key: 'farmerCount', label: 'Farmers', align: 'right' },
                { key: 'openInvoiceCount', label: 'Open Invoices', align: 'right' },
                { key: 'outstandingAmount', label: 'Outstanding', align: 'right', render: (r) => formatINR(r.outstandingAmount) },
                { key: 'overdueAmount', label: 'Overdue', align: 'right', render: (r) => formatINR(r.overdueAmount) },
              ]}
            />
          </div>

          <div>
            <h3 className="mb-2 text-[15px] font-semibold text-ink">Open Invoices</h3>
            <DataTable
              data={data.openInvoices}
              onRowClick={(r) => navigate(`/finance/invoices/${r.id}`)}
              columns={[
                { key: 'invoiceNumber', label: 'Invoice #' },
                { key: 'farmerNameSnapshot', label: 'Farmer' },
                { key: 'villageNameSnapshot', label: 'Village', render: (r) => r.villageNameSnapshot || '—' },
                { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                { key: 'outstandingAmount', label: 'Balance', align: 'right', render: (r) => formatINR(r.outstandingAmount) },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
