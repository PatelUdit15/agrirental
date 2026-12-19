import React, { useState, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { Bell, LogOut, Menu, X, Tractor, KeyRound, Languages } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useLanguage } from '../../context/LanguageContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { api } from '../../services/api.js';
import { NAV_GROUPS, hasPermission, hasRole } from '../../config/navigation.js';
import { extractErrorMessage, humanizeEnum } from '../../utils/format.js';
import { Modal } from './overlays.jsx';
import { Button, Input } from './primitives.jsx';

// 11. Sidebar (256px desktop, #173F35)
export function Sidebar({ mobileOpen, onClose }) {
  const { user } = useAuth();
  const { t } = useLanguage();

  const content = (
    <div className="flex h-full w-sidebar flex-col bg-sidebar text-white">
      <div className="flex h-header items-center justify-between border-b border-white/10 px-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-btn bg-primary text-white">
            <Tractor className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[15px] font-semibold leading-tight text-white">Dharti ERP</p>
            <p className="text-[11px] text-white/65">Agri Rentals · Indore</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-white/70 hover:bg-white/10 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((group) => {
          if (group.hideForRoles && group.hideForRoles.includes(user?.role)) {
            return null;
          }
          const visibleItems = group.items.filter(
            (item) =>
              (!item.roles || hasRole(user, item.roles)) &&
              hasPermission(user, item.permissions)
          );
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.label}>
              <p className="mb-2 px-3 text-[11px] font-semibold uppercase tracking-wider text-white/50">
                {group.labelKey ? t(group.labelKey) : group.label}
              </p>
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end
                      onClick={onClose}
                      className={({ isActive }) =>
                        `flex items-center gap-3 rounded-btn px-3 py-2 text-[14px] font-medium transition-colors ${
                          isActive
                            ? 'bg-primary text-white'
                            : 'text-white/80 hover:bg-white/10 hover:text-white'
                        }`
                      }
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="truncate">{item.labelKey ? t(item.labelKey) : item.label}</span>
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-white/10 p-4">
        <NavLink
          to="/profile"
          onClick={onClose}
          className="block rounded-btn bg-white/5 p-3 transition-colors hover:bg-white/10"
        >
          <p className="truncate text-[13px] font-medium text-white">{user?.name || 'Staff User'}</p>
          <p className="mt-0.5 truncate text-[11px] text-white/65">{humanizeEnum(user?.role)}</p>
        </NavLink>
      </div>
    </div>
  );

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-30 hidden lg:block">{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/40" onClick={onClose} />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}

// 12. Header (64px)
export function Header({ onOpenMobileMenu, onOpenChangePassword }) {
  const { user, logout } = useAuth();
  const { lang, setLanguage } = useLanguage();
  const navigate = useNavigate();
  const [nowIst, setNowIst] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNowIst(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const liveClockText = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(nowIst);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <header className="sticky top-0 z-20 flex h-header items-center justify-between border-b border-border bg-card px-4 lg:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileMenu}
          className="rounded-btn p-2 text-ink hover:bg-app-bg lg:hidden"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="hidden sm:block">
          <p className="text-[13px] font-medium text-ink">Dharti Agri Rentals</p>
          <p className="text-[11px] text-muted">
            IST Live: <span className="font-medium tabular-nums text-ink">{liveClockText}</span>
          </p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {user?.role === 'FARMER' && (
          <div className="flex items-center rounded-btn border border-border bg-app-bg p-0.5 text-[11px] font-semibold">
            <Languages className="mx-1.5 h-3.5 w-3.5 text-primary hidden sm:inline" />
            {[
              { code: 'hi', label: 'हिन्दी' },
              { code: 'gu', label: 'ગુજરાતી' },
              { code: 'en', label: 'EN' },
            ].map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => setLanguage(opt.code)}
                className={`rounded-md px-2 py-1 transition-colors ${
                  lang === opt.code ? 'bg-primary text-white' : 'text-ink hover:bg-secondary/60'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => navigate(user?.role === 'FARMER' ? '/farmer/notifications' : '/notifications')}
          className="flex h-9 w-9 items-center justify-center rounded-btn border border-border bg-card text-ink hover:bg-app-bg"
          title="Notifications"
        >
          <Bell className="h-4 w-4" />
        </button>
        {onOpenChangePassword && (
          <button
            type="button"
            onClick={onOpenChangePassword}
            className="hidden h-9 items-center gap-1.5 rounded-btn border border-border bg-card px-3 text-[13px] font-medium text-ink hover:bg-app-bg sm:inline-flex"
            title="Change Password"
          >
            <KeyRound className="h-3.5 w-3.5" />
            <span>Password</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => navigate('/profile')}
          className="hidden border-l border-border pl-3 text-right transition-opacity hover:opacity-80 md:block"
          title="View My Profile"
        >
          <p className="text-[13px] font-medium text-ink leading-tight">{user?.name}</p>
          <p className="text-[11px] text-muted">{humanizeEnum(user?.role)}</p>
        </button>
        <button
          type="button"
          onClick={handleLogout}
          className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-border bg-card px-3 text-[13px] font-medium text-ink hover:border-danger/40 hover:bg-[#fef2f2] hover:text-danger"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Logout</span>
        </button>
      </div>
    </header>
  );
}

// 13. PageHeader (24px semibold heading)
export function PageHeader({ title, subtitle, actions, badge }) {
  return (
    <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[24px] font-semibold leading-8 tracking-tight text-ink">{title}</h1>
          {badge}
        </div>
        {subtitle && <p className="mt-1 text-[14px] text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
    </div>
  );
}

// 14. AppLayout
export function AppLayout({ children }) {
  const { user, logout } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [pwdSaving, setPwdSaving] = useState(false);

  const handlePasswordChange = async (e) => {
    e?.preventDefault?.();
    if (!pwdForm.currentPassword || !pwdForm.newPassword || !pwdForm.confirmPassword) {
      toast.error('Please fill in all password fields');
      return;
    }
    if (pwdForm.newPassword !== pwdForm.confirmPassword) {
      toast.error('New password and confirmation do not match');
      return;
    }
    setPwdSaving(true);
    try {
      await api.post('/auth/change-password', {
        currentPassword: pwdForm.currentPassword,
        newPassword: pwdForm.newPassword,
      });
      toast.success('Password updated. Please sign in again with your new password.');
      setPwdOpen(false);
      setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      await logout();
      navigate('/login');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setPwdSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-app-bg">
      <Sidebar mobileOpen={mobileOpen} onClose={() => setMobileOpen(false)} />
      <div className="lg:pl-sidebar">
        <Header
          onOpenMobileMenu={() => setMobileOpen(true)}
          onOpenChangePassword={() => {
            setPwdForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
            setPwdOpen(true);
          }}
        />
        {user?.mustChangePassword && (
          <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-btn border border-warning/40 bg-[#fef3c7] px-4 py-2.5 text-[13px] text-[#92400e] lg:mx-6 no-print">
            <span>You are using an initial or reset password. Please change it for account security.</span>
            <Button size="sm" variant="outline" onClick={() => setPwdOpen(true)}>
              Change Password
            </Button>
          </div>
        )}
        <main className="p-4 lg:p-6 print-area">{children}</main>
      </div>

      <Modal
        open={pwdOpen}
        onClose={() => setPwdOpen(false)}
        title="Change Password"
        description="All active sessions will be signed out after updating your password."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setPwdOpen(false)} disabled={pwdSaving}>
              Cancel
            </Button>
            <Button type="submit" form="change-password-form" loading={pwdSaving}>
              Update Password
            </Button>
          </>
        }
      >
        <form id="change-password-form" onSubmit={handlePasswordChange} className="space-y-4">
          <Input
            label="Current Password"
            type="password"
            required
            value={pwdForm.currentPassword}
            onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
          />
          <Input
            label="New Password"
            type="password"
            required
            helperText="Min 8 chars, include uppercase, lowercase, and a digit."
            value={pwdForm.newPassword}
            onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
          />
          <Input
            label="Confirm New Password"
            type="password"
            required
            value={pwdForm.confirmPassword}
            onChange={(e) => setPwdForm({ ...pwdForm, confirmPassword: e.target.value })}
          />
        </form>
      </Modal>
    </div>
  );
}
