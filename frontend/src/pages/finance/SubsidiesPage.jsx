import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, BadgePercent, CheckCircle2, Wallet } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  StatCard,
  Button,
  DataTable,
  Modal,
  Input,
  Select,
  Textarea,
  StatusBadge,
  FileUpload,
  ErrorState,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

const getInitialCreateForm = () => ({
  schemeName: 'Harvester Capital Subsidy Claim',
  equipmentCodeSnapshot: 'CH-002',
  equipmentNameSnapshot: 'Combine Harvester',
  purchaseAmount: '',
  eligiblePurchaseAmount: '',
  subsidyPercentage: '40',
  applicationDate: todayIstIso(),
  governmentRef: '',
  remarks: '',
});

const getInitialStatusForm = () => ({
  status: 'SUBMITTED',
  governmentRef: '',
  approvedAmount: '',
  receivedAmount: '',
  receivedDate: todayIstIso(),
  remarks: '',
});

const NEXT_STATUS_OPTIONS = {
  DRAFT: ['SUBMITTED', 'REJECTED'],
  SUBMITTED: ['UNDER_REVIEW', 'UNDER_VERIFICATION', 'APPROVED', 'REJECTED'],
  UNDER_VERIFICATION: ['UNDER_REVIEW', 'APPROVED', 'REJECTED'],
  UNDER_REVIEW: ['APPROVED', 'REJECTED'],
  APPROVED: ['PARTIALLY_RECEIVED', 'RECEIVED', 'REJECTED'],
  PARTIALLY_RECEIVED: ['PARTIALLY_RECEIVED', 'RECEIVED'],
  REJECTED: ['DRAFT'],
  RECEIVED: [],
};

