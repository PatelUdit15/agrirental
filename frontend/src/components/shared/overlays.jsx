import React, { useEffect } from 'react';
import { X, CheckCircle2, AlertTriangle, AlertCircle, Info } from 'lucide-react';
import { Button } from './primitives.jsx';

// 15. Modal
export function Modal({ open, onClose, title, description, children, footer, size = 'md' }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const widths = {
    sm: 'max-w-md',
    md: 'max-w-xl',
    lg: 'max-w-3xl',
    xl: 'max-w-5xl',
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="fixed inset-0 bg-ink/40" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className={`relative z-10 flex max-h-[90vh] w-full flex-col rounded-card border border-border bg-card shadow-lg ${
          widths[size] || widths.md
        }`}
      >
        <div className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-btn p-1 text-muted hover:bg-app-bg hover:text-ink"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

// 16. Drawer
export function Drawer({ open, onClose, title, subtitle, children, widthClass = 'max-w-2xl' }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end print-drawer-overlay">
      <div className="fixed inset-0 bg-ink/40 print-drawer-backdrop" onClick={onClose} />
      <div className={`relative z-10 flex h-full w-full flex-col bg-card shadow-xl print-drawer-panel ${widthClass}`}>
        <div className="flex items-start justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-btn p-1 text-muted hover:bg-app-bg hover:text-ink no-print"
            aria-label="Close drawer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 print-drawer-body">{children}</div>
      </div>
    </div>
  );
}

// 17. ConfirmDialog
export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title = 'Confirm action',
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  variant = 'danger',
  loading = false,
  children,
}) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button variant={variant === 'danger' ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {message && <p className="text-[14px] text-muted">{message}</p>}
      {children && <div className="mt-3">{children}</div>}
    </Modal>
  );
}

// 18. Toast
const TOAST_STYLES = {
  success: { icon: CheckCircle2, cls: 'border-success/30 bg-card text-ink', iconCls: 'text-success' },
  warning: { icon: AlertTriangle, cls: 'border-warning/30 bg-card text-ink', iconCls: 'text-warning' },
  danger: { icon: AlertCircle, cls: 'border-danger/30 bg-card text-ink', iconCls: 'text-danger' },
  info: { icon: Info, cls: 'border-info/30 bg-card text-ink', iconCls: 'text-info' },
};

export function Toast({ title, message, variant = 'info', onDismiss }) {
  const style = TOAST_STYLES[variant] || TOAST_STYLES.info;
  const Icon = style.icon;
  return (
    <div className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-card border p-3.5 shadow-md ${style.cls}`}>
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${style.iconCls}`} />
      <div className="min-w-0 flex-1">
        {title && <p className="text-[13px] font-semibold text-ink">{title}</p>}
        <p className="text-[13px] text-muted">{message}</p>
      </div>
      {onDismiss && (
        <button type="button" onClick={onDismiss} className="rounded p-0.5 text-muted hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function ToastContainer({ toasts = [], onDismiss }) {
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex flex-col gap-2">
      {toasts.map((t) => (
        <Toast
          key={t.id}
          title={t.title}
          message={t.message}
          variant={t.variant}
          onDismiss={() => onDismiss?.(t.id)}
        />
      ))}
    </div>
  );
}
