import { BadRequestException } from '@nestjs/common';

export interface ParsedRecipient {
  phone: string;
  name?: string;
  variables: Record<string, string>;
}

export interface ParseCsvResult {
  recipients: ParsedRecipient[];
  duplicates: number;
  invalid: { row: number; reason: string }[];
}

/**
 * Parses CSV according to RFC 4180 rules.
 * Supports BOM, comma/semicolon separators, and quoted fields.
 */
export function parseCsvRows(text: string): string[][] {
  const cleanText = text.replace(/^\uFEFF/, '').trim();
  if (!cleanText) return [];

  // Determine separator from the first line
  const firstLine = cleanText.split(/\r?\n/)[0] || '';
  let sep = ',';
  let commaCount = 0;
  let semiCount = 0;
  let inQuotes = false;
  for (let i = 0; i < firstLine.length; i++) {
    const char = firstLine[i];
    if (char === '"') inQuotes = !inQuotes;
    if (!inQuotes) {
      if (char === ';') semiCount++;
      if (char === ',') commaCount++;
    }
  }
  if (semiCount > commaCount) {
    sep = ';';
  }

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const char = cleanText[i];
    const nextChar = cleanText[i + 1];

    if (inQuotes) {
      if (char === '"') {
        if (nextChar === '"') {
          // Escaped quote: ""
          currentField += '"';
          i++; // Skip second quote
        } else {
          inQuotes = false;
        }
      } else {
        currentField += char;
      }
    } else {
      if (char === '"') {
        inQuotes = true;
      } else if (char === sep) {
        currentRow.push(currentField);
        currentField = '';
      } else if (char === '\r') {
        // Handle CRLF or standalone CR
        if (nextChar === '\n') {
          i++;
        }
        currentRow.push(currentField);
        currentField = '';
        if (currentRow.some((c) => c.trim().length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
      } else if (char === '\n') {
        currentRow.push(currentField);
        currentField = '';
        if (currentRow.some((c) => c.trim().length > 0)) {
          rows.push(currentRow);
        }
        currentRow = [];
      } else {
        currentField += char;
      }
    }
  }

  // Final field
  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((c) => c.trim().length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function cleanPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;

  let normalized = digits;
  if (digits.length === 11 && digits.startsWith('8')) {
    normalized = '7' + digits.slice(1);
  }

  if (normalized.length >= 10 && normalized.length <= 15) {
    return normalized;
  }
  return null;
}

export function parseRecipientsCsv(text: string): ParseCsvResult {
  const rows = parseCsvRows(text);
  if (rows.length === 0) {
    throw new BadRequestException('CSV файл пуст');
  }

  const dataRowsCount = rows.length - 1;
  if (dataRowsCount > 5000) {
    throw new BadRequestException('Количество строк данных не должно превышать 5000');
  }

  const headerRow = rows[0].map((h) => h.trim().toLowerCase());
  let phoneIdx = -1;
  let nameIdx = -1;
  const variableCols: { name: string; index: number }[] = [];

  for (let colIdx = 0; colIdx < headerRow.length; colIdx++) {
    const col = headerRow[colIdx];
    if (col === 'phone' || col === 'телефон') {
      phoneIdx = colIdx;
    } else if (col === 'name' || col === 'имя') {
      nameIdx = colIdx;
    } else {
      if (!/^[a-z0-9_]+$/.test(col)) {
        throw new BadRequestException(
          `Невалидное имя колонки "${headerRow[colIdx]}". Допускаются только латинские буквы в нижнем регистре, цифры и подчеркивания [a-z0-9_]`,
        );
      }
      variableCols.push({ name: col, index: colIdx });
    }
  }

  if (phoneIdx === -1) {
    throw new BadRequestException('В CSV файле отсутствует обязательная колонка "phone" (или "телефон")');
  }

  const recipients: ParsedRecipient[] = [];
  const seenPhones = new Set<string>();
  const invalid: { row: number; reason: string }[] = [];
  let duplicates = 0;

  for (let rIdx = 1; rIdx < rows.length; rIdx++) {
    const rowNum = rIdx + 1; // 1-based index (header is row 1)
    const row = rows[rIdx];
    const rawPhone = row[phoneIdx] ?? '';
    const phone = cleanPhone(rawPhone);

    if (!phone) {
      invalid.push({ row: rowNum, reason: 'Неверный номер' });
      continue;
    }

    if (seenPhones.has(phone)) {
      duplicates++;
      continue;
    }
    seenPhones.add(phone);

    const nameVal = nameIdx !== -1 && row[nameIdx] ? row[nameIdx].trim() : undefined;
    const variables: Record<string, string> = {};
    for (const vCol of variableCols) {
      const val = row[vCol.index];
      if (val !== undefined && val.trim().length > 0) {
        variables[vCol.name] = val.trim();
      }
    }

    recipients.push({
      phone,
      name: nameVal || undefined,
      variables,
    });
  }

  return {
    recipients,
    duplicates,
    invalid,
  };
}

export function renderCampaignTemplate(
  template: string,
  recipient: { phone: string; name?: string | null; variables?: Record<string, any> | any },
): { text: string } | { error: string } {
  const regex = /\{\{([a-zA-Z0-9_]+)\}\}/g;
  let hasMissing = false;
  let missingMatch = '';

  const rendered = template.replace(regex, (match, varName) => {
    if (hasMissing) return match;
    const key = varName.toLowerCase();
    if (key === 'phone') {
      if (!recipient.phone || !recipient.phone.trim()) {
        hasMissing = true;
        missingMatch = match;
        return match;
      }
      return recipient.phone.trim();
    }
    if (key === 'name') {
      if (!recipient.name || !recipient.name.trim()) {
        hasMissing = true;
        missingMatch = match;
        return match;
      }
      return recipient.name.trim();
    }
    const val =
      recipient.variables && typeof recipient.variables === 'object'
        ? recipient.variables[key] ?? recipient.variables[varName]
        : undefined;
    if (val === undefined || val === null || String(val).trim() === '') {
      hasMissing = true;
      missingMatch = match;
      return match;
    }
    return String(val).trim();
  });

  if (hasMissing) {
    return { error: `Нет значения для ${missingMatch}` };
  }
  return { text: rendered };
}

