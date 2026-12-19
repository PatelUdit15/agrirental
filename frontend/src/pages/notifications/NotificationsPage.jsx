import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Send, Bell, MessageSquare } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { hasPermission } from '../../config/navigation.js';
import {
  PageHeader,
  StatCard,
  Button,
  FilterBar,
  SearchInput,
  Select,
  DataTable,
  Pagination,
  StatusBadge,
  Modal,
  Input,
  Textarea,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateTimeIST, humanizeKey } from '../../utils/format.js';

const INITIAL_FORM = {
  templateCode: 'BOOKING_CONFIRMED_HI',
  eventType: 'BOOKING_CONFIRMED',
  channel: 'WHATSAPP',
  language: 'hi',
  recipientType: 'FARMER',
  recipientName: '',
  recipientAddress: '',
  message: '',
};

function extractPlaceholders(...texts) {
  const keys = [];
  for (const txt of texts) {
    const matches = String(txt || '').match(/\{\{(\w+)\}\}/g) || [];
    for (const m of matches) {
      const k = m.replace(/[{}]/g, '');
      if (!keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}

function renderTemplatePreview(templateText, variables) {
  return String(templateText || '').replace(/\{\{(\w+)\}\}/g, (match, key) => {
    const val = variables[key];
    return val !== undefined && String(val).trim() !== '' ? String(val) : match;
  });
}

export default function NotificationsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const canSend = hasPermission(user, ['notifications:send']);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sendOpen, setSendOpen] = useState(false);

  const [form, setForm] = useState({ ...INITIAL_FORM });
  const [templateVars, setTemplateVars] = useState({});

  const resetSendModal = () => {
    setSendOpen(false);
    setForm({ ...INITIAL_FORM });
    setTemplateVars({});
  };

  const query = useQuery({
    queryKey: ['notifications', page, search, statusFilter],
    queryFn: () =>
      unwrap(
        api.get('/notifications', {
          params: { page, limit: 20, search: search || undefined, status: statusFilter || undefined },
        })
      ),
  });

  const templatesQuery = useQuery({
    queryKey: ['notification-templates'],
    queryFn: () => unwrap(api.get('/notifications/templates')),
  });

  const sendMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/notifications/send', payload)),
    onSuccess: (ntf) => {
      toast.info(
        ntf.status === 'SIMULATED'
          ? `Notification ${ntf.code} logged as SIMULATED (no live SMS/WhatsApp provider configured).`
          : `Notification ${ntf.code} status: ${ntf.status}`
      );
      resetSendModal();
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const markReadMut = useMutation({
    mutationFn: (id) => unwrap(api.patch(`/notifications/${id}/read`)),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const readAllMut = useMutation({
    mutationFn: () => unwrap(api.post('/notifications/read-all')),
    onSuccess: () => {
      toast.success('All notifications marked as read');
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const retryMut = useMutation({
    mutationFn: (id) => unwrap(api.post(`/notifications/${id}/retry`)),
    onSuccess: (ntf) => {
      toast.success(`Retried ${ntf.code}: ${ntf.status}`);
      qc.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const counts = query.data?.statusCounts || {};
  const unreadCount = query.data?.unreadCount || 0;
  const templates = templatesQuery.data?.items || [];

  const selectedTemplate = useMemo(
    () => templates.find((t) => t.code === form.templateCode) || null,
    [templates, form.templateCode]
  );

  const placeholders = useMemo(
    () => (selectedTemplate ? extractPlaceholders(selectedTemplate.bodyTemplate, selectedTemplate.subject) : []),
    [selectedTemplate]
  );

  const previewText = useMemo(
    () => (selectedTemplate ? renderTemplatePreview(selectedTemplate.bodyTemplate, templateVars) : ''),
    [selectedTemplate, templateVars]
  );

  const handleDispatch = () => {
    const customMsg = form.message.trim();
    if (!form.recipientName.trim()) {
      toast.error('Recipient name is required');
      return;
    }
    if (!customMsg && selectedTemplate) {
      const missing = placeholders.filter((k) => !String(templateVars[k] ?? '').trim());
      if (missing.length > 0) {
        toast.error(`Please fill template variable(s): ${missing.join(', ')}`);
        return;
      }
    }
    const cleanVars = {};
    for (const k of placeholders) {
      cleanVars[k] = String(templateVars[k] ?? '').trim();
    }
    sendMut.mutate({
      ...form,
      recipientName: form.recipientName.trim(),
      recipientAddress: form.recipientAddress.trim() || undefined,
      templateCode: customMsg ? undefined : form.templateCode,
      message: customMsg || undefined,
      variables: customMsg ? undefined : cleanVars,
    });
  };

  return (
    <div>
      <PageHeader
        title="Notifications & Templates"
        subtitle="Shared notification infrastructure for all modules. External SMS/WhatsApp channels honestly show SIMULATED until a live provider is connected."
        badge={unreadCount > 0 ? <StatusBadge status="PENDING" label={`${unreadCount} unread`} tone="warning" /> : null}
        actions={
          <>
            {unreadCount > 0 && (
              <Button variant="outline" loading={readAllMut.isPending} onClick={() => readAllMut.mutate()}>
                Mark All Read
              </Button>
            )}
            {canSend && (
              <Button icon={Send} onClick={() => setSendOpen(true)}>
                Send Notification
              </Button>
            )}
          </>
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-4 sm:grid-cols-5">
        <StatCard title="Queued" value={counts.QUEUED ?? 0} icon={Bell} tone="warning" />
        <StatCard title="Simulated" value={counts.SIMULATED ?? 0} icon={MessageSquare} tone="warning" />
        <StatCard title="Sent" value={counts.SENT ?? 0} tone="info" />
        <StatCard title="Delivered" value={counts.DELIVERED ?? 0} tone="success" />
        <StatCard title="Failed" value={counts.FAILED ?? 0} tone="danger" />
      </div>

      <FilterBar>
        <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder="Search recipient, code, message..." />
        <div className="w-44">
          <Select
            value={statusFilter}
            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
            placeholder="All Statuses"
            options={['QUEUED', 'SIMULATED', 'SENT', 'DELIVERED', 'FAILED'].map((s) => ({ value: s, label: s }))}
          />
        </div>
      </FilterBar>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <>
          <DataTable
            loading={query.isLoading}
            data={query.data?.items || []}
            emptyTitle="No notifications dispatched yet"
            emptyDescription="Trigger Hindi booking confirmations, breakdown alerts, tool reminders, or payment alerts."
            columns={[
              { key: 'code', label: 'Ref #' },
              { key: 'createdAt', label: 'Time (IST)', render: (r) => formatDateTimeIST(r.createdAt) },
              { key: 'eventType', label: 'Event' },
              { key: 'channel', label: 'Channel' },
              { key: 'language', label: 'Lang', render: (r) => r.language?.toUpperCase() || '—' },
              { key: 'recipientName', label: 'Recipient' },
              { key: 'message', label: 'Message Preview', render: (r) => <span className="block max-w-xs truncate">{r.message}</span> },
              { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              {
                key: 'actions',
                label: 'Actions',
                align: 'right',
                render: (r) => (
                  <div className="inline-flex gap-1.5">
                    {!r.isRead && (
                      <Button
                        variant="ghost"
                        size="sm"
                        loading={markReadMut.isPending && markReadMut.variables === r.id}
                        onClick={() => markReadMut.mutate(r.id)}
                      >
                        Mark Read
                      </Button>
                    )}
                    {r.status === 'FAILED' && (
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={retryMut.isPending && retryMut.variables === r.id}
                        onClick={() => retryMut.mutate(r.id)}
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                ),
              },
            ]}
          />
          <Pagination
            page={query.data?.pagination?.page || 1}
            totalPages={query.data?.pagination?.totalPages || 1}
            total={query.data?.pagination?.total || 0}
            limit={query.data?.pagination?.limit || 20}
            onPageChange={setPage}
          />
        </>
      )}

      {/* Templates Reference */}
      <div className="mt-6">
        <h2 className="mb-3 text-[15px] font-semibold text-ink">Reusable Hindi & English Templates</h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {templates.map((tpl) => (
            <div key={tpl.id} className="rounded-card border border-border bg-card p-4">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[13px] font-semibold text-ink">{tpl.code}</p>
                <div className="flex gap-1.5">
                  <StatusBadge status="INFO" label={tpl.channel} tone="info" />
                  <StatusBadge status="ACTIVE" label={tpl.language?.toUpperCase() || '—'} tone="success" />
                </div>
              </div>
              <p className="mt-2 whitespace-pre-line text-[13px] text-muted">{tpl.bodyTemplate}</p>
            </div>
          ))}
        </div>
      </div>

      <Modal
        open={sendOpen}
        onClose={resetSendModal}
        title="Trigger Shared Notification"
        description="Leave custom message blank to render the selected Hindi/English template."
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={resetSendModal} disabled={sendMut.isPending}>Cancel</Button>
            <Button
              icon={Send}
              loading={sendMut.isPending}
              onClick={handleDispatch}
            >
              Dispatch
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Template"
            value={form.templateCode}
            onChange={(e) => {
              const tpl = templates.find((t) => t.code === e.target.value);
              setForm({
                ...form,
                templateCode: e.target.value,
                eventType: tpl?.eventType || form.eventType,
                channel: tpl?.channel || form.channel,
                language: tpl?.language || form.language,
              });
              setTemplateVars({});
            }}
            options={templates.map((t) => ({ value: t.code, label: `${t.code} (${t.channel}/${t.language})` }))}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Channel"
              value={form.channel}
              onChange={(e) => setForm({ ...form, channel: e.target.value })}
              options={['WHATSAPP', 'SMS', 'EMAIL', 'IN_APP'].map((c) => ({ value: c, label: c }))}
            />
            <Select
              label="Recipient Type"
              value={form.recipientType}
              onChange={(e) => setForm({ ...form, recipientType: e.target.value })}
              options={['FARMER', 'OPERATOR', 'MECHANIC', 'STAFF'].map((r) => ({ value: r, label: r }))}
            />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input label="Recipient Name" required value={form.recipientName} onChange={(e) => setForm({ ...form, recipientName: e.target.value })} />
            <Input label="Phone / Email" value={form.recipientAddress} onChange={(e) => setForm({ ...form, recipientAddress: e.target.value })} />
          </div>
          {!form.message.trim() && selectedTemplate && (
            <div className="space-y-3 rounded-btn border border-border bg-app-bg p-3.5">
              {placeholders.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {placeholders.map((key) => (
                    <Input
                      key={key}
                      label={humanizeKey(key)}
                      required
                      placeholder={`{{${key}}}`}
                      value={templateVars[key] || ''}
                      onChange={(e) => setTemplateVars((prev) => ({ ...prev, [key]: e.target.value }))}
                    />
                  ))}
                </div>
              )}
              <div>
                <p className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-muted">Live Template Preview</p>
                <p className="whitespace-pre-line rounded-btn border border-border bg-card p-2.5 text-[13px] text-ink">
                  {previewText}
                </p>
              </div>
            </div>
          )}
          <Textarea
            label="Custom Message (Optional override)"
            rows={3}
            value={form.message}
            onChange={(e) => setForm({ ...form, message: e.target.value })}
          />
        </div>
      </Modal>
    </div>
  );
}
