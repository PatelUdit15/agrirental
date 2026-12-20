import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { getDefaultHomeForUser, hasPermission, hasRole } from '../config/navigation.js';
import { AppLayout, EmptyState, LoadingSkeleton } from '../components/shared/index.js';

import LoginPage from '../pages/auth/LoginPage.jsx';
import AdminDashboardPage from '../pages/admin/AdminDashboardPage.jsx';
import AnalyticsPage from '../pages/admin/AnalyticsPage.jsx';
import EquipmentPerformancePage from '../pages/admin/EquipmentPerformancePage.jsx';
import SeasonalReportsPage from '../pages/admin/SeasonalReportsPage.jsx';
import VillagesPage from '../pages/admin/VillagesPage.jsx';
import AreaConversionsPage from '../pages/admin/AreaConversionsPage.jsx';
import CropsSeasonsPage from '../pages/admin/CropsSeasonsPage.jsx';
import EquipmentCategoriesPage from '../pages/admin/EquipmentCategoriesPage.jsx';
import RentalPricingPage from '../pages/admin/RentalPricingPage.jsx';
import GroupPricingPage from '../pages/admin/GroupPricingPage.jsx';
import UsersPage from '../pages/admin/UsersPage.jsx';
import RolesPage from '../pages/admin/RolesPage.jsx';
import AuditLogsPage from '../pages/admin/AuditLogsPage.jsx';

import FinanceDashboardPage from '../pages/finance/FinanceDashboardPage.jsx';
import InvoicesPage from '../pages/finance/InvoicesPage.jsx';
import InvoiceDetailPage from '../pages/finance/InvoiceDetailPage.jsx';
import PaymentsPage from '../pages/finance/PaymentsPage.jsx';
import KhataPage from '../pages/finance/KhataPage.jsx';
import FarmerStatementPage from '../pages/finance/FarmerStatementPage.jsx';
import ReceivablesPage from '../pages/finance/ReceivablesPage.jsx';
import ExpensesPage from '../pages/finance/ExpensesPage.jsx';
import PayrollPage from '../pages/finance/PayrollPage.jsx';
import LoansPage from '../pages/finance/LoansPage.jsx';
import EmiSchedulePage from '../pages/finance/EmiSchedulePage.jsx';
import SubsidiesPage from '../pages/finance/SubsidiesPage.jsx';
import DepositsPage from '../pages/finance/DepositsPage.jsx';
import RefundsPage from '../pages/finance/RefundsPage.jsx';
import ReconciliationPage from '../pages/finance/ReconciliationPage.jsx';

import ReportsPage from '../pages/reports/ReportsPage.jsx';
import NotificationsPage from '../pages/notifications/NotificationsPage.jsx';
import ProfilePage from '../pages/shared/ProfilePage.jsx';

import OperatorDashboardPage from '../pages/operator/OperatorDashboardPage.jsx';
import OperatorJobsPage from '../pages/operator/OperatorJobsPage.jsx';
import OperatorJobDetailPage from '../pages/operator/OperatorJobDetailPage.jsx';
import OmnichannelDashboardPage from '../pages/booking/OmnichannelDashboardPage.jsx';
import GroupBulkBookingPage from '../pages/booking/GroupBulkBookingPage.jsx';
import BookingSchedulerPage from '../pages/booking/BookingSchedulerPage.jsx';
import BookingInvoicePage from '../pages/booking/BookingInvoicePage.jsx';
import FarmerDashboardPage from '../pages/farmer/FarmerDashboardPage.jsx';
import FarmerFieldsPage from '../pages/farmer/FarmerFieldsPage.jsx';
import FarmerBookEquipmentPage from '../pages/farmer/FarmerBookEquipmentPage.jsx';
import FarmerBookingsPage from '../pages/farmer/FarmerBookingsPage.jsx';
import FarmerWorkVerificationPage from '../pages/farmer/FarmerWorkVerificationPage.jsx';
import FarmerToolsPage from '../pages/farmer/FarmerToolsPage.jsx';
import FarmerFinancePage from '../pages/farmer/FarmerFinancePage.jsx';
import FarmerStrawReaperPage from '../pages/farmer/FarmerStrawReaperPage.jsx';
import FarmerNotificationsPage from '../pages/farmer/FarmerNotificationsPage.jsx';
import FleetDashboardPage from '../pages/fleet/FleetDashboardPage.jsx';
import FleetMachinesPage from '../pages/fleet/FleetMachinesPage.jsx';
import FleetOperatorsPage from '../pages/fleet/FleetOperatorsPage.jsx';
import FleetSchedulerPage from '../pages/fleet/FleetSchedulerPage.jsx';
import FleetCalendarPage from '../pages/fleet/FleetCalendarPage.jsx';
import FleetDisruptionsPage from '../pages/fleet/FleetDisruptionsPage.jsx';
import FleetAnalyticsPage from '../pages/fleet/FleetAnalyticsPage.jsx';
import OperatorJobExecutePage from '../pages/operator/OperatorJobExecutePage.jsx';
import OperatorJobVerificationPage from '../pages/operator/OperatorJobVerificationPage.jsx';
import OperatorHistoryPage from '../pages/operator/OperatorHistoryPage.jsx';
import OperatorProfilePage from '../pages/operator/OperatorProfilePage.jsx';
import OperatorJobInspectionPage from '../pages/operator/OperatorJobInspectionPage.jsx';
import OperatorJobHistoryPage from '../pages/operator/OperatorJobHistoryPage.jsx';
import OperatorWorkHoursPage from '../pages/operator/OperatorWorkHoursPage.jsx';
import OperatorNotificationsPage from '../pages/operator/OperatorNotificationsPage.jsx';

