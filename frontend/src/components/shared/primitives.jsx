import React, { useRef } from 'react';
import {
  Search,
  Upload,
  AlertCircle,
  Inbox,
  Loader2,
  RefreshCw,
} from 'lucide-react';

// 1. Button (border radius: 8px, primary #287A50)
export function Button({
  children,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  type = 'button',
  icon: Icon,
  className = '',
  ...props
}) {
  const variants = {
    primary: 'bg-primary text-white hover:bg-primary-hover active:bg-primary-active border border-transparent',
    secondary: 'bg-secondary text-ink hover:bg-[#cfe0c9] border border-transparent',
    outline: 'bg-card text-ink hover:bg-app-bg border border-border',
    danger: 'bg-danger text-white hover:bg-[#b91c1c] border border-transparent',
    ghost: 'bg-transparent text-ink hover:bg-secondary/60 border border-transparent',
  };
  const sizes = {
    sm: 'h-9 px-3 text-[13px]',
    md: 'h-[42px] px-4 text-[14px]',
    lg: 'h-12 px-5 text-[15px]',
  };

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-btn font-medium transition-colors focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap ${
        variants[variant] || variants.primary
      } ${sizes[size] || sizes.md} ${className}`}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : Icon ? <Icon className="h-4 w-4 shrink-0" /> : null}
      {children}
    </button>
  );
}

// 2. Input (height: 42px)
export function Input({ label, error, helperText, className = '', id, required, ...props }) {
  const inputId = id || props.name;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={inputId} className="mb-1.5 block text-[13px] font-medium text-ink">
          {label} {required && <span className="text-danger">*</span>}
        </label>
      )}
      <input
        id={inputId}
        required={required}
        className={`h-input w-full rounded-btn border bg-card px-3 text-[14px] text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-app-bg disabled:text-muted ${
          error ? 'border-danger focus:border-danger focus:ring-danger/20' : 'border-border'
        } ${className}`}
        {...props}
      />
      {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
      {!error && helperText && <p className="mt-1 text-[12px] text-muted">{helperText}</p>}
    </div>
  );
}

// 3. Select (height: 42px)
export function Select({ label, error, options = [], placeholder, className = '', id, required, children, ...props }) {
  const selectId = id || props.name;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={selectId} className="mb-1.5 block text-[13px] font-medium text-ink">
          {label} {required && <span className="text-danger">*</span>}
        </label>
      )}
      <select
        id={selectId}
        required={required}
        className={`h-input w-full rounded-btn border bg-card px-3 text-[14px] text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-app-bg disabled:text-muted ${
          error ? 'border-danger' : 'border-border'
        } ${className}`}
        {...props}
      >
        {placeholder && <option value="">{placeholder}</option>}
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
        {children}
      </select>
      {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
    </div>
  );
}

// 4. Textarea
export function Textarea({ label, error, rows = 3, className = '', id, required, ...props }) {
  const areaId = id || props.name;
  return (
    <div className="w-full">
      {label && (
        <label htmlFor={areaId} className="mb-1.5 block text-[13px] font-medium text-ink">
          {label} {required && <span className="text-danger">*</span>}
        </label>
      )}
      <textarea
        id={areaId}
        rows={rows}
        required={required}
        className={`w-full rounded-btn border bg-card p-3 text-[14px] text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-app-bg ${
          error ? 'border-danger' : 'border-border'
        } ${className}`}
        {...props}
      />
      {error && <p className="mt-1 text-[12px] text-danger">{error}</p>}
    </div>
  );
}

// 5. SearchInput
export function SearchInput({ value, onChange, placeholder = 'Search...', className = '', id = 'search-input', name = 'search' }) {
  return (
    <div className={`relative w-full max-w-sm ${className}`}>
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
      <input
        id={id}
        name={name}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-input w-full rounded-btn border border-border bg-card pl-9 pr-3 text-[14px] text-ink placeholder:text-muted/70 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
      />
    </div>
  );
}

// 6. StatusBadge
const STATUS_TONES = {
  // Success / Active
  ACTIVE: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  PAID: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  CONFIRMED: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  APPROVED: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  RECEIVED: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  DELIVERED: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  OPERATING: 'bg-[#e8f5ee] text-[#1e6440] border-[#cce6d6]',
  LIVE: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',

  // Warning / Pending
  PENDING: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  PARTIALLY_PAID: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  PARTIAL: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  DRAFT: 'bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]',
  UNDER_VERIFICATION: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  UNDER_REVIEW: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  PARTIALLY_RECEIVED: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  SETTLED_PENDING_REFUND: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  REFUNDED: 'bg-[#dcfce7] text-[#15803d] border-[#bbf7d0]',
  HELD: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  FORFEITED: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  UNPAID: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  SIMULATED: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  CREDIT_HARVEST: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',
  QUEUED: 'bg-[#fef3c7] text-[#b45309] border-[#fde68a]',

  // Info
  ISSUED: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  SUBMITTED: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  ADJUSTED: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  SENT: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  CAPITAL: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',
  CONSOLIDATED: 'bg-[#dbeafe] text-[#1d4ed8] border-[#bfdbfe]',

  // Danger / Inactive
  OVERDUE: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  CANCELLED: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  REVERSED: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  VOIDED: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  REJECTED: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  FAILED: 'bg-[#fee2e2] text-[#b91c1c] border-[#fecaca]',
  INACTIVE: 'bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]',
  CLOSED: 'bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]',
};

export function StatusBadge({ status, label, tone }) {
  const key = String(status || '').toUpperCase();
  const classes =
    tone === 'success'
      ? STATUS_TONES.ACTIVE
      : tone === 'warning'
      ? STATUS_TONES.PENDING
      : tone === 'danger'
      ? STATUS_TONES.FAILED
      : tone === 'info'
      ? STATUS_TONES.ISSUED
      : STATUS_TONES[key] || 'bg-[#f1f5f9] text-[#475569] border-[#e2e8f0]';

  const display =
    label ||
    String(status || '—')
      .toLowerCase()
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap ${classes}`}>
      {display}
    </span>
  );
}

