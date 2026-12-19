import { Prisma } from '@prisma/client';

export const ZERO = new Prisma.Decimal(0);
export const HUNDRED = new Prisma.Decimal(100);

export function toDecimal(value, fallback = '0') {
  if (value === null || value === undefined || value === '') {
    return new Prisma.Decimal(fallback);
  }
  if (value instanceof Prisma.Decimal) {
    return value;
  }
  return new Prisma.Decimal(String(value));
}

export function roundMoney(value) {
  return toDecimal(value).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function roundQty(value) {
  return toDecimal(value).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

export function roundPercent(value) {
  return toDecimal(value).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
}

export function moneyStr(value) {
  return roundMoney(value).toFixed(2);
}

export function moneyNum(value) {
  return Number(roundMoney(value).toFixed(2));
}

export function qtyNum(value) {
  return Number(roundQty(value).toFixed(3));
}

export function sumDecimals(values) {
  return values.reduce((acc, v) => acc.plus(toDecimal(v)), ZERO);
}

/**
 * Computes amortized monthly EMI schedule splitting principal and interest strictly.
 * Guarantees final installment clears exact remaining principal to 0.00.
 */
export function buildEmiSchedule({ principalAmount, annualInterestRate, tenureMonths, firstDueDate }) {
  const P = roundMoney(principalAmount);
  const n = Number(tenureMonths);
  const annualRate = toDecimal(annualInterestRate);
  const monthlyRate = annualRate.div(12).div(100);

  let emi;
  if (monthlyRate.isZero()) {
    emi = roundMoney(P.div(n));
  } else {
    // Standard EMI formula: P * r * (1+r)^n / ((1+r)^n - 1)
    const r = Number(monthlyRate.toString());
    const factor = Math.pow(1 + r, n);
    emi = roundMoney((Number(P.toString()) * r * factor) / (factor - 1));
  }

  let balance = P;
  const start = new Date(firstDueDate);
  const installments = [];

  for (let i = 1; i <= n; i += 1) {
    const dueDate = addMonthsUTC(start, i - 1);
    const interest = monthlyRate.isZero() ? ZERO : roundMoney(balance.mul(monthlyRate));
    let principal;
    let totalEmi;

    if (i === n) {
      principal = roundMoney(balance);
      totalEmi = roundMoney(principal.plus(interest));
    } else {
      principal = roundMoney(emi.minus(interest));
      if (principal.gt(balance)) {
        principal = roundMoney(balance);
      }
      totalEmi = roundMoney(principal.plus(interest));
    }

    const openingPrincipal = roundMoney(balance);
    balance = roundMoney(balance.minus(principal));
    if (balance.lt(0)) balance = ZERO;

    installments.push({
      installmentNumber: i,
      dueDate,
      openingPrincipal,
      principalComponent: principal,
      interestComponent: interest,
      totalEmi,
    });
  }

  return { emiAmount: emi, installments };
}

function addMonthsUTC(date, months) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const targetMonth = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(targetMonth);
  const maxDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, maxDay));
  return d;
}