export default function SubsidiesPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusForm, setStatusForm] = useState(getInitialStatusForm);
  const [form, setForm] = useState(getInitialCreateForm);

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm(getInitialCreateForm());
  };

  const closeStatusModal = () => {
    setStatusTarget(null);
    setStatusForm(getInitialStatusForm());
  };

  const invalidateSubsidies = () => {
    qc.invalidateQueries({ queryKey: ['subsidies'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
    qc.invalidateQueries({ queryKey: ['owner-summary'] });
    qc.invalidateQueries({ queryKey: ['reconciliation'] });
  };

  const query = useQuery({
    queryKey: ['subsidies'],
    queryFn: () => unwrap(api.get('/finance/subsidies')),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/subsidies', payload)),
    onSuccess: () => {
      toast.success('Subsidy claim saved (expected amount excluded from collected cash)');
      closeCreateModal();
      invalidateSubsidies();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, payload }) => unwrap(api.patch(`/finance/subsidies/${id}/status`, payload)),
    onSuccess: () => {
      toast.success('Subsidy claim status updated');
      closeStatusModal();
      invalidateSubsidies();
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const uploadDoc = async (claimId, file) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      const updated = await unwrap(
        api.post(`/finance/subsidies/${claimId}/documents`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
      );
      if (updated) {
        setStatusTarget((prev) => (prev && prev.id === claimId ? { ...prev, ...updated } : prev));
      }
      toast.success('Supporting document uploaded');
      qc.invalidateQueries({ queryKey: ['subsidies'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  };

  const summary = query.data?.summary || {};

  return (
    <div>
      <PageHeader
        title="Subsidy Claims"
        subtitle="Track government equipment subsidies (default configurable 40%). Expected subsidies are never treated as money received."
        actions={
          <Button icon={Plus} onClick={() => setCreateOpen(true)}>
            New Subsidy Claim
          </Button>
        }
      />

      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard
          title="Expected Subsidy (Pipeline)"
          value={formatINR(summary.expectedTotal)}
          subtitle="NOT counted as cash collected"
          icon={BadgePercent}
          tone="warning"
        />
        <StatCard
          title="Approved Subsidy"
          value={formatINR(summary.approvedTotal)}
          subtitle="Awaiting disbursement / received"
          icon={CheckCircle2}
          tone="info"
        />
        <StatCard
          title="Received Subsidy (Actual)"
          value={formatINR(summary.receivedTotal)}
          subtitle="Posted to cash flow transactions"
          icon={Wallet}
          tone="success"
        />
      </div>

      {query.isError ? (
        <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />
      ) : (
        <DataTable
          loading={query.isLoading}
          data={query.data?.items || []}
          emptyTitle="No subsidy claims created yet"
          emptyDescription="Add the new harvester subsidy claim to track verification, approval, and actual receipt."
          columns={[
            { key: 'claimNumber', label: 'Claim #' },
            { key: 'equipmentNameSnapshot', label: 'Equipment' },
            { key: 'eligiblePurchaseAmount', label: 'Eligible Cost', align: 'right', render: (r) => formatINR(r.eligiblePurchaseAmount) },
            { key: 'subsidyPercentage', label: 'Rate', align: 'right', render: (r) => `${Number(r.subsidyPercentage)}%` },
            { key: 'expectedSubsidyAmount', label: 'Expected', align: 'right', render: (r) => formatINR(r.expectedSubsidyAmount) },
            { key: 'receivedAmount', label: 'Received', align: 'right', render: (r) => formatINR(r.receivedAmount) },
            { key: 'pendingAmount', label: 'Pending', align: 'right', render: (r) => formatINR(r.pendingAmount) },
            { key: 'applicationDate', label: 'Applied', render: (r) => formatDateIST(r.applicationDate) },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
            {
              key: 'actions',
              label: 'Update',
              align: 'right',
              render: (r) =>
                NEXT_STATUS_OPTIONS[r.status]?.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setStatusTarget(r);
                      setStatusForm({
                        status: NEXT_STATUS_OPTIONS[r.status][0],
                        governmentRef: r.governmentRef || '',
                        approvedAmount: r.approvedAmount || r.expectedSubsidyAmount,
                        receivedAmount: r.approvedAmount || r.expectedSubsidyAmount,
                        receivedDate: todayIstIso(),
                        remarks: '',
                      });
                    }}
                  >
                    Manage
                  </Button>
                ) : (
                  <StatusBadge status="RECEIVED" label="Completed" />
                ),
            },
          ]}
        />
      )}

      {/* Create Claim Modal */}
      <Modal
        open={createOpen}
        onClose={closeCreateModal}
        title="New Subsidy Claim"
        description="Percentage is configurable; actual eligibility rules must be verified against current government policy before production."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={closeCreateModal} disabled={createMut.isPending}>Cancel</Button>
            <Button
              loading={createMut.isPending}
              onClick={() => {
                const applicationDateIso = safeIsoFromDateInput(form.applicationDate);
                if (!applicationDateIso) {
                  toast.error('Please select a valid application date');
                  return;
                }
                createMut.mutate({
                  ...form,
                  purchaseAmount: Number(form.purchaseAmount),
                  eligiblePurchaseAmount: Number(form.eligiblePurchaseAmount),
                  subsidyPercentage: Number(form.subsidyPercentage),
                  applicationDate: applicationDateIso,
                });
              }}
            >
              Create Claim
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Scheme Name" required value={form.schemeName} onChange={(e) => setForm({ ...form, schemeName: e.target.value })} />
          <Input label="Government Ref (Optional)" value={form.governmentRef} onChange={(e) => setForm({ ...form, governmentRef: e.target.value })} />
          <Input label="Equipment Code" value={form.equipmentCodeSnapshot} onChange={(e) => setForm({ ...form, equipmentCodeSnapshot: e.target.value })} />
          <Input label="Equipment Name" required value={form.equipmentNameSnapshot} onChange={(e) => setForm({ ...form, equipmentNameSnapshot: e.target.value })} />
          <Input label="Total Purchase Amount (₹)" type="number" required value={form.purchaseAmount} onChange={(e) => setForm({ ...form, purchaseAmount: e.target.value })} />
          <Input label="Eligible Amount (₹)" type="number" required value={form.eligiblePurchaseAmount} onChange={(e) => setForm({ ...form, eligiblePurchaseAmount: e.target.value })} />
          <Input label="Subsidy Percentage (%)" type="number" step="0.5" required value={form.subsidyPercentage} onChange={(e) => setForm({ ...form, subsidyPercentage: e.target.value })} />
          <Input label="Application Date" type="date" required value={form.applicationDate} onChange={(e) => setForm({ ...form, applicationDate: e.target.value })} />
          <div className="sm:col-span-2">
            <Textarea label="Remarks" rows={2} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
          </div>
        </div>
      </Modal>

      {/* Update Status & Upload Doc Modal */}
      <Modal
        open={Boolean(statusTarget)}
        onClose={closeStatusModal}
        title={`Manage Claim ${statusTarget?.claimNumber || ''}`}
        description={`Current status: ${statusTarget?.status}. Supporting docs attached: ${Array.isArray(statusTarget?.supportingDocs) ? statusTarget.supportingDocs.length : 0}.`}
        size="md"
        footer={
          <>
            <Button variant="outline" onClick={closeStatusModal} disabled={statusMut.isPending}>Cancel</Button>
            <Button
              loading={statusMut.isPending}
              onClick={() => {
                const isReceipt = statusForm.status === 'RECEIVED' || statusForm.status === 'PARTIALLY_RECEIVED';
                let receivedDateIso = null;
                if (isReceipt) {
                  receivedDateIso = safeIsoFromDateInput(statusForm.receivedDate);
                  if (!receivedDateIso) {
                    toast.error('Please select a valid received date');
                    return;
                  }
                }
                statusMut.mutate({
                  id: statusTarget.id,
                  payload: {
                    status: statusForm.status,
                    governmentRef: statusForm.governmentRef || null,
                    approvedAmount: statusForm.approvedAmount ? Number(statusForm.approvedAmount) : null,
                    receivedAmount: isReceipt ? Number(statusForm.receivedAmount) : null,
                    receivedDate: receivedDateIso,
                    remarks: statusForm.remarks || null,
                  },
                });
              }}
            >
              Update Status
            </Button>
          </>
        }
      >
        {statusTarget && (
          <div className="space-y-4">
            <Select
              label="Next Lifecycle Status"
              value={statusForm.status}
              onChange={(e) => setStatusForm({ ...statusForm, status: e.target.value })}
              options={(NEXT_STATUS_OPTIONS[statusTarget.status] || []).map((s) => ({
                value: s,
                label: s.replace(/_/g, ' '),
              }))}
            />
            <Input
              label="Government Reference"
              value={statusForm.governmentRef}
              onChange={(e) => setStatusForm({ ...statusForm, governmentRef: e.target.value })}
            />
            {statusForm.status === 'APPROVED' && (
              <Input
                label="Approved Amount (₹)"
                type="number"
                value={statusForm.approvedAmount}
                onChange={(e) => setStatusForm({ ...statusForm, approvedAmount: e.target.value })}
              />
            )}
            {(statusForm.status === 'RECEIVED' || statusForm.status === 'PARTIALLY_RECEIVED') && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  label="Cumulative Received Amount (₹)"
                  type="number"
                  required
                  value={statusForm.receivedAmount}
                  onChange={(e) => setStatusForm({ ...statusForm, receivedAmount: e.target.value })}
                />
                <Input
                  label="Received Date"
                  type="date"
                  required
                  value={statusForm.receivedDate}
                  onChange={(e) => setStatusForm({ ...statusForm, receivedDate: e.target.value })}
                />
              </div>
            )}
            <FileUpload
              label="Attach Supporting Document"
              onFileSelect={(file) => uploadDoc(statusTarget.id, file)}
            />
            <Textarea
              label="Remarks"
              rows={2}
              value={statusForm.remarks}
              onChange={(e) => setStatusForm({ ...statusForm, remarks: e.target.value })}
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
