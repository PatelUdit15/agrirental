import { Prisma } from '@prisma/client';
import { Errors } from './AppError.js';

export const ZERO = new Prisma.Decimal(0);
export const HUNDRED = new Prisma.Decimal(100);
const HighPrecDecimal = Prisma.Decimal.clone({ precision: 40 });
const TINY_RATE_THRESHOLD = new HighPrecDecimal('1e-12');

export function toDecimal(value, fallback = '0') {
  if (value === null || value === undefined || value === '') {
    return new Prisma.Decimal(fallback);
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw Errors.badRequest('Numeric value must be finite', 'INVALID_NUMERIC_VALUE');
  }
  let dec;
  if (value instanceof Prisma.Decimal) {
    dec = value;
  } else {
    try {
      dec = new Prisma.Decimal(String(value).trim());
    } catch {
      throw Errors.badRequest(`Invalid numeric value: ${String(value)}`, 'INVALID_NUMERIC_VALUE');
    }
  }
  if (!dec.isFinite()) {
    throw Errors.badRequest('Numeric value must be finite', 'INVALID_NUMERIC_VALUE');
  }
  return dec;
}

function assertFiniteDecimal(dec) {
  if (!dec.isFinite() || !Number.isFinite(Number(dec.toString()))) {
    throw Errors.badRequest('Numeric value must be finite', 'INVALID_NUMERIC_VALUE');
  }
  return dec;
}

export function roundMoney(value) {
  return assertFiniteDecimal(toDecimal(value)).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export function roundQty(value) {
  return assertFiniteDecimal(toDecimal(value)).toDecimalPlaces(3, Prisma.Decimal.ROUND_HALF_UP);
}

export function roundPercent(value) {
  return assertFiniteDecimal(toDecimal(value)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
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
 * Computes amortized monthly EMI schedule splitting principal and interest strictly
 * using high-precision Decimal math (no IEEE-754 Math.pow cancellation).
 * Guarantees final installment clears exact remaining principal to 0.00.
 */
export function buildEmiSchedule({ principalAmount, annualInterestRate, tenureMonths, firstDueDate }) {
  const P = roundMoney(principalAmount);
  if (P.lt(ZERO)) {
    throw Errors.unprocessable('Principal amount cannot be negative', 'INVALID_PRINCIPAL');
  }

  const n = Number(tenureMonths);
  if (!Number.isInteger(n) || n <= 0) {
    throw Errors.unprocessable('Tenure months must be a positive integer', 'INVALID_TENURE');
  }

  const annualRate = toDecimal(annualInterestRate);
  if (annualRate.lt(ZERO)) {
    throw Errors.unprocessable('Annual interest rate cannot be negative', 'INVALID_INTEREST_RATE');
  }

  const start = new Date(firstDueDate);
  if (Number.isNaN(start.getTime())) {
    throw Errors.badRequest('Invalid firstDueDate for EMI schedule', 'INVALID_FIRST_DUE_DATE');
  }

  const monthlyRateHP = new HighPrecDecimal(annualRate.toString()).div(12).div(100);
  const monthlyRate = annualRate.div(12).div(100);
  const pHP = new HighPrecDecimal(P.toString());

  let emiHP;
  if (monthlyRateHP.isZero() || monthlyRateHP.lt(TINY_RATE_THRESHOLD)) {
    emiHP = pHP.div(n);
  } else {
    // Standard EMI formula: P * r * (1+r)^n / ((1+r)^n - 1) using 40-digit Decimal precision
    const onePlusR = new HighPrecDecimal(1).plus(monthlyRateHP);
    const factor = onePlusR.pow(n);
    const denom = factor.minus(1);
    emiHP = denom.isZero() ? pHP.div(n) : pHP.mul(monthlyRateHP).mul(factor).div(denom);
  }

  if (!emiHP.isFinite()) {
    throw Errors.unprocessable('Unable to compute finite EMI amount for the supplied loan terms', 'INVALID_EMI_CALCULATION');
  }

  const emi = roundMoney(emiHP.toFixed(10));

  let balance = P;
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
      if (principal.lt(ZERO)) {
        principal = ZERO;
      }
      if (principal.gt(balance)) {
        principal = roundMoney(balance);
      }
      totalEmi = roundMoney(principal.plus(interest));
    }

    const openingPrincipal = roundMoney(balance);
    balance = roundMoney(balance.minus(principal));
    if (balance.lt(ZERO)) balance = ZERO;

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
