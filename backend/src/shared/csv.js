/**
 * Generates CSV safely with formula-injection neutralization (OWASP recommendation).
 */
function sanitizeCell(value) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  const trimmed = str.trimStart();
  const isValidNegativeNumber = typeof value === 'number'
    ? Number.isFinite(value) && value < 0
    : /^-\d+(?:\.\d+)?$/.test(trimmed);

  if (!isValidNegativeNumber && (/^[\t\r]/.test(str) || /^[=+\-@\t\r]/.test(trimmed))) {
    str = `'${str}`;
  }
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function toCsv(headers, rows) {
  const headerLine = headers.map((h) => sanitizeCell(h.label)).join(',');
  const dataLines = rows.map((row) =>
    headers.map((h) => sanitizeCell(typeof h.accessor === 'function' ? h.accessor(row) : row[h.key])).join(',')
  );
  return [headerLine, ...dataLines].join('\r\n');
}
