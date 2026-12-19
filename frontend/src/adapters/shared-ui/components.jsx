/**
 * DEV ADAPTER — Shared UI Components (Owner: Daksh)
 *
 * Strictly implements Dharti ERP design tokens from common-rules.md.
 * Replace imports with Daksh's shared UI package once merged.
 */
import React, { createContext, useContext, useState, useCallback } from 'react';
import { X, Search, Upload, ChevronLeft, ChevronRight, AlertCircle, Inbox, CheckCircle2, Info, AlertTriangle } from 'lucide-react';

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6">
      <div>
        <h1 className="text-[24px] leading-tight font-semibold text-[#172B22]">{title}</h1>
        {subtitle && <p className="text-[14px] text-[#64748B] mt-1">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const BTN_VARIANTS = {
  primary: 'bg-[#287A50] hover:bg-[#216643] text-white border border-transparent',
  secondary: 'bg-[#DCE8D8] hover:bg-[#cdddc7] text-[#173F35] border border-transparent',
  outline: 'bg-white hover:bg-[#F6F8F4] text-[#172B22] border border-[#E2E8E0]',
  danger: 'bg-[#DC2626] hover:bg-[#b91c1c] text-white border border-transparent',
  ghost: 'bg-transparent hover:bg-[#DCE8D8]/60 text-[#172B22] border border-transparent',
};

export function Button({ variant = 'primary', size = 'md', className = '', type = 'button', disabled, children, ...props }) {
  const sizes = {
    sm: 'h-8 px-3 text-[13px]',
    md: 'h-[40px] px-4 text-[14px]',
    lg: 'h-[44px] px-5 text-[14px]',
  };
  return (
    <button
      type={type}
      disabled={disabled}
      className={`inline-flex items-center justify-center gap-2 font-medium rounded-[8px] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${BTN_VARIANTS[variant] || BTN_VARIANTS.primary} ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Input({ label, error, className = '', ...props }) {
  return (
    <div className="w-full">
      {label && <label className="block text-[13px] font-medium text-[#172B22] mb-1.5">{label}</label>}
      <input
        className={`w-full h-[42px] px-3 rounded-[8px] bg-white border border-[#E2E8E0] text-[14px] text-[#172B22] placeholder-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#287A50]/25 focus:border-[#287A50] ${error ? 'border-[#DC2626]' : ''} ${className}`}
        {...props}
      />
      {error && <p className="text-[12px] text-[#DC2626] mt-1">{error}</p>}
    </div>
  );
}

export function Select({ label, error, children, className = '', ...props }) {
  return (
    <div className="w-full">
      {label && <label className="block text-[13px] font-medium text-[#172B22] mb-1.5">{label}</label>}
      <select
        className={`w-full h-[42px] px-3 rounded-[8px] bg-white border border-[#E2E8E0] text-[14px] text-[#172B22] focus:outline-none focus:ring-2 focus:ring-[#287A50]/25 focus:border-[#287A50] ${error ? 'border-[#DC2626]' : ''} ${className}`}
        {...props}
      >
        {children}
      </select>
      {error && <p className="text-[12px] text-[#DC2626] mt-1">{error}</p>}
    </div>
  );
}

export function Textarea({ label, error, className = '', rows = 3, ...props }) {
  return (
    <div className="w-full">
      {label && <label className="block text-[13px] font-medium text-[#172B22] mb-1.5">{label}</label>}
      <textarea
        rows={rows}
        className={`w-full p-3 rounded-[8px] bg-white border border-[#E2E8E0] text-[14px] text-[#172B22] placeholder-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#287A50]/25 focus:border-[#287A50] ${error ? 'border-[#DC2626]' : ''} ${className}`}
        {...props}
      />
      {error && <p className="text-[12px] text-[#DC2626] mt-1">{error}</p>}
    </div>
  );
}

export function Modal({ open, onClose, title, children, maxWidth = 'max-w-xl', footer }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className={`bg-white rounded-[12px] border border-[#E2E8E0] w-full ${maxWidth} max-h-[90vh] flex flex-col shadow-lg`}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#E2E8E0]">
          <h2 className="text-[17px] font-semibold text-[#172B22]">{title}</h2>
          <button onClick={onClose} className="p-1 rounded-[6px] hover:bg-[#F6F8F4] text-[#64748B] cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
        {footer && <div className="px-5 py-3.5 border-t border-[#E2E8E0] flex justify-end gap-2 bg-[#F6F8F4]/50 rounded-b-[12px]">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ open, onClose, title, children }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35">
      <div className="bg-white w-full max-w-md h-full border-l border-[#E2E8E0] flex flex-col shadow-xl">
        <div className="flex items-center justify-between px-5 h-[64px] border-b border-[#E2E8E0]">
          <h2 className="text-[17px] font-semibold text-[#172B22]">{title}</h2>
          <button onClick={onClose} className="p-1 rounded-[6px] hover:bg-[#F6F8F4] text-[#64748B] cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, onClose, onConfirm, title = 'Confirm Action', message, confirmLabel = 'Confirm', variant = 'danger', loading }) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      maxWidth="max-w-md"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button variant={variant} onClick={onConfirm} disabled={loading}>{loading ? 'Processing...' : confirmLabel}</Button>
        </>
      }
    >
      <p className="text-[14px] text-[#172B22]">{message}</p>
    </Modal>
  );
}

export function SearchInput({ value, onChange, placeholder = 'Search...', className = '' }) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full h-[42px] pl-9 pr-3 rounded-[8px] bg-white border border-[#E2E8E0] text-[14px] text-[#172B22] placeholder-[#64748B] focus:outline-none focus:ring-2 focus:ring-[#287A50]/25 focus:border-[#287A50]"
      />
    </div>
  );
}

