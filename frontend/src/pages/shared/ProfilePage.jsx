import React from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, StatusBadge } from '../../components/shared/index.js';
import { humanizeEnum } from '../../utils/format.js';

export default function ProfilePage() {
  const { user } = useAuth();

  return (
    <div>
      <PageHeader
        title="My Profile"
        subtitle="Your Dharti ERP staff identity, assigned role, and backend-enforced permissions"
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="rounded-card border border-border bg-card p-card lg:col-span-5 space-y-3">
          <div>
            <p className="text-[12px] text-muted">Full Name</p>
            <p className="text-[16px] font-semibold text-ink">{user?.name}</p>
          </div>
          <div>
            <p className="text-[12px] text-muted">Email</p>
            <p className="text-[14px] text-ink">{user?.email}</p>
          </div>
          <div>
            <p className="text-[12px] text-muted">Employee Code</p>
            <p className="font-mono text-[13px] text-ink">{user?.employeeCode}</p>
          </div>
          <div>
            <p className="text-[12px] text-muted">Role</p>
            <StatusBadge status="INFO" label={humanizeEnum(user?.role)} tone="info" />
          </div>
        </div>

        <div className="rounded-card border border-border bg-card p-card lg:col-span-7">
          <h3 className="mb-3 text-[15px] font-semibold text-ink">
            Active Permissions ({user?.permissions?.length || 0})
          </h3>
          <div className="flex flex-wrap gap-2">
            {(user?.permissions || []).map((p) => (
              <span key={p} className="rounded-full border border-border bg-app-bg px-2.5 py-1 font-mono text-[11px] text-ink">
                {p}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