import InventoryDashboardPage from '../pages/inventory/InventoryDashboardPage.jsx';
import {
  EquipmentListPage,
  EquipmentDetailPage,
  EquipmentTypesPage,
  EquipmentCompatibilityPage,
} from '../pages/inventory/EquipmentPages.jsx';
import {
  PortableToolsPage,
  ToolRentalsPage,
  ToolCheckoutPage,
  ToolReturnPage,
  OverdueToolsPage,
  ToolDepositsPage,
} from '../pages/inventory/ToolsPages.jsx';
import {
  FuelLogsPage,
  SparePartsPage,
  StockMovementsPage,
  SuppliersPage,
  PurchaseOrdersPage,
} from '../pages/inventory/InventoryPages.jsx';
import { SeasonalReadinessPage, InventoryReportsPage } from '../pages/inventory/SeasonalReadinessAndReportsPages.jsx';
import CommunicationInboxPage from '../pages/booking/CommunicationInboxPage.jsx';
import BookingDashboardPage from '../pages/booking/BookingDashboardPage.jsx';
import InquiriesPage from '../pages/booking/InquiriesPage.jsx';
import { FarmersPage, FieldsPage } from '../pages/booking/FarmersAndFieldsPages.jsx';
import IndividualBookingWizardPage from '../pages/booking/IndividualBookingWizardPage.jsx';
import BulkBookingPage from '../pages/booking/BulkBookingPage.jsx';
import SchedulingCalendarPage from '../pages/booking/SchedulingCalendarPage.jsx';
import { WeatherPage, ReadinessPage } from '../pages/booking/ReadinessAndWeatherPages.jsx';
import { FairQueuePage, BookingsListPage, BookingReportsPage } from '../pages/booking/BookingsAndQueuePages.jsx';
import {
  MechanicDashboardPage,
  MaintenanceSchedulesPage,
  MaintenanceHistoryPage,
  BreakdownsPage,
  RepairsListPage,
  RepairDetailPage,
} from '../pages/mechanic/MechanicPages.jsx';