export function FilterBar({ children, className = '' }) {
  return (
    <div className={`bg-white border border-[#E2E8E0] rounded-[12px] p-4 mb-4 flex flex-wrap items-center gap-3 ${className}`}>
      {children}
    </div>
  );
}

export function DateRangePicker({ from, to, onChange }) {
  return (
    <div className="flex items-center gap-2">
      <input
        type="date"
        value={from || ''}
        onChange={(e) => onChange({ from: e.target.value, to })}
        className="h-[42px] px-3 rounded-[8px] border border-[#E2E8E0] bg-white text-[13px] text-[#172B22]"
      />
      <span className="text-[#64748B] text-[13px]">to</span>
      <input
        type="date"
        value={to || ''}
        onChange={(e) => onChange({ from, to: e.target.value })}
        className="h-[42px] px-3 rounded-[8px] border border-[#E2E8E0] bg-white text-[13px] text-[#172B22]"
      />
    </div>
  );
}

const STAT_TONES = {
  primary: 'bg-[#DCE8D8] text-[#287A50]',
  success: 'bg-[#16A34A]/10 text-[#16A34A]',
  warning: 'bg-[#D97706]/10 text-[#D97706]',
  danger: 'bg-[#DC2626]/10 text-[#DC2626]',
  info: 'bg-[#2563EB]/10 text-[#2563EB]',
};

export function StatCard({ title, value, subtitle, icon: Icon, tone = 'primary' }) {
  return (
    <div className="bg-white border border-[#E2E8E0] rounded-[12px] p-[20px] flex items-start justify-between gap-3">
      <div>
        <p className="text-[13px] font-medium text-[#64748B]">{title}</p>
        <p className="text-[24px] font-semibold text-[#172B22] mt-1">{value}</p>
        {subtitle && <p className="text-[12px] text-[#64748B] mt-1">{subtitle}</p>}
      </div>
      {Icon && (
        <div className={`w-10 h-10 rounded-[10px] flex items-center justify-center shrink-0 ${STAT_TONES[tone] || STAT_TONES.primary}`}>
          <Icon className="w-5 h-5" />
        </div>
      )}
    </div>
  );
}

