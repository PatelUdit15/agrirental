import React from 'react';
import { NavLink } from 'react-router-dom';

const TABS = [
  { key: 'overview', label: 'Details', suffix: '' },
  { key: 'inspection', label: 'Inspection', suffix: '/inspection' },
  { key: 'execute', label: 'Execute', suffix: '/execute' },
  { key: 'verification', label: 'Verify', suffix: '/verification' },
  { key: 'history', label: 'Timeline', suffix: '/history' },
];

export function OperatorJobNav({ jobId }) {
  return (
    <div className="mb-4 -mx-1 overflow-x-auto pb-1">
      <div className="flex min-w-max items-center gap-1.5 px-1">
        {TABS.map((tab) => (
          <NavLink
            key={tab.key}
            to={`/operator/jobs/${jobId}${tab.suffix}`}
            end={tab.suffix === ''}
            className={({ isActive }) =>
              `inline-flex min-h-[44px] items-center rounded-btn border px-3.5 text-[13px] font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'border-primary bg-primary text-white'
                  : 'border-border bg-card text-ink hover:bg-secondary/50'
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </div>
    </div>
  );
}
