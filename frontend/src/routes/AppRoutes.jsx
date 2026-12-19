import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { getDefaultHomeForUser, hasPermission } from '../config/navigation.js';
import { AppLayout, EmptyState, LoadingSkeleton } from '../components/shared/index.js';

import LoginPage from '../pages/auth/LoginPage.jsx';
import AdminDashboardPage from '../pages/admin/AdminDashboardPage.jsx';
import UsersPage from '../pages/admin/UsersPage.jsx';
import RolesPage from '../pages/admin/RolesPage.jsx';
import SettingsPage from '../pages/admin/SettingsPage.jsx';
import AuditLogsPage from '../pages/admin/AuditLogsPage.jsx';

import FinanceDashboardPage from '../pages/finance/FinanceDashboardPage.jsx';
import InvoicesPage from '../pages/finance/InvoicesPage.jsx';
import InvoiceDetailPage from '../pages/finance/InvoiceDetailPage.jsx';
import PaymentsPage from '../pages/finance/PaymentsPage.jsx';
import KhataPage from '../pages/finance/KhataPage.jsx';
import ReceivablesPage from '../pages/finance/ReceivablesPage.jsx';
import ExpensesPage from '../pages/finance/ExpensesPage.jsx';
import PayrollPage from '../pages/finance/PayrollPage.jsx';
import LoansPage from '../pages/finance/LoansPage.jsx';
import SubsidiesPage from '../pages/finance/SubsidiesPage.jsx';
import DepositsPage from '../pages/finance/DepositsPage.jsx';

import ReportsPage from '../pages/reports/ReportsPage.jsx';
import NotificationsPage from '../pages/notifications/NotificationsPage.jsx';

function ProtectedShell({ permissions, children }) {
  const { user, loading, isAuthenticated } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-app-bg p-8">
        <LoadingSkeleton rows={4} variant="cards" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }

  if (permissions && !hasPermission(user, permissions)) {
    return (
      <AppLayout>
        <EmptyState
          icon={ShieldAlert}
          title="Access Restricted"
          description="Your account role does not have permission to view this page. Backend APIs also enforce this restriction."
        />
      </AppLayout>
    );
  }

  return <AppLayout>{children}</AppLayout>;
}

function RootRedirect() {
  const { user, loading, isAuthenticated } = useAuth();
  if (loading) return null;
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <Navigate to={getDefaultHomeForUser(user)} replace />;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/" element={<RootRedirect />} />

      {/* Owner & Admin */}
      <Route
        path="/admin/dashboard"
        element={
          <ProtectedShell permissions={['admin:dashboard:read']}>
            <AdminDashboardPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/users"
        element={
          <ProtectedShell permissions={['admin:users:read']}>
            <UsersPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/roles"
        element={
          <ProtectedShell permissions={['admin:roles:read']}>
            <RolesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/settings"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <SettingsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/audit-logs"
        element={
          <ProtectedShell permissions={['admin:audit:read']}>
            <AuditLogsPage />
          </ProtectedShell>
        }
      />

      {/* Finance & Accounting */}
      <Route
        path="/finance/dashboard"
        element={
          <ProtectedShell permissions={['finance:dashboard:read']}>
            <FinanceDashboardPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/invoices"
        element={
          <ProtectedShell permissions={['finance:invoices:read']}>
            <InvoicesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/invoices/:id"
        element={
          <ProtectedShell permissions={['finance:invoices:read']}>
            <InvoiceDetailPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/payments"
        element={
          <ProtectedShell permissions={['finance:payments:read']}>
            <PaymentsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/khata"
        element={
          <ProtectedShell permissions={['finance:khata:read']}>
            <KhataPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/receivables"
        element={
          <ProtectedShell permissions={['finance:khata:read']}>
            <ReceivablesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/expenses"
        element={
          <ProtectedShell permissions={['finance:expenses:read']}>
            <ExpensesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/payroll"
        element={
          <ProtectedShell permissions={['finance:payroll:read']}>
            <PayrollPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/loans"
        element={
          <ProtectedShell permissions={['finance:loans:read']}>
            <LoansPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/subsidies"
        element={
          <ProtectedShell permissions={['finance:subsidies:read']}>
            <SubsidiesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/deposits"
        element={
          <ProtectedShell permissions={['finance:deposits:read']}>
            <DepositsPage />
          </ProtectedShell>
        }
      />

      {/* Reports & Notifications */}
      <Route
        path="/reports"
        element={
          <ProtectedShell permissions={['reports:read']}>
            <ReportsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/notifications"
        element={
          <ProtectedShell permissions={['notifications:read']}>
            <NotificationsPage />
          </ProtectedShell>
        }
      />

      <Route path="*" element={<RootRedirect />} />
    </Routes>
  );
}