const STATUS_MAP = {
  CONFIRMED: 'bg-[#16A34A]/12 text-[#16A34A] border-[#16A34A]/25',
  COMPLETED: 'bg-[#16A34A]/12 text-[#16A34A] border-[#16A34A]/25',
  AVAILABLE: 'bg-[#16A34A]/12 text-[#16A34A] border-[#16A34A]/25',
  APPROVED: 'bg-[#16A34A]/12 text-[#16A34A] border-[#16A34A]/25',
  CONVERTED: 'bg-[#16A34A]/12 text-[#16A34A] border-[#16A34A]/25',
  IN_PROGRESS: 'bg-[#2563EB]/12 text-[#2563EB] border-[#2563EB]/25',
  PROMOTED: 'bg-[#2563EB]/12 text-[#2563EB] border-[#2563EB]/25',
  CONTACTED: 'bg-[#2563EB]/12 text-[#2563EB] border-[#2563EB]/25',
  NEW: 'bg-[#2563EB]/12 text-[#2563EB] border-[#2563EB]/25',
  PENDING: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  PENDING_RATE: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  WAITLISTED: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  QUEUED: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  FOLLOW_UP: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  MAINTENANCE: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  MODERATE: 'bg-[#D97706]/12 text-[#D97706] border-[#D97706]/25',
  RESCHEDULE_REQUIRED: 'bg-[#DC2626]/12 text-[#DC2626] border-[#DC2626]/25',
  CANCELLED: 'bg-[#DC2626]/12 text-[#DC2626] border-[#DC2626]/25',
  BREAKDOWN: 'bg-[#DC2626]/12 text-[#DC2626] border-[#DC2626]/25',
  SEVERE: 'bg-[#DC2626]/12 text-[#DC2626] border-[#DC2626]/25',
  MISSED_CALL: 'bg-[#DC2626]/12 text-[#DC2626] border-[#DC2626]/25',
  REJECTED: 'bg-[#DC2626]/12 text-[#DC2626] border-[#DC2626]/25',
  LOST: 'bg-[#64748B]/12 text-[#64748B] border-[#64748B]/25',
};

