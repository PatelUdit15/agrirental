import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  PhoneIncoming,
  CalendarCheck,
  Clock,
  Users,
  Tractor,
  UserCheck,
  Wrench,
  CloudRain,
  Fuel,
  Package,
  AlertTriangle,
  IndianRupee,
  Plus,
  RefreshCw,
  ArrowRight,
  ListOrdered,
  PhoneCall,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { api, unwrap } from '../../services/api.js';
import { formatINR, formatDateTimeIST, humanizeEnum, extractErrorMessage } from '../../utils/format.js';
import {
  PageHeader,
  StatCard,
  ChartCard,
  Button,
  Select,
  StatusBadge,
  LoadingSkeleton,
  ErrorState,
} from '../../components/shared/index.js';

const CHART_COLORS = ['#287A50', '#173F35', '#2563EB', '#D97706', '#DC2626', '#64748B'];

export default function BookingDashboardPage() {
  const [filters, setFilters] = useState({ villageId: '', serviceId: '', status: '', cropType: '' });

  const refQ = useQuery({
    queryKey: ['booking-reference'],
    queryFn: () => unwrap(api.get('/booking/reference')),
    staleTime: 60_000,
  });

  const healthQ = useQuery({
    queryKey: ['system-health'],
    queryFn: () => unwrap(api.get('/health')),
    staleTime: 60_000,
  });

  const dashQ = useQuery({
    queryKey: ['booking-dashboard', filters],
    queryFn: () => {
      const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
      return unwrap(api.get('/booking/dashboard', { params }));
    },
    refetchInterval: 30_000,
  });

  if (dashQ.isLoading) return <LoadingSkeleton rows={6} variant="cards" />;
  if (dashQ.error) return <ErrorState message={extractErrorMessage(dashQ.error)} onRetry={dashQ.refetch} />;

  const { kpis, charts, recentInquiries, upcomingBookings } = dashQ.data;
  const ref = refQ.data || { villages: [], services: [], crops: [] };

  return (
    <div>
      <PageHeader
        title="Booking Manager Command Center"
        subtitle="Centralized agricultural rental operations — live fleet, weather, diesel, stock, travel & fair queue visibility."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" icon={RefreshCw} onClick={() => dashQ.refetch()}>
              Refresh
            </Button>
            <Link to="/booking/bulk">
              <Button variant="outline" size="sm" icon={Users}>
                Bulk / Sarpanch
              </Button>
            </Link>
            <Link to="/booking/new">
              <Button size="sm" icon={Plus}>
                New Individual Booking
              </Button>
            </Link>
          </div>
        }
      />

      {/* Compact Read-Only Integration Health Bar */}
      {healthQ.data && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-card border border-border bg-white px-4 py-2.5 text-[11px]">
          <span className="font-semibold text-ink">System Health:</span>
          <StatusBadge status={healthQ.data.database === 'connected' ? 'ACTIVE' : 'CRITICAL'} label={`DB: ${healthQ.data.database}`} />
          <StatusBadge status="ACTIVE" label="Map: OSM Street" />
          <StatusBadge status="ACTIVE" label="Weather: Open-Meteo" />
          <StatusBadge status="PENDING" label="Routing: ORS / Fallback" />
          <StatusBadge status={healthQ.data.integrations?.udit_booking_fleet ? 'ACTIVE' : 'PENDING'} label="Booking/Fleet" />
          <StatusBadge status={healthQ.data.integrations?.rohit_assets_maintenance ? 'ACTIVE' : 'PENDING'} label="Assets/Maint" />
          <StatusBadge status={healthQ.data.integrations?.ritesh_operator ? 'ACTIVE' : 'PENDING'} label="Operator" />
        </div>
      )}

      {/* Filter Bar */}
      <div className="mb-5 grid grid-cols-1 gap-3 rounded-card border border-border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5">
        <Select
          label="Village"
          value={filters.villageId}
          onChange={(e) => setFilters((f) => ({ ...f, villageId: e.target.value }))}
          options={[{ value: '', label: 'All Villages' }, ...ref.villages.map((v) => ({ value: v.id, label: `${v.name} (${v.district})` }))]}
        />
        <Select
          label="Service"
          value={filters.serviceId}
          onChange={(e) => setFilters((f) => ({ ...f, serviceId: e.target.value }))}
          options={[{ value: '', label: 'All Services' }, ...ref.services.map((s) => ({ value: s.id, label: s.name }))]}
        />
        <Select
          label="Crop"
          value={filters.cropType}
          onChange={(e) => setFilters((f) => ({ ...f, cropType: e.target.value }))}
          options={[{ value: '', label: 'All Crops' }, ...ref.crops.map((c) => ({ value: c.name, label: c.name }))]}
        />
        <Select
          label="Booking Status"
          value={filters.status}
          onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}
          options={[
            { value: '', label: 'All Statuses' },
            { value: 'PENDING', label: 'Pending' },
            { value: 'WAITLISTED', label: 'Waitlisted' },
            { value: 'CONFIRMED', label: 'Confirmed' },
            { value: 'IN_PROGRESS', label: 'In Progress' },
            { value: 'RESCHEDULE_REQUIRED', label: 'Reschedule Required' },
            { value: 'COMPLETED', label: 'Completed' },
          ]}
        />
        <div className="flex items-end">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setFilters({ villageId: '', serviceId: '', status: '', cropType: '' })}
          >
            Clear Filters
          </Button>
        </div>
      </div>

      {/* Primary KPIs */}
      <div className="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="New Inquiries Today"
          value={kpis.newInquiriesToday}
          subtitle={`${kpis.pendingVerification} pending verification · ${kpis.totalInquiries} total`}
          icon={PhoneIncoming}
          tone="info"
        />
        <StatCard
          title="Confirmed Today / Upcoming"
          value={`${kpis.confirmedToday} / ${kpis.upcomingBookings}`}
          subtitle={`${kpis.activeJobs} active job(s) · ${kpis.unassignedRequests} unassigned`}
          icon={CalendarCheck}
          tone="success"
        />
        <StatCard
          title="Expected Operational Revenue"
          value={formatINR(kpis.expectedRevenue)}
          subtitle={`${kpis.individualRequests} individual · ${kpis.bulkRequests} bulk child`}
          icon={IndianRupee}
          tone="success"
        />
        <StatCard
          title="Waiting List / Urgent"
          value={`${kpis.waitlistCount} / ${kpis.urgentRequests}`}
          subtitle={`${kpis.rescheduleRequired} need reschedule`}
          icon={ListOrdered}
          tone={kpis.waitlistCount > 0 || kpis.urgentRequests > 0 ? 'warning' : 'default'}
        />
      </div>

      {/* Resource & Risk Readiness KPIs */}
      <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          title="Available Fleet"
          value={`${kpis.availableTractors} TR · ${kpis.availableAttachments} Att`}
          subtitle={`${kpis.activeHeavyMachines}/${kpis.totalMachines} active`}
          icon={Tractor}
        />
        <StatCard
          title="Operators Ready"
          value={`${kpis.availableOperators} / ${kpis.totalOperators}`}
          subtitle="Live shifts & leave checked"
          icon={UserCheck}
          tone="info"
        />
        <StatCard
          title="Maint. / Breakdowns"
          value={`${kpis.machinesUnderMaintenance} / ${kpis.brokenMachines}`}
          subtitle="Blocked from scheduling"
          icon={Wrench}
          tone={kpis.brokenMachines > 0 ? 'danger' : 'default'}
        />
        <StatCard
          title="Weather & Callbacks"
          value={`${kpis.weatherBlocked} blk · ${kpis.pendingCallbacks} cbk`}
          subtitle={`${kpis.cumulativeRainfallMm} mm cum. rainfall`}
          icon={CloudRain}
          tone={kpis.weatherBlocked > 0 || kpis.pendingCallbacks > 0 ? 'warning' : 'success'}
        />
        <StatCard
          title="Fuel / Stock / Tools"
          value={`${kpis.lowFuelMachines} low · ${kpis.lowOrOutSpares} sp`}
          subtitle={`Depot ${kpis.depotDieselAvailableL} L · ${kpis.overdueTools} overdue tools`}
          icon={Fuel}
          tone={kpis.overdueTools > 0 || kpis.outOfStockSpares > 0 ? 'danger' : 'warning'}
        />
      </div>

      {/* Charts */}
      <div className="mb-6 grid grid-cols-1 gap-5 lg:grid-cols-2">
        <ChartCard title="Equipment & Service Demand" subtitle="Bookings requested per service">
          <div className="h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={charts.equipmentDemand}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8E0" />
                <XAxis dataKey="service" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#287A50" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>

        <ChartCard title="Inquiries by Channel" subtitle="Manual, Phone, Missed Call & WhatsApp sources">
          <div className="h-[240px]">
            {charts.enquiriesBySource.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[13px] text-muted">No inquiries recorded yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={charts.enquiriesBySource}
                    dataKey="count"
                    nameKey="source"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label={({ source, count }) => `${humanizeEnum(source)}: ${count}`}
                  >
                    {charts.enquiriesBySource.map((entry, idx) => (
                      <Cell key={entry.source} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </ChartCard>
      </div>

      {/* Quick Operational Lists */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="rounded-card border border-border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-ink">Recent Inquiries</h3>
            <Link to="/booking/inquiries" className="flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
              Open Inbox <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {recentInquiries.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted">No inquiries yet. Record a manual inquiry or connect Exotel/Twilio.</p>
          ) : (
            <div className="divide-y divide-border">
              {recentInquiries.map((inq) => (
                <div key={inq.id} className="flex items-center justify-between py-2.5 text-[13px]">
                  <div>
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span>{inq.farmer_name || inq.caller_name || inq.phone}</span>
                      {inq.is_simulated && (
                        <span className="rounded bg-[#fef3c7] px-1.5 py-0.5 text-[10px] font-semibold text-warning">SIMULATED</span>
                      )}
                    </div>
                    <div className="text-[12px] text-muted">
                      {inq.code} · {humanizeEnum(inq.source)} · {inq.village_name || 'No village'} · {formatDateTimeIST(inq.received_at)}
                    </div>
                  </div>
                  <StatusBadge status={inq.lifecycle_stage || inq.status} />
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-card border border-border bg-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-[15px] font-semibold text-ink">Upcoming & Active Bookings</h3>
            <Link to="/booking/list" className="flex items-center gap-1 text-[12px] font-medium text-primary hover:underline">
              All Bookings <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {upcomingBookings.length === 0 ? (
            <p className="py-6 text-center text-[13px] text-muted">No upcoming bookings yet. Launch the booking wizard to schedule.</p>
          ) : (
            <div className="divide-y divide-border">
              {upcomingBookings.map((b) => (
                <div key={b.id} className="flex items-center justify-between py-2.5 text-[13px]">
                  <div>
                    <div className="font-medium text-ink">
                      {b.code} — {b.farmer_name} ({b.service_name})
                    </div>
                    <div className="text-[12px] text-muted">
                      {b.village_name || '—'} · {formatDateTimeIST(b.requested_start)} · Est. {formatINR(b.estimated_amount)}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {b.weather_decision === 'WEATHER_BLOCKED' && <StatusBadge status="OVERDUE" label="Weather Block" />}
                    <StatusBadge status={b.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick Action Strip */}
      <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Link to="/booking/calendar" className="flex items-center gap-2 rounded-card border border-border bg-card p-3.5 text-[13px] font-medium text-ink hover:border-primary">
          <Clock className="h-4 w-4 text-primary" /> Smart Scheduling Board
        </Link>
        <Link to="/booking/weather" className="flex items-center gap-2 rounded-card border border-border bg-card p-3.5 text-[13px] font-medium text-ink hover:border-primary">
          <CloudRain className="h-4 w-4 text-info" /> Weather & 100mm Rule
        </Link>
        <Link to="/booking/readiness" className="flex items-center gap-2 rounded-card border border-border bg-card p-3.5 text-[13px] font-medium text-ink hover:border-primary">
          <Package className="h-4 w-4 text-warning" /> Fuel & Stock Readiness
        </Link>
        <Link to="/booking/communications" className="flex items-center gap-2 rounded-card border border-border bg-card p-3.5 text-[13px] font-medium text-ink hover:border-primary">
          <PhoneCall className="h-4 w-4 text-primary" /> Exotel Callbacks
        </Link>
      </div>
    </div>
  );
}
