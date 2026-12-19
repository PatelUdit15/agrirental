import React, { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { Tractor, ShieldCheck, Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { getDefaultHomeForUser } from '../../config/navigation.js';
import { Button, Input } from '../../components/shared/index.js';
import { extractErrorMessage } from '../../utils/format.js';

export default function LoginPage() {
  const { isAuthenticated, user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  if (isAuthenticated) {
    return <Navigate to={getDefaultHomeForUser(user)} replace />;
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const signedInUser = await login(email, password);
      navigate(getDefaultHomeForUser(signedInUser), { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err, 'Invalid email or password'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-app-bg">
      {/* Left Brand Panel */}
      <div className="hidden w-[44%] flex-col justify-between bg-sidebar p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-btn bg-primary">
            <Tractor className="h-6 w-6 text-white" />
          </div>
          <div>
            <h1 className="text-[20px] font-semibold tracking-tight text-white">Dharti ERP</h1>
            <p className="text-[12px] text-white/70">Dharti Agri Rentals · Indore</p>
          </div>
        </div>

        <div className="max-w-md space-y-4">
          <h2 className="text-[28px] font-semibold leading-snug text-white">
            From the first farmer inquiry to the final payment after harvest.
          </h2>
          <p className="text-[14px] leading-relaxed text-white/75">
            Centralized platform for fleet operations, bookings, field execution, maintenance, billing, Digital Khata, payroll, and owner analytics across 40+ villages.
          </p>
          <div className="grid grid-cols-2 gap-3 pt-4">
            <div className="rounded-card border border-white/10 bg-white/5 p-3.5">
              <ShieldCheck className="h-5 w-5 text-secondary" />
              <p className="mt-2 text-[13px] font-medium text-white">Unified RBAC</p>
              <p className="text-[12px] text-white/65">One login for staff &amp; farmers</p>
            </div>
            <div className="rounded-card border border-white/10 bg-white/5 p-3.5">
              <Lock className="h-5 w-5 text-secondary" />
              <p className="mt-2 text-[13px] font-medium text-white">Token Security</p>
              <p className="text-[12px] text-white/65">Rotating refresh tokens & audit log</p>
            </div>
          </div>
        </div>

        <p className="text-[12px] text-white/50">
          Dharti Agri Rentals ERP · Timezone: Asia/Kolkata
        </p>
      </div>

      {/* Right Sign-In Form */}
      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-md rounded-card border border-border bg-card p-8">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-btn bg-sidebar">
              <Tractor className="h-5 w-5 text-white" />
            </div>
            <div>
              <p className="text-[16px] font-semibold text-ink">Dharti ERP</p>
              <p className="text-[11px] text-muted">Dharti Agri Rentals</p>
            </div>
          </div>

          <h2 className="text-[22px] font-semibold text-ink">Sign in to Dharti ERP</h2>
          <p className="mt-1 text-[13px] text-muted">
            Enter your staff credentials. Your workspace adjusts automatically based on your assigned role.
          </p>

          {error && (
            <div className="mt-4 rounded-btn border border-danger/30 bg-[#fef2f2] px-3.5 py-2.5 text-[13px] text-danger">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            <Input
              label="Email Address"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="name@dhartierp.local"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            <Input
              label="Password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <Button type="submit" loading={submitting} className="w-full">
              Sign In
            </Button>
          </form>

          <p className="mt-6 text-center text-[12px] text-muted">
            All roles (Super Admin, Accountant, Booking, Fleet, Operator, Inventory, Mechanic) sign in here.
          </p>
        </div>
      </div>
    </div>
  );
}
