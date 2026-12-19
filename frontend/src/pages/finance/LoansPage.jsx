import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Landmark, CheckCircle2 } from 'lucide-react';
import { api, unwrap } from '../../services/api.js';
import { useToast } from '../../context/ToastContext.jsx';
import {
  PageHeader,
  Button,
  DataTable,
  Drawer,
  Modal,
  Input,
  Select,
  StatusBadge,
  ErrorState,
  LoadingSkeleton,
} from '../../components/shared/index.js';
import { extractErrorMessage, formatDateIST, formatINR, formatINRPrecise, todayIstIso } from '../../utils/format.js';

export default function LoansPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [payInst, setPayInst] = useState(null);
  const [payForm, setPayForm] = useState({ paymentMethod: 'BANK_TRANSFER', paymentRef: '', paidAt: todayIstIso() });

  const [form, setForm] = useState({
    lenderName: '',
    accountRef: '',
    equipmentCodeSnapshot: '',
    equipmentNameSnapshot: '',
    principalAmount: '',
    annualInterestRate: '9.5',
    tenureMonths: '12',
    startDate: todayIstIso(),
    firstDueDate: todayIstIso(),
  });

  const query = useQuery({
    queryKey: ['loans'],
    queryFn: () => unwrap(api.get('/finance/loans')),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/loans', payload)),
    onSuccess: () => {
      toast.success('Loan created with principal/interest EMI schedule');
      setCreateOpen(false);
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const payMut = useMutation({
    mutationFn: ({ loanId, installmentId, payload }) =>
      unwrap(api.post(`/finance/loans/${loanId}/installments/${installmentId}/pay`, payload)),
    onSuccess: (res) => {
      toast.success('EMI paid — interest expensed, principal reduced liability');
      setPayInst(null);
      setSelectedLoan(res.loan);
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const loans = query.data?.items || [];

  return (
    <div>
      <PageHeader
        title="Loans & EMI Management"
        subtitle="Amortized tractor/harvester loans — principal repayment is strictly separated from interest operating expense"
        actions={
          <Button icon={Plus} onClick={() => setCreateOpen(true)}>
            Add Equipment Loan
          </Button>
        }
      />

      {query.isLoading && <LoadingSkeleton rows={5} />}
      {query.isError && <ErrorState message={extractErrorMessage(query.error)} onRetry={() => query.refetch()} />}

      {!query.isLoading && !query.isError && (
        <DataTable
          data={loans}
          onRowClick={(loan) => setSelectedLoan(loan)}
          emptyTitle="No equipment loans tracked yet"
          emptyDescription="Add a tractor or harvester loan to generate its monthly EMI schedule."
          columns={[
            { key: 'loanNumber', label: 'Loan #' },
            { key: 'lenderName', label: 'Lender' },
            { key: 'equipmentNameSnapshot', label: 'Financed Equipment' },
            { key: 'principalAmount', label: 'Principal', align: 'right', render: (r) => formatINR(r.principalAmount) },
            { key: 'annualInterestRate', label: 'Rate', align: 'right', render: (r) => `${Number(r.annualInterestRate)}%` },
            { key: 'emiAmount', label: 'EMI / mo', align: 'right', render: (r) => formatINR(r.emiAmount) },
            { key: 'outstandingPrincipal', label: 'Outstanding', align: 'right', render: (r) => formatINR(r.outstandingPrincipal) },
            { key: 'overdueCount', label: 'Overdue EMIs', align: 'center', render: (r) => r.overdueCount > 0 ? <StatusBadge status="OVERDUE" label={`${r.overdueCount} Overdue`} /> : '0' },
            { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          ]}
        />
      )}

      {/* Loan Schedule Drawer */}
      <Drawer
        open={Boolean(selectedLoan)}
        onClose={() => setSelectedLoan(null)}
        title={selectedLoan ? `${selectedLoan.loanNumber} — ${selectedLoan.equipmentNameSnapshot}` : 'EMI Schedule'}
        subtitle={selectedLoan ? `${selectedLoan.lenderName} · ${Number(selectedLoan.annualInterestRate)}% p.a. · ${selectedLoan.tenureMonths} months` : ''}
        widthClass="max-w-4xl"
      >
        {selectedLoan && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 rounded-card border border-border bg-app-bg p-4 text-[13px]">
              <div>
                <p className="text-muted">Principal Paid (Liability ↓)</p>
                <p className="text-[16px] font-semibold text-ink">{formatINRPrecise(selectedLoan.totalPrincipalPaid)}</p>
              </div>
              <div>
                <p className="text-muted">Interest Paid (Operating Exp.)</p>
                <p className="text-[16px] font-semibold text-warning">{formatINRPrecise(selectedLoan.totalInterestPaid)}</p>
              </div>
              <div>
                <p className="text-muted">Outstanding Principal</p>
                <p className="text-[16px] font-semibold text-primary">{formatINRPrecise(selectedLoan.outstandingPrincipal)}</p>
              </div>
            </div>

            <DataTable
              data={selectedLoan.installments || []}
              columns={[
                { key: 'installmentNumber', label: '#' },
                { key: 'dueDate', label: 'Due Date', render: (r) => formatDateIST(r.dueDate) },
                { key: 'principalComponent', label: 'Principal', align: 'right', render: (r) => formatINRPrecise(r.principalComponent) },
                { key: 'interestComponent', label: 'Interest', align: 'right', render: (r) => formatINRPrecise(r.interestComponent) },
                { key: 'totalEmi', label: 'Total EMI', align: 'right', render: (r) => formatINRPrecise(r.totalEmi) },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge status={r.effectiveStatus || r.status} /> },
                {
                  key: 'actions',
                  label: '',
                  align: 'right',
                  render: (inst) =>
                    inst.status !== 'PAID' ? (
                      <Button
                        size="sm"
                        icon={CheckCircle2}
                        onClick={() => {
                          setPayInst(inst);
                          setPayForm({ paymentMethod: 'BANK_TRANSFER', paymentRef: '', paidAt: todayIstIso() });
                        }}
                      >
                        Pay EMI
                      </Button>
                    ) : null,
                },
              ]}
            />
          </div>
        )}
      </Drawer>

      {/* Create Loan Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Equipment Loan"
        description="Generates an exact monthly amortization schedule splitting principal and interest."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              icon={Landmark}
              loading={createMut.isPending}
              onClick={() =>
                createMut.mutate({
                  ...form,
                  principalAmount: Number(form.principalAmount),
                  annualInterestRate: Number(form.annualInterestRate),
                  tenureMonths: Number(form.tenureMonths),
                  startDate: new Date(form.startDate).toISOString(),
                  firstDueDate: new Date(form.firstDueDate).toISOString(),
                })
              }
            >
              Create Loan & Schedule
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input label="Lender / Bank Name" required value={form.lenderName} onChange={(e) => setForm({ ...form, lenderName: e.target.value })} />
          <Input label="Account Reference" value={form.accountRef} onChange={(e) => setForm({ ...form, accountRef: e.target.value })} />
          <Input label="Equipment Code" placeholder="TR-001" value={form.equipmentCodeSnapshot} onChange={(e) => setForm({ ...form, equipmentCodeSnapshot: e.target.value })} />
          <Input label="Equipment Name" required placeholder="John Deere Tractor" value={form.equipmentNameSnapshot} onChange={(e) => setForm({ ...form, equipmentNameSnapshot: e.target.value })} />
          <Input label="Principal Amount (₹)" type="number" required value={form.principalAmount} onChange={(e) => setForm({ ...form, principalAmount: e.target.value })} />
          <Input label="Annual Interest Rate (%)" type="number" step="0.1" required value={form.annualInterestRate} onChange={(e) => setForm({ ...form, annualInterestRate: e.target.value })} />
          <Input label="Tenure (Months)" type="number" required value={form.tenureMonths} onChange={(e) => setForm({ ...form, tenureMonths: e.target.value })} />
          <Input label="Start Date" type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          <Input label="First EMI Due Date" type="date" required value={form.firstDueDate} onChange={(e) => setForm({ ...form, firstDueDate: e.target.value })} />
        </div>
      </Modal>

      {/* Pay EMI Modal */}
      <Modal
        open={Boolean(payInst)}
        onClose={() => setPayInst(null)}
        title={`Pay EMI #${payInst?.installmentNumber || ''}`}
        description={
          payInst
            ? `Principal ${formatINRPrecise(payInst.principalComponent)} reduces loan liability (NOT expense). Interest ${formatINRPrecise(payInst.interestComponent)} records as LOAN_INTEREST operating expense.`
            : ''
        }
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setPayInst(null)}>Cancel</Button>
            <Button
              loading={payMut.isPending}
              onClick={() =>
                payMut.mutate({
                  loanId: selectedLoan.id,
                  installmentId: payInst.id,
                  payload: { ...payForm, paidAt: new Date(payForm.paidAt).toISOString() },
                })
              }
            >
              Confirm Payment
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Select
            label="Payment Method"
            value={payForm.paymentMethod}
            onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
            options={['BANK_TRANSFER', 'UPI', 'CASH'].map((m) => ({ value: m, label: m.replace(/_/g, ' ') }))}
          />
          <Input label="Payment Reference" required value={payForm.paymentRef} onChange={(e) => setPayForm({ ...payForm, paymentRef: e.target.value })} />
          <Input label="Paid Date" type="date" required value={payForm.paidAt} onChange={(e) => setPayForm({ ...payForm, paidAt: e.target.value })} />
        </div>
      </Modal>
    </div>
  );
}