// 7. LoadingSkeleton
export function LoadingSkeleton({ rows = 5, variant = 'table' }) {
  if (variant === 'cards') {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="rounded-card border border-border bg-card p-card">
            <div className="h-3.5 w-24 animate-pulse rounded bg-secondary/70" />
            <div className="mt-3 h-7 w-32 animate-pulse rounded bg-secondary" />
            <div className="mt-2 h-3 w-20 animate-pulse rounded bg-app-bg" />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-3 rounded-card border border-border bg-card p-card">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-4">
          <div className="h-4 w-28 animate-pulse rounded bg-secondary/70" />
          <div className="h-4 flex-1 animate-pulse rounded bg-app-bg" />
          <div className="h-4 w-24 animate-pulse rounded bg-secondary/50" />
        </div>
      ))}
    </div>
  );
}

// 8. EmptyState
export function EmptyState({ title = 'No records found', description, action, icon: Icon = Inbox }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-dashed border-border bg-card px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-secondary/70 text-primary">
        <Icon className="h-6 w-6" />
      </div>
      <h3 className="mt-4 text-[15px] font-semibold text-ink">{title}</h3>
      {description && <p className="mt-1 max-w-md text-[13px] text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

// 9. ErrorState
export function ErrorState({ title = 'Could not load data', message, onRetry }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-card border border-danger/25 bg-[#fef2f2] px-6 py-10 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-full bg-danger/10 text-danger">
        <AlertCircle className="h-5 w-5" />
      </div>
      <h3 className="mt-3 text-[15px] font-semibold text-ink">{title}</h3>
      {message && <p className="mt-1 max-w-md text-[13px] text-muted">{message}</p>}
      {onRetry && (
        <Button variant="outline" size="sm" icon={RefreshCw} onClick={onRetry} className="mt-4">
          Retry
        </Button>
      )}
    </div>
  );
}

// 10. FileUpload
export function FileUpload({
  label = 'Upload Document',
  accept = '.pdf,.png,.jpg,.jpeg,.webp',
  onFileSelect,
  uploading = false,
  helperText = 'PDF, PNG, JPG, or WEBP up to 5 MB',
}) {
  const inputRef = useRef(null);
  return (
    <div className="w-full">
      {label && <p className="mb-1.5 text-[13px] font-medium text-ink">{label}</p>}
      <button
        type="button"
        disabled={uploading}
        onClick={() => inputRef.current?.click()}
        className="flex w-full items-center justify-center gap-2 rounded-btn border border-dashed border-primary/50 bg-app-bg px-4 py-3 text-[13px] font-medium text-primary hover:bg-secondary/40 disabled:opacity-50"
      >
        {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
        <span>{uploading ? 'Uploading...' : 'Choose file to upload'}</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file && onFileSelect) onFileSelect(file);
          e.target.value = '';
        }}
      />
      {helperText && <p className="mt-1 text-[12px] text-muted">{helperText}</p>}
    </div>
  );
}
