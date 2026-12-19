import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AppLayout } from './adapters/shared-ui/index.js';
import {
  BookingManagerDashboardPage,
  FarmersPage,
  FarmerDetailPage,
  VillagesPage,
  FieldsPage,
  FarmerGroupsPage,
} from './modules/booking-fleet/pages/BookingManagerPages.jsx';
import {
  InquiriesPage,
  InquiryDetailPage,
  RentalServicesPage,
  GroupBookingsPage,
} from './modules/booking-fleet/pages/InquiryAndServicePages.jsx';
import {
  BookingsListPage,
  CreateBookingPage,
  BookingDetailPage,
} from './modules/booking-fleet/pages/BookingPages.jsx';
import {
  FleetManagerDashboardPage,
  ScheduleCalendarPage,
  WaitlistPage,
  OperatorsPage,
  OperatorLeavesPage,
  TravelTimesPage,
  ReschedulingPage,
  FollowUpBookingsPage,
} from './modules/booking-fleet/pages/FleetManagerPages.jsx';

export default function App() {
  return (
    <AppLayout>
      <Routes>
        <Route path="/" element={<Navigate to="/booking-manager/dashboard" replace />} />
        {/* Booking Manager Routes */}
        <Route path="/booking-manager/dashboard" element={<BookingManagerDashboardPage />} />
        <Route path="/farmers" element={<FarmersPage />} />
        <Route path="/farmers/:id" element={<FarmerDetailPage />} />
        <Route path="/villages" element={<VillagesPage />} />
        <Route path="/fields" element={<FieldsPage />} />
        <Route path="/farmer-groups" element={<FarmerGroupsPage />} />
        <Route path="/inquiries" element={<InquiriesPage />} />
        <Route path="/inquiries/:id" element={<InquiryDetailPage />} />
        <Route path="/bookings" element={<BookingsListPage />} />
        <Route path="/bookings/create" element={<CreateBookingPage />} />
        <Route path="/bookings/:id" element={<BookingDetailPage />} />
        <Route path="/group-bookings" element={<GroupBookingsPage />} />
        <Route path="/rental-services" element={<RentalServicesPage />} />

        {/* Fleet Manager Routes */}
        <Route path="/fleet-manager/dashboard" element={<FleetManagerDashboardPage />} />
        <Route path="/schedule" element={<ScheduleCalendarPage />} />
        <Route path="/waitlist" element={<WaitlistPage />} />
        <Route path="/operators" element={<OperatorsPage />} />
        <Route path="/operator-leaves" element={<OperatorLeavesPage />} />
        <Route path="/travel-times" element={<TravelTimesPage />} />
        <Route path="/rescheduling" element={<ReschedulingPage />} />
        <Route path="/follow-up-bookings" element={<FollowUpBookingsPage />} />

        <Route path="*" element={<Navigate to="/booking-manager/dashboard" replace />} />
      </Routes>
    </AppLayout>
  );
}