export function StatusBadge({ status, label }) {
  const key = String(status || '').toUpperCase();
  const cls = STATUS_MAP[key] || 'bg-[#DCE8D8]/70 text-[#173F35] border-[#E2E8E0]';
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] font-medium border whitespace-nowrap ${cls}`}>
      {label || String(status || '—').replaceAll('_', ' ')}
    </span>
  );
}

export function DataTable({ columns, data = [], keyField = 'id', emptyTitle = 'No records found', emptyDescription = 'Try adjusting your filters or create a new record.', onRowClick }) {
  if (!data.length) {
    return <EmptyState title={emptyTitle} description={emptyDescription} />;
  }
  return (
    <div className="bg-white border border-[#E2E8E0] rounded-[12px] overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-[#F6F8F4] border-b border-[#E2E8E0]">
              {columns.map((col) => (
                <th key={col.key} className={`px-4 py-3 text-[12px] font-semibold uppercase tracking-wide text-[#64748B] whitespace-nowrap ${col.className || ''}`}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E2E8E0]">
            {data.map((row) => (
              <tr
                key={row[keyField]}
                onClick={onRowClick ? () => onRowClick(row) : undefined}
                className={onRowClick ? 'hover:bg-[#F6F8F4]/70 cursor-pointer transition-colors' : 'hover:bg-[#F6F8F4]/40'}
              >
                {columns.map((col) => (
                  <td key={col.key} className={`px-4 py-3 text-[14px] text-[#172B22] align-middle ${col.cellClassName || ''}`}>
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

export function Pagination({ page, totalPages, total, onPageChange }) {
  if (!totalPages || totalPages <= 1) return null;
  return (
    <div className="flex items-center justify-between mt-4 text-[13px] text-[#64748B]">
      <span>Showing page {page} of {totalPages} ({total} records)</span>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          <ChevronLeft className="w-4 h-4" /> Prev
        </Button>
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)}>
          Next <ChevronRight className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}

export function ChartCard({ title, subtitle, children, actions }) {
  return (
    <div className="bg-white border border-[#E2E8E0] rounded-[12px] p-[20px]">
      <div className="flex items-start justify-between gap-2 mb-4">
        <div>
          <h3 className="text-[16px] font-semibold text-[#172B22]">{title}</h3>
          {subtitle && <p className="text-[12px] text-[#64748B] mt-0.5">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export function LoadingSkeleton({ rows = 5 }) {
  return (
    <div className="bg-white border border-[#E2E8E0] rounded-[12px] p-[20px] space-y-3 animate-pulse">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-9 bg-[#DCE8D8]/50 rounded-[8px]" />
      ))}
    </div>
  );
}

export function EmptyState({ title = 'No data yet', description, action }) {
  return (
    <div className="bg-white border border-[#E2E8E0] rounded-[12px] p-10 text-center">
      <div className="w-12 h-12 rounded-full bg-[#DCE8D8] text-[#287A50] flex items-center justify-center mx-auto mb-3">
        <Inbox className="w-6 h-6" />
      </div>
      <h3 className="text-[16px] font-semibold text-[#172B22]">{title}</h3>
      {description && <p className="text-[14px] text-[#64748B] mt-1 max-w-md mx-auto">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({ message = 'Something went wrong while loading data.', onRetry }) {
  return (
    <div className="bg-white border border-[#DC2626]/30 rounded-[12px] p-8 text-center">
      <AlertCircle className="w-8 h-8 text-[#DC2626] mx-auto mb-2" />
      <p className="text-[14px] font-medium text-[#172B22]">{message}</p>
      {onRetry && (
        <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
          Retry
        </Button>
      )}
    </div>
  );
}

export function FileUpload({ label, onSelect, accept, helper }) {
  return (
    <label className="flex flex-col items-center justify-center border border-dashed border-[#E2E8E0] rounded-[12px] p-5 cursor-pointer hover:bg-[#F6F8F4] transition-colors">
      <Upload className="w-5 h-5 text-[#287A50] mb-1.5" />
      <span className="text-[13px] font-medium text-[#172B22]">{label || 'Upload file'}</span>
      {helper && <span className="text-[12px] text-[#64748B] mt-0.5">{helper}</span>}
      <input type="file" accept={accept} className="hidden" onChange={(e) => onSelect?.(e.target.files?.[0])} />
    </label>
  );
}

// Toast Notification System
const ToastContext = createContext({ showToast: () => {} });

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const showToast = useCallback((message, type = 'success') => {
    const id = `${Date.now()}-${Math.random()}`;
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] space-y-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <Toast key={t.id} message={t.message} type={t.type} onClose={() => setToasts((p) => p.filter((x) => x.id !== t.id))} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function Toast({ message, type = 'info', onClose }) {
  const cfg = {
    success: { icon: CheckCircle2, cls: 'border-[#16A34A]/30 bg-white text-[#172B22]', iconCls: 'text-[#16A34A]' },
    error: { icon: AlertCircle, cls: 'border-[#DC2626]/30 bg-white text-[#172B22]', iconCls: 'text-[#DC2626]' },
    warning: { icon: AlertTriangle, cls: 'border-[#D97706]/30 bg-white text-[#172B22]', iconCls: 'text-[#D97706]' },
    info: { icon: Info, cls: 'border-[#2563EB]/30 bg-white text-[#172B22]', iconCls: 'text-[#2563EB]' },
  }[type] || { icon: Info, cls: 'border-[#E2E8E0] bg-white text-[#172B22]', iconCls: 'text-[#2563EB]' };
  const Icon = cfg.icon;
  return (
    <div className={`pointer-events-auto flex items-start gap-2.5 p-3.5 rounded-[10px] border shadow-md ${cfg.cls}`}>
      <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${cfg.iconCls}`} />
      <span className="text-[13px] flex-1">{message}</span>
      {onClose && (
        <button onClick={onClose} className="text-[#64748B] hover:text-[#172B22] cursor-pointer">
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

