import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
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
import { extractErrorMessage, formatDateIST, formatINR, formatINRPrecise, safeIsoFromDateInput, todayIstIso } from '../../utils/format.js';

function addMonthsToDateStr(dateStr, months) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const m = Number.parseInt(months, 10);
  if (!Number.isFinite(m) || m <= 0) return '';
  const [y, mo, d] = dateStr.split('-').map(Number);
  const targetMonthIndex = mo - 1 + m;
  const targetYear = y + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(d, daysInTargetMonth);
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

const getInitialLoanForm = () => ({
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

const getInitialPayForm = () => ({ paymentMethod: 'BANK_TRANSFER', paymentRef: '', paidAt: todayIstIso() });

export default function LoansPage() {
  const { id: routeLoanId } = useParams();
  const toast = useToast();
  const qc = useQueryClient();
  const autoOpenedLoanIdRef = useRef(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [payInst, setPayInst] = useState(null);
  const [payForm, setPayForm] = useState(getInitialPayForm);

  const [form, setForm] = useState(getInitialLoanForm);

  const closeCreateModal = () => {
    setCreateOpen(false);
    setForm(getInitialLoanForm());
  };

  const closePayModal = () => {
    setPayInst(null);
    setPayForm(getInitialPayForm());
  };

  const query = useQuery({
    queryKey: ['loans'],
    queryFn: () => unwrap(api.get('/finance/loans')),
  });

  const createMut = useMutation({
    mutationFn: (payload) => unwrap(api.post('/finance/loans', payload)),
    onSuccess: () => {
      toast.success('Loan created with principal/interest EMI schedule');
      closeCreateModal();
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['all-emis'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const payMut = useMutation({
    mutationFn: ({ loanId, installmentId, payload }) =>
      unwrap(api.post(`/finance/loans/${loanId}/installments/${installmentId}/pay`, payload)),
    onSuccess: (res) => {
      toast.success('EMI paid — interest expensed, principal reduced liability');
      closePayModal();
      setSelectedLoan(res.loan);
      qc.invalidateQueries({ queryKey: ['loans'] });
      qc.invalidateQueries({ queryKey: ['all-emis'] });
      qc.invalidateQueries({ queryKey: ['expenses'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['accountant-dashboard'] });
      qc.invalidateQueries({ queryKey: ['owner-summary'] });
      qc.invalidateQueries({ queryKey: ['reconciliation'] });
      qc.invalidateQueries({ queryKey: ['equipment-performance'] });
      qc.invalidateQueries({ queryKey: ['seasonal-comparison'] });
    },
    onError: (err) => toast.error(extractErrorMessage(err)),
  });

  const loans = query.data?.items || [];

  useEffect(() => {
    if (!routeLoanId) {
      autoOpenedLoanIdRef.current = null;
      return;
    }
    if (loans.length > 0 && autoOpenedLoanIdRef.current !== routeLoanId) {
      const match = loans.find((l) => l.id === routeLoanId);
      if (match) {
        setSelectedLoan(match);
        autoOpenedLoanIdRef.current = routeLoanId;
      }
    }
  }, [routeLoanId, loans]);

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
        subtitle={
          selectedLoan
            ? `${selectedLoan.lenderName} · ${Number(selectedLoan.annualInterestRate)}% p.a. · ${selectedLoan.tenureMonths} months · Ends ${formatDateIST(
                selectedLoan.installments?.length
                  ? selectedLoan.installments[selectedLoan.installments.length - 1].dueDate
                  : addMonthsToDateStr(
                      String(selectedLoan.startDate || '').slice(0, 10),
                      selectedLoan.tenureMonths
                    )
              )}`
            : ''
        }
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
        onClose={closeCreateModal}
        title="Add Equipment Loan"
        description="Generates an exact monthly amortization schedule splitting principal and interest."
        size="lg"
        footer={
          <>
            <Button variant="outline" onClick={closeCreateModal} disabled={createMut.isPending}>Cancel</Button>
            <Button
              icon={Landmark}
              loading={createMut.isPending}
              onClick={() => {
                const startDateIso = safeIsoFromDateInput(form.startDate);
                const firstDueDateIso = safeIsoFromDateInput(form.firstDueDate);
                if (!startDateIso || !firstDueDateIso) {
                  toast.error('Please select valid start and first EMI due dates');
                  return;
                }
                createMut.mutate({
                  ...form,
                  principalAmount: Number(form.principalAmount),
                  annualInterestRate: Number(form.annualInterestRate),
                  tenureMonths: Number(form.tenureMonths),
                  startDate: startDateIso,
                  firstDueDate: firstDueDateIso,
                });
              }}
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
          <Input label="Tenure (Months)" type="number" min="1" required value={form.tenureMonths} onChange={(e) => setForm({ ...form, tenureMonths: e.target.value })} />
          <Input label="Start Date" type="date" required value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          <Input
            label="End Date (Auto-calculated)"
            type="date"
            disabled
            value={addMonthsToDateStr(form.startDate, form.tenureMonths)}
            helperText="Automatically calculated from Start Date + Tenure (Months)"
          />
          <Input label="First EMI Due Date" type="date" required value={form.firstDueDate} onChange={(e) => setForm({ ...form, firstDueDate: e.target.value })} />
        </div>
      </Modal>

      {/* Pay EMI Modal */}
      <Modal
        open={Boolean(payInst)}
        onClose={closePayModal}
        title={`Pay EMI #${payInst?.installmentNumber || ''}`}
        description={
          payInst
            ? `Principal ${formatINRPrecise(payInst.principalComponent)} reduces loan liability (NOT expense). Interest ${formatINRPrecise(payInst.interestComponent)} records as LOAN_INTEREST operating expense.`
            : ''
        }
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={closePayModal} disabled={payMut.isPending}>Cancel</Button>
            <Button
              loading={payMut.isPending}
              onClick={() => {
                const paidAtIso = safeIsoFromDateInput(payForm.paidAt);
                if (!paidAtIso) {
                  toast.error('Please select a valid payment date');
                  return;
                }
                payMut.mutate({
                  loanId: selectedLoan.id,
                  installmentId: payInst.id,
                  payload: { ...payForm, paidAt: paidAtIso },
                });
              }}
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