function ProtectedShell({ permissions, roles, children }) {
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

  if ((permissions && !hasPermission(user, permissions)) || (roles && !hasRole(user, roles))) {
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
        path="/admin/permissions"
        element={
          <ProtectedShell permissions={['admin:roles:read']}>
            <RolesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/analytics"
        element={
          <ProtectedShell permissions={['admin:dashboard:read']}>
            <AnalyticsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/equipment-performance"
        element={
          <ProtectedShell permissions={['reports:read']}>
            <EquipmentPerformancePage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/seasonal-reports"
        element={
          <ProtectedShell permissions={['reports:read']}>
            <SeasonalReportsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/villages"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <VillagesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/area-conversions"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <AreaConversionsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/crops-seasons"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <CropsSeasonsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/equipment-categories"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <EquipmentCategoriesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/rental-pricing"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <RentalPricingPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/admin/group-pricing"
        element={
          <ProtectedShell permissions={['admin:settings:read']}>
            <GroupPricingPage />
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

      {/* Omnichannel Onboarding & Intake (moved off /booking/dashboard so Command Center renders there) */}
      <Route
        path="/booking/omnichannel"
        element={
          <ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}>
            <OmnichannelDashboardPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/booking/group-bulk"
        element={
          <ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}>
            <GroupBulkBookingPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/booking/scheduler"
        element={
          <ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}>
            <BookingSchedulerPage />
          </ProtectedShell>
        }
      />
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
        path="/finance/khata/:farmerId"
        element={
          <ProtectedShell permissions={['finance:khata:read']}>
            <FarmerStatementPage />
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
        path="/finance/loans/:id"
        element={
          <ProtectedShell permissions={['finance:loans:read']}>
            <LoansPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/emi"
        element={
          <ProtectedShell permissions={['finance:loans:read']}>
            <EmiSchedulePage />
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
      <Route
        path="/finance/refunds"
        element={
          <ProtectedShell permissions={['finance:deposits:read']}>
            <RefundsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/reconciliation"
        element={
          <ProtectedShell permissions={['finance:dashboard:read']}>
            <ReconciliationPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/finance/reports"
        element={
          <ProtectedShell permissions={['reports:read']}>
            <ReportsPage />
          </ProtectedShell>
        }
      />

      {/* Reports, Notifications & Profile */}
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
      <Route
        path="/profile"
        element={
          <ProtectedShell>
            <ProfilePage />
          </ProtectedShell>
        }
      />

      {/* Machine Operator Portal (Ritesh) */}
      <Route
        path="/operator/dashboard"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorDashboardPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/jobs"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorJobsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/jobs/:id"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorJobDetailPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/jobs/:id/inspection"
        element={
          <ProtectedShell permissions={['operator:jobs:execute']}>
            <OperatorJobInspectionPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/jobs/:id/execute"
        element={
          <ProtectedShell permissions={['operator:jobs:execute']}>
            <OperatorJobExecutePage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/jobs/:id/measurements"
        element={<Navigate to="../execute?step=finish" relative="path" replace />}
      />
      <Route
        path="/operator/jobs/:id/downtime"
        element={<Navigate to="../execute?step=pause" relative="path" replace />}
      />
      <Route
        path="/operator/jobs/:id/verification"
        element={
          <ProtectedShell roles={['OPERATOR', 'FLEET_MANAGER', 'SUPER_ADMIN']}>
            <OperatorJobVerificationPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/jobs/:id/fuel"
        element={<Navigate to="../execute?step=pause&reason=FUEL_REFILL" relative="path" replace />}
      />
      <Route
        path="/operator/jobs/:id/breakdown"
        element={<Navigate to="../execute?step=pause&reason=EQUIPMENT_BREAKDOWN" relative="path" replace />}
      />
      <Route
        path="/operator/jobs/:id/history"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorJobHistoryPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/history"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorHistoryPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/work-hours"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorWorkHoursPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/notifications"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorNotificationsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/operator/profile"
        element={
          <ProtectedShell permissions={['operator:jobs:read']}>
            <OperatorProfilePage />
          </ProtectedShell>
        }
      />

      {/* Booking Manager & Operations Command Center */}
      <Route path="/booking/dashboard" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><BookingDashboardPage /></ProtectedShell>} />
      <Route path="/booking/inquiries" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><InquiriesPage /></ProtectedShell>} />
      <Route path="/booking/new" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><IndividualBookingWizardPage /></ProtectedShell>} />
      <Route path="/booking/bulk" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><BulkBookingPage /></ProtectedShell>} />
      <Route path="/booking/farmers" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><FarmersPage /></ProtectedShell>} />
      <Route path="/booking/fields" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><FieldsPage /></ProtectedShell>} />
      <Route path="/booking/calendar" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><SchedulingCalendarPage /></ProtectedShell>} />
      <Route path="/booking/weather" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><WeatherPage /></ProtectedShell>} />
      <Route path="/booking/readiness" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER', 'INVENTORY_MANAGER']}><ReadinessPage /></ProtectedShell>} />
      <Route path="/booking/queue" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><FairQueuePage /></ProtectedShell>} />
      <Route path="/booking/list" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><BookingsListPage /></ProtectedShell>} />
      <Route path="/booking/reports" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER']}><BookingReportsPage /></ProtectedShell>} />

      {/* Rohit — Inventory Manager & Mechanic (All 22 Required Routes) */}
      <Route path="/booking/bookings/:bookingId/invoice" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER', 'ACCOUNTANT']}><BookingInvoicePage /></ProtectedShell>} />
      <Route path="/booking/communications" element={<ProtectedShell roles={['SUPER_ADMIN', 'BOOKING_MANAGER', 'FLEET_MANAGER', 'INVENTORY_MANAGER']}><CommunicationInboxPage /></ProtectedShell>} />
      <Route path="/inventory/dashboard" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><InventoryDashboardPage /></ProtectedShell>} />
      <Route path="/equipment" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><EquipmentListPage /></ProtectedShell>} />
      <Route path="/equipment/:id" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><EquipmentDetailPage /></ProtectedShell>} />
      <Route path="/equipment-types" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><EquipmentTypesPage /></ProtectedShell>} />
      <Route path="/equipment-compatibility" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><EquipmentCompatibilityPage /></ProtectedShell>} />
      <Route path="/tools" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><PortableToolsPage /></ProtectedShell>} />
      <Route path="/tool-rentals" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><ToolRentalsPage /></ProtectedShell>} />
      <Route path="/tool-rentals/checkout" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><ToolCheckoutPage /></ProtectedShell>} />
      <Route path="/tool-rentals/:id/return" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><ToolReturnPage /></ProtectedShell>} />
      <Route path="/tool-rentals/overdue" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><OverdueToolsPage /></ProtectedShell>} />
      <Route path="/tool-deposits" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'ACCOUNTANT']}><ToolDepositsPage /></ProtectedShell>} />
      <Route path="/fuel-logs" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><FuelLogsPage /></ProtectedShell>} />
      <Route path="/maintenance" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><MaintenanceSchedulesPage /></ProtectedShell>} />
      <Route path="/maintenance/history" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><MaintenanceHistoryPage /></ProtectedShell>} />
      <Route path="/breakdowns" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><BreakdownsPage /></ProtectedShell>} />
      <Route path="/spare-parts" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><SparePartsPage /></ProtectedShell>} />
      <Route path="/stock-movements" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><StockMovementsPage /></ProtectedShell>} />
      <Route path="/suppliers" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><SuppliersPage /></ProtectedShell>} />
      <Route path="/purchase-orders" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER']}><PurchaseOrdersPage /></ProtectedShell>} />
      <Route path="/seasonal-readiness" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><SeasonalReadinessPage /></ProtectedShell>} />
      <Route path="/inventory/reports" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><InventoryReportsPage /></ProtectedShell>} />
      <Route path="/mechanic/dashboard" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><MechanicDashboardPage /></ProtectedShell>} />
      <Route path="/mechanic/repairs" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><RepairsListPage /></ProtectedShell>} />
      <Route path="/mechanic/repairs/:id" element={<ProtectedShell roles={['SUPER_ADMIN', 'INVENTORY_MANAGER', 'FLEET_MANAGER', 'MECHANIC']}><RepairDetailPage /></ProtectedShell>} />

      {/* Farmer Self-Service Portal (Multi-language Hindi / Gujarati / English) */}
      <Route path="/farmer/dashboard" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerDashboardPage /></ProtectedShell>} />
      <Route path="/farmer/fields" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerFieldsPage /></ProtectedShell>} />
      <Route path="/farmer/book" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerBookEquipmentPage /></ProtectedShell>} />
      <Route path="/farmer/bookings" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerBookingsPage /></ProtectedShell>} />
      <Route path="/farmer/verifications" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerWorkVerificationPage /></ProtectedShell>} />
      <Route path="/farmer/tools" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerToolsPage /></ProtectedShell>} />
      <Route path="/farmer/finance" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerFinancePage /></ProtectedShell>} />
      <Route path="/farmer/straw-reaper" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerStrawReaperPage /></ProtectedShell>} />
      <Route path="/farmer/notifications" element={<ProtectedShell roles={['FARMER', 'SUPER_ADMIN']}><FarmerNotificationsPage /></ProtectedShell>} />

      {/* Fleet Manager — Intelligent Fleet Management & Scheduling */}
      <Route path="/fleet/dashboard" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetDashboardPage /></ProtectedShell>} />
      <Route path="/fleet/machines" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetMachinesPage /></ProtectedShell>} />
      <Route path="/fleet/operators" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetOperatorsPage /></ProtectedShell>} />
      <Route path="/fleet/scheduler" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetSchedulerPage /></ProtectedShell>} />
      <Route path="/fleet/calendar" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetCalendarPage /></ProtectedShell>} />
      <Route path="/fleet/disruptions" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetDisruptionsPage /></ProtectedShell>} />
      <Route path="/fleet/analytics" element={<ProtectedShell roles={['FLEET_MANAGER', 'BOOKING_MANAGER', 'SUPER_ADMIN']}><FleetAnalyticsPage /></ProtectedShell>} />

      <Route path="*" element={<RootRedirect />} />
    </Routes>
  );
}
