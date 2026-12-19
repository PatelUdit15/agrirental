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
  const s = String(dateStr || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-').map(Number);
    return istMidnightToUtc(y, m, d);
  }
  const parsed = new Date(s);
  if (Number.isNaN(parsed.getTime())) {
    return new Date(NaN);
  }
  const parts = getIstDateParts(parsed);
  return istMidnightToUtc(parts.year, parts.month, parts.day);
}

export function parseIstDateStringToUtcEndExclusive(dateStr) {
  const start = parseIstDateStringToUtcStart(dateStr);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

export function istDayBoundsUtc(dateStr) {
  const startUtc = parseIstDateStringToUtcStart(dateStr);
  const endUtcExclusive = new Date(startUtc.getTime() + 24 * 60 * 60 * 1000);
  return { startUtc, endUtcExclusive };
}

export function getIstStartOfTodayUtc(now = new Date()) {
  const parts = getIstDateParts(now);
  return istMidnightToUtc(parts.year, parts.month, parts.day);
}

function parseMonthDay(monthDay, fallback) {
  const raw = String(monthDay || fallback);
  const parts = raw.split('-').map(Number);
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return fallback.split('-').map(Number);
  }
  return parts;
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

  if (p === 'yesterday') {
    const todayStart = istMidnightToUtc(parts.year, parts.month, parts.day);
    const startUtc = new Date(todayStart.getTime() - 24 * 60 * 60 * 1000);
    return {
      period: 'yesterday',
      label: 'Yesterday',
      startUtc,
      endUtc: todayStart,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(startUtc),
    };
  }

  if (p === 'year') {
    // Indian Financial Year: Apr 1 - Mar 31 in IST
    const fyStartYear = parts.month >= 4 ? parts.year : parts.year - 1;
    const startUtc = istMidnightToUtc(fyStartYear, 4, 1);
    const endUtc = istMidnightToUtc(fyStartYear + 1, 4, 1);
    return {
      period: 'year',
      label: `FY ${fyStartYear}-${String(fyStartYear + 1).slice(-2)}`,
      startUtc,
      endUtc,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(new Date(endUtc.getTime() - 1000)),
    };
  }

  if (p === 'soybean' || p === 'kharif') {
    const y = parts.month >= 6 ? parts.year : parts.year - 1;
    const startUtc = istMidnightToUtc(y, 6, 1);
    const endUtc = istMidnightToUtc(y, 11, 1);
    return {
      period: 'soybean',
      label: `Soybean / Kharif ${y}`,
      startUtc,
      endUtc,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(new Date(endUtc.getTime() - 1000)),
    };
  }

  if (p === 'wheat' || p === 'rabi') {
    const startYear = parts.month >= 11 ? parts.year : parts.year - 1;
    const startUtc = istMidnightToUtc(startYear, 11, 1);
    const endUtc = istMidnightToUtc(startYear + 1, 5, 1);
    return {
      period: 'wheat',
      label: `Wheat / Rabi ${startYear}-${String(startYear + 1).slice(-2)}`,
      startUtc,
      endUtc,
      startDateIst: formatIstIsoDate(startUtc),
      endDateIst: formatIstIsoDate(new Date(endUtc.getTime() - 1000)),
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
      throw Errors.badRequest('Invalid custom date format; expected YYYY-MM-DD or ISO-8601 timestamp', 'INVALID_DATE_RANGE');
    }
    const startBounds = istDayBoundsUtc(startDate);
    const endBounds = istDayBoundsUtc(endDate);
    const startUtc = startBounds.startUtc;
    const endUtc = endBounds.endUtcExclusive;
    if (Number.isNaN(startUtc.getTime()) || Number.isNaN(endUtc.getTime()) || endUtc <= startUtc) {
      throw Errors.badRequest('endDate must be on or after startDate', 'INVALID_DATE_RANGE');
    }
    const startDateIst = formatIstIsoDate(startUtc);
    const endDateIst = formatIstIsoDate(new Date(endUtc.getTime() - 1000));
    return {
      period: 'custom',
      label: `${startDateIst} to ${endDateIst}`,
      startUtc,
      endUtc,
      startDateIst,
      endDateIst,
    };
  }

  // Default: current agricultural season in IST (Kharif Jun-Oct, Rabi Nov-Apr, Zaid May)
  const [km, kd] = parseMonthDay(seasonConfig?.kharifStartMonthDay, '06-01');
  const [rm, rd] = parseMonthDay(seasonConfig?.rabiStartMonthDay, '11-01');
  const [rem, red] = parseMonthDay(seasonConfig?.rabiEndMonthDay, '04-30');

  const rabiEndExclusive = new Date(istMidnightToUtc(parts.year, rem, red).getTime() + 24 * 60 * 60 * 1000);
  const rabiEndExParts = getIstDateParts(rabiEndExclusive);
  const rabiEndExMd = rabiEndExParts.month * 100 + rabiEndExParts.day;

  const curMd = parts.month * 100 + parts.day;
  const kMd = km * 100 + kd;
  const rMd = rm * 100 + rd;
  const configuredLabel = typeof seasonConfig?.activeSeasonName === 'string' ? seasonConfig.activeSeasonName.trim() : '';

  let startUtc;
  let endUtc;
  let label;

  if (curMd >= kMd && curMd < rMd) {
    // Kharif season: Jun 1 - Oct 31 (never override with a stale Rabi/Wheat label)
    startUtc = istMidnightToUtc(parts.year, km, kd);
    endUtc = istMidnightToUtc(parts.year, rm, rd);
    const labelLooksRabi = /rabi|wheat/i.test(configuredLabel);
    label = configuredLabel && !labelLooksRabi ? configuredLabel : `Kharif ${parts.year}`;
  } else if (curMd >= rMd) {
    // Rabi season started this calendar year: Nov 1 - (rabiEndMonthDay inclusive, e.g. May 1 exclusive)
    startUtc = istMidnightToUtc(parts.year, rm, rd);
    endUtc = new Date(istMidnightToUtc(parts.year + 1, rem, red).getTime() + 24 * 60 * 60 * 1000);
    const labelLooksKharif = /kharif|soybean/i.test(configuredLabel);
    label = configuredLabel && !labelLooksKharif ? configuredLabel : `Rabi ${parts.year}-${String(parts.year + 1).slice(-2)}`;
  } else if (curMd < rabiEndExMd) {
    // Jan - Apr 30: Rabi season started previous Nov 1 and ends after rabiEndMonthDay (May 1 exclusive)
    startUtc = istMidnightToUtc(parts.year - 1, rm, rd);
    endUtc = rabiEndExclusive;
    const labelLooksKharif = /kharif|soybean/i.test(configuredLabel);
    label = configuredLabel && !labelLooksKharif ? configuredLabel : `Rabi ${parts.year - 1}-${String(parts.year).slice(-2)}`;
  } else {
    // Inter-season Zaid window (e.g. May 1 - May 31)
    startUtc = rabiEndExclusive;
    endUtc = istMidnightToUtc(parts.year, km, kd);
    label = `Zaid ${parts.year}`;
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
