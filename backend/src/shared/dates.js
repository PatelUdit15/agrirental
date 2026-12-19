import { Errors } from './AppError.js';
import { isValidDateString } from './validators.js';

// Asia/Kolkata is fixed UTC+05:30 with no daylight saving time.
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

export function getIstDateParts(date = new Date()) {
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth() + 1, // 1-12
    day: ist.getUTCDate(),
    dayOfWeek: ist.getUTCDay(), // 0=Sun..6=Sat
  };
}

export function istMidnightToUtc(year, month, day) {
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

export function parseIstDateStringToUtcStart(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return istMidnightToUtc(y, m, d);
}

export function parseIstDateStringToUtcEndExclusive(dateStr) {
  const start = parseIstDateStringToUtcStart(dateStr);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

/**
 * Resolves reporting period filters (`today`, `week`, `season`, `custom`) strictly in Asia/Kolkata,
 * returning UTC bounds `[startUtc, endUtc)` and human-readable IST date strings.
 */
export function resolveReportingPeriod({ period = 'season', startDate, endDate, seasonConfig } = {}, now = new Date()) {
  const p = String(period || 'season').toLowerCase();
  const parts = getIstDateParts(now);

  if (p === 'today') {
    const startUtc = istMidnightToUtc(parts.year, parts.month, parts.day);
    const endUtc = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
    return {
      period: 'today',
      label: 'Today',
      startUtc,
      endUtc,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(startUtc),
    };
  }

  if (p === 'week') {
    // Monday-based week in IST
    const diffToMonday = parts.dayOfWeek === 0 ? 6 : parts.dayOfWeek - 1;
    const todayStart = istMidnightToUtc(parts.year, parts.month, parts.day);
    const startUtc = new Date(todayStart.getTime() - diffToMonday * 24 * 60 * 60 * 1000);
    const endUtc = new Date(startUtc.getTime() + 7 * 24 * 60 * 60 * 1000);
    return {
      period: 'week',
      label: 'This Week',
      startUtc,
      endUtc,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(new Date(endUtc.getTime() - 1000)),
    };
  }

  if (p === 'month') {
    const startUtc = istMidnightToUtc(parts.year, parts.month, 1);
    const nextMonth = parts.month === 12 ? 1 : parts.month + 1;
    const nextYear = parts.month === 12 ? parts.year + 1 : parts.year;
    const endUtc = istMidnightToUtc(nextYear, nextMonth, 1);
    return {
      period: 'month',
      label: 'This Month',
      startUtc,
      endUtc,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(new Date(endUtc.getTime() - 1000)),
    };
  }

  if (p === 'custom') {
    if (!startDate || !endDate) {
      throw Errors.badRequest('Custom period requires both startDate and endDate', 'MISSING_DATE_RANGE');
    }
    if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
      throw Errors.badRequest('Invalid custom date format; expected YYYY-MM-DD', 'INVALID_DATE_RANGE');
    }
    const startUtc = parseIstDateStringToUtcStart(startDate);
    const endUtc = parseIstDateStringToUtcEndExclusive(endDate);
    if (Number.isNaN(startUtc.getTime()) || Number.isNaN(endUtc.getTime()) || endUtc <= startUtc) {
      throw Errors.badRequest('endDate must be on or after startDate', 'INVALID_DATE_RANGE');
    }
    return {
      period: 'custom',
      label: `${startDate} to ${endDate}`,
      startUtc,
      endUtc,
      startDateIst: startDate,
      endDateIst: endDate,
    };
  }

  // Default: current agricultural season in IST (Kharif Jun-Oct, Rabi Nov-Apr, Zaid May)
  const kharifStart = seasonConfig?.kharifStartMonthDay || '06-01';
  const [km, kd] = kharifStart.split('-').map(Number);
  const rabiStart = seasonConfig?.rabiStartMonthDay || '11-01';
  const [rm, rd] = rabiStart.split('-').map(Number);

  const curMd = parts.month * 100 + parts.day;
  const kMd = km * 100 + kd;
  const rMd = rm * 100 + rd;

  let startUtc;
  let endUtc;
  let label;

  if (curMd >= kMd && curMd < rMd) {
    // Kharif season: Jun 1 - Oct 31
    startUtc = istMidnightToUtc(parts.year, km, kd);
    endUtc = istMidnightToUtc(parts.year, rm, rd);
    label = seasonConfig?.activeSeasonName || `Kharif ${parts.year}`;
  } else if (curMd >= rMd) {
    // Rabi season started this calendar year: Nov 1 - Apr 30 next year
    startUtc = istMidnightToUtc(parts.year, rm, rd);
    endUtc = istMidnightToUtc(parts.year + 1, 5, 1);
    label = seasonConfig?.activeSeasonName || `Rabi ${parts.year}-${String(parts.year + 1).slice(-2)}`;
  } else {
    // Jan - May: Rabi season started previous Nov 1 (or May Zaid included up to May 31)
    startUtc = istMidnightToUtc(parts.year - 1, rm, rd);
    endUtc = istMidnightToUtc(parts.year, km, kd);
    label = seasonConfig?.activeSeasonName || `Rabi ${parts.year - 1}-${String(parts.year).slice(-2)}`;
  }

  return {
    period: 'season',
    label,
    startUtc,
    endUtc,
    startDateIst: formatIstIsoDate(startUtc),
    endDateIst: formatIstIsoDate(new Date(endUtc.getTime() - 1000)),
  };
}

export function formatIstIsoDate(date) {
  const p = getIstDateParts(new Date(date));
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

export function formatIstDisplay(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(date));
}
