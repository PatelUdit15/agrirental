import React from 'react';
import { ChevronLeft, ChevronRight, Calendar } from 'lucide-react';
import { EmptyState, LoadingSkeleton } from './primitives.jsx';

// 19. DataTable
export function DataTable({
  columns = [],
  data = [],
  loading = false,
  rowKey = 'id',
  emptyTitle = 'No records found',
  emptyDescription = 'Try adjusting your filters or create a new record.',
  onRowClick,
}) {
  if (loading) return <LoadingSkeleton rows={6} />;
  if (!data || data.length === 0) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }

  return (
    <div className="overflow-hidden rounded-card border border-border bg-card">
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-border text-left">
          <thead className="bg-app-bg">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  className={`whitespace-nowrap px-4 py-3 text-[12px] font-semibold uppercase tracking-wide text-muted ${
                    col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                  }`}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border bg-card">
            {data.map((row, idx) => (
              <tr
                key={typeof rowKey === 'function' ? rowKey(row, idx) : row[rowKey] ?? idx}
                onClick={() => onRowClick?.(row)}
                className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-app-bg/70' : 'hover:bg-app-bg/40'}`}
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`whitespace-nowrap px-4 py-3 text-[14px] text-ink ${
                      col.align === 'right' ? 'text-right tabular-nums' : col.align === 'center' ? 'text-center' : 'text-left'
                    }`}
                  >
                    {col.render ? col.render(row) : row[col.key] ?? '—'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// 20. Pagination
export function Pagination({ page = 1, totalPages = 1, total = 0, limit = 20, onPageChange }) {
  if (total <= 0) return null;
  const from = (page - 1) * limit + 1;
  const to = Math.min(total, page * limit);

  return (
    <div className="mt-4 flex flex-col items-center justify-between gap-2 text-[13px] text-muted sm:flex-row no-print">
      <p>
        Showing <span className="font-medium text-ink">{from}</span>–<span className="font-medium text-ink">{to}</span> of{' '}
        <span className="font-medium text-ink">{total}</span>
      </p>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex h-8 items-center gap-1 rounded-btn border border-border bg-card px-2.5 text-ink hover:bg-app-bg disabled:opacity-40"
        >
          <ChevronLeft className="h-4 w-4" />
          Prev
        </button>
        <span className="px-2 font-medium text-ink">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex h-8 items-center gap-1 rounded-btn border border-border bg-card px-2.5 text-ink hover:bg-app-bg disabled:opacity-40"
        >
          Next
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

// 21. FilterBar
export function FilterBar({ children, className = '' }) {
  return (
    <div className={`mb-4 flex flex-wrap items-center gap-3 rounded-card border border-border bg-card p-3.5 no-print ${className}`}>
      {children}
    </div>
  );
}

// 22. StatCard (border-radius 12px, padding 20px)
export function StatCard({ title, value, subtitle, badge, icon: Icon, tone = 'default' }) {
  const iconTone = {
    default: 'bg-secondary/80 text-primary',
    success: 'bg-[#dcfce7] text-success',
    warning: 'bg-[#fef3c7] text-warning',
    danger: 'bg-[#fee2e2] text-danger',
    info: 'bg-[#dbeafe] text-info',
  };

  return (
    <div className="rounded-card border border-border bg-card p-card">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-muted">{title}</p>
          <p className="mt-2 text-[22px] font-semibold tracking-tight text-ink tabular-nums">{value}</p>
        </div>
        {Icon && (
          <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-btn ${iconTone[tone] || iconTone.default}`}>
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>
      {(subtitle || badge) && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {badge}
          {subtitle && <span className="text-[12px] text-muted">{subtitle}</span>}
        </div>
      )}
    </div>
  );
}

// 23. DateRangePicker (supports Today / Yesterday / This Week / This Month / This Season / This Year / Custom)
const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'season', label: 'This Season' },
  { id: 'year', label: 'This Year' },
  { id: 'custom', label: 'Custom' },
];

export function DateRangePicker({ period = 'season', startDate = '', endDate = '', onChange }) {
  return (
    <div className="flex flex-wrap items-center gap-2 no-print">
      <div className="inline-flex flex-wrap rounded-btn border border-border bg-card p-0.5">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => onChange({ period: p.id, startDate, endDate })}
            className={`rounded-[6px] px-3 py-1.5 text-[13px] font-medium transition-colors ${
              period === p.id ? 'bg-primary text-white' : 'text-muted hover:bg-app-bg hover:text-ink'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      {period === 'custom' && (
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-btn border border-border bg-card px-2.5 h-9">
            <Calendar className="h-3.5 w-3.5 text-muted" />
            <input
              type="date"
              value={startDate}
              onChange={(e) => onChange({ period: 'custom', startDate: e.target.value, endDate })}
              className="bg-transparent text-[13px] text-ink focus:outline-none"
            />
          </div>
          <span className="text-[12px] text-muted">to</span>
          <div className="flex items-center gap-1.5 rounded-btn border border-border bg-card px-2.5 h-9">
            <Calendar className="h-3.5 w-3.5 text-muted" />
            <input
              type="date"
              value={endDate}
              onChange={(e) => onChange({ period: 'custom', startDate, endDate: e.target.value })}
              className="bg-transparent text-[13px] text-ink focus:outline-none"
            />
          </div>
        </div>
      )}
    </div>
  );
}

// 24. ChartCard
export function ChartCard({ title, subtitle, actions, children, className = '' }) {
  return (
    <div className={`rounded-card border border-border bg-card p-card ${className}`}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
          {subtitle && <p className="mt-0.5 text-[12px] text-muted">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div>{children}</div>
    </div>
  );
}
