import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  Textarea,
  LoadingSkeleton,
  ErrorState,
  StatusBadge,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST } from '../../utils/format.js';

export default function SettingsPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [drafts, setDrafts] = useState({});

  const query = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => unwrap(api.get('/admin/settings')),
  });

  const saveMut = useMutation({
    mutationFn: ({ key, value }) => unwrap(api.put(`/admin/settings/${key}`, { value })),
    onSuccess: (_res, vars) => {
      toast.success(`Setting "${vars.key}" saved & audited`);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[vars.key];
        return next;
      });
      qc.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const handleSave = (item) => {
    const raw = drafts[item.key];
    try {
      const parsed = JSON.parse(raw);
      saveMut.mutate({ key: item.key, value: parsed });
    } catch {
      toast.error(`Invalid JSON for "${item.key}". Fix syntax before saving.`);
    }
  };

  return (
    <div>
      <PageHeader
        title="System Settings"
        subtitle="Configurable tax rules, baseline service rates, multi-machine revenue allocation policy, payroll, subsidy, and season settings"
      />

      {query.isLoading && <LoadingSkeleton rows={6} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      <div className="space-y-4">
        {(query.data?.items || []).map((item) => {
          const isDirty = drafts[item.key] !== undefined;
          const displayText = isDirty ? drafts[item.key] : JSON.stringify(item.value, null, 2);
          return (
            <div key={item.key} className="rounded-card border border-border bg-card p-card">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-[15px] font-semibold font-mono text-ink">{item.key}</h3>
                    <StatusBadge status="INFO" label={item.category} tone="info" />
                  </div>
                  <p className="mt-0.5 text-[13px] text-muted">{item.description}</p>
                  <p className="mt-0.5 text-[11px] text-muted">
                    Last updated: {formatDateTimeIST(item.updatedAt)}
                  </p>
                </div>
                <Button
                  size="sm"
                  icon={Save}
                  disabled={!isDirty}
                  loading={saveMut.isPending && saveMut.variables?.key === item.key}
                  onClick={() => handleSave(item)}
                >
                  Save Setting
                </Button>
              </div>
              <Textarea
                rows={Math.min(12, Math.max(4, displayText.split('\n').length + 1))}
                value={displayText}
                onChange={(e) => setDrafts((prev) => ({ ...prev, [item.key]: e.target.value }))}
                className="font-mono text-[12px]"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
