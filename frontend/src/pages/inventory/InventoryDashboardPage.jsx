import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  Tractor,
  CheckCircle2,
  Wrench,
  AlertTriangle,
  Package,
  Clock,
  Shield,
  Fuel,
  Boxes,
  ArrowRight,
} from 'lucide-react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  CartesianGrid,
} from 'recharts';
import { api, unwrap } from '../../services/api.js';
import { formatINR, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import {
  PageHeader,
  StatCard,
  ChartCard,
  StatusBadge,
  DataTable,
  LoadingSkeleton,
  ErrorState,
  Button,
} from '../../components/shared/index.js';

const CONDITION_COLORS = {
  ACTIVE: '#16A34A',
  UNDER_MAINTENANCE: '#D97706',
  BREAKDOWN: '#DC2626',
  RETIRED: '#64748B',
};

export default function InventoryDashboardPage() {
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['inventory-dashboard'],
    queryFn: () => unwrap(api.get('/inventory/dashboard')),
  });

  if (isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (error) return <ErrorState message={extractErrorMessage(error)} onRetry={refetch} />;

  const k = data.kpis;

  return (
    <div>
      <PageHeader
        title="Inventory Dashboard"
        subtitle="Fleet condition, portable tools, refundable deposit liabilities, fuel expenses, and spare parts."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/tool-rentals/checkout">
              <Button variant="secondary" size="sm">Checkout Tool</Button>
            </Link>
            <Link to="/equipment">
              <Button size="sm">Manage Equipment</Button>
            </Link>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Total Equipment" value={k.totalEquipment} subtitle="Registered physical assets" icon={Tractor} />
        <StatCard title="Available Equipment" value={k.availableEquipment} subtitle={data.schedulingSimulated ? 'Fallback status' : 'Live from Udit scheduler'} icon={CheckCircle2} tone="success" />
        <StatCard title="Under Maintenance" value={k.underMaintenance} subtitle={`${k.maintenanceDue} schedule(s) due`} icon={Wrench} tone="warning" />
        <StatCard title="Broken Equipment" value={k.brokenEquipment} subtitle={`${k.activeBreakdowns} active breakdown(s)`} icon={AlertTriangle} tone="danger" />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard title="Portable Tools" value={k.totalPortableTools} subtitle={`${k.checkedOutTools} checked out`} icon={Package} tone="info" />
        <StatCard title="Overdue Tools" value={k.overdueTools} subtitle="Requires follow-up" icon={Clock} tone={k.overdueTools > 0 ? 'danger' : 'success'} />
        <StatCard title="Deposits Held (Liability)" value={formatINR(k.depositsHeld)} subtitle="Refundable — not revenue" icon={Shield} tone="warning" />
        <StatCard title="Fuel Expenses (Filled)" value={formatINR(k.totalFuelExpenses)} subtitle={`${k.totalFuelLitres} litres logged`} icon={Fuel} />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Equipment by Type" subtitle="Baseline fleet composition">
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.equipmentByType} margin={{ top: 8, right: 8, left: -16, bottom: 28 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} angle={-18} textAnchor="end" interval={0} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748B' }} />
                <Tooltip />
                <Bar dataKey="count" fill="#287A50" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard title="Operational Condition Breakdown" subtitle="Active asset snapshot">
          <div className="h-[230px]">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={data.equipmentByCondition.filter((c) => c.count > 0)}
                  dataKey="count"
                  nameKey="name"
                  innerRadius={56}
                  outerRadius={90}
                  paddingAngle={2}
                >
                  {data.equipmentByCondition
                    .filter((c) => c.count > 0)
                    .map((entry) => (
                      <Cell key={entry.name} fill={CONDITION_COLORS[entry.name] || '#64748B'} />
                    ))}
                </Pie>
                <Tooltip formatter={(val, name) => [val, humanizeEnum(name)]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 flex flex-wrap justify-center gap-4 text-[12px]">
            {data.equipmentByCondition.map((c) => (
              <div key={c.name} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: CONDITION_COLORS[c.name] }} />
                <span className="text-muted">{humanizeEnum(c.name)}:</span>
                <span className="font-semibold text-ink">{c.count}</span>
              </div>
            ))}
          </div>
        </ChartCard>
      </div>

      <div className="mt-6">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Boxes className="h-4 w-4 text-warning" />
            Low-Stock & Out-of-Stock Spare Parts ({k.lowStockSpareParts})
          </h2>
          <Link to="/spare-parts" className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
            View all <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
        <DataTable
          data={data.lowStockPreview}
          emptyTitle="All spare parts are adequately stocked"
          columns={[
            { key: 'partCode', label: 'Code', render: (r) => <span className="font-medium">{r.partCode}</span> },
            { key: 'name', label: 'Spare Part' },
            { key: 'currentStock', label: 'Current Stock', render: (r) => `${r.currentStock} ${r.unit}` },
            { key: 'minStock', label: 'Min Stock', render: (r) => `${r.minStock} ${r.unit}` },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.currentStock <= 0 ? 'OVERDUE' : 'PENDING'} label={r.currentStock <= 0 ? 'Out of Stock' : 'Low Stock'} /> },
          ]}
        />
      </div>
    </div>
  );
}
