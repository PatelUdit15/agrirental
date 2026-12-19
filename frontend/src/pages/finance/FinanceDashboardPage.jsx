import React from 'react';
import AdminDashboardPage from '../admin/AdminDashboardPage.jsx';

export default function FinanceDashboardPage() {
  return (
    <AdminDashboardPage
      endpoint="/dashboard/finance"
      title="Finance Dashboard"
      subtitle="Accountant view of earned revenue, collections, operating surplus, receivables, payroll, EMIs, and subsidies"
    />
  );
}
