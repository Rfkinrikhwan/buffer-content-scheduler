import * as XLSX from 'xlsx';
import type { ScheduledPostChannel } from '$lib/types';

export interface CalendarImportRow {
  contentCode: string;
  title: string;
  caption: string;
  channels: ScheduledPostChannel[];
  scheduledAt: string; // ISO
  category: string;
  hook: string;
  contentFormat: string;
  cta: string;
  designPrompt: string;
  styleGuide: string;
}

const MONTHS: Record<string, number> = {
  jan: 0, january: 0, januari: 0,
  feb: 1, february: 1, februari: 1,
  mar: 2, march: 2, maret: 2,
  apr: 3, april: 3,
  may: 4, mei: 4,
  jun: 5, june: 5, juni: 5,
  jul: 6, july: 6, juli: 6,
  aug: 7, august: 7, agustus: 7, agu: 7,
  sep: 8, september: 8,
  oct: 9, october: 9, okt: 9, oktober: 9,
  nov: 10, november: 10,
  dec: 11, december: 11, des: 11, desember: 11,
};

/** 09:00 Asia/Jakarta on the given calendar day. */
function atJakartaMorning(year: number, monthIndex: number, day: number, hour = 9, minute = 0): Date {
  return new Date(Date.UTC(year, monthIndex, day, hour - 7, minute, 0));
}

function expandYear(y: number): number {
  if (y >= 100) return y;
  // Excel often shows 21-Aug-26 → treat 00–79 as 2000+, 80–99 as 1900+
  return y <= 79 ? 2000 + y : 1900 + y;
}

function resolveMonthToken(token: string): number | null {
  const key = token.toLowerCase().replace(/\./g, '');
  if (key in MONTHS) return MONTHS[key];
  return null;
}

/** Excel serial date (days since 1899-12-30, with Excel leap-year quirk). */
function fromExcelSerial(serial: number, hour = 9, minute = 0): Date | null {
  if (!Number.isFinite(serial) || serial < 20000 || serial > 80000) return null;
  // Excel epoch: 1899-12-30 UTC
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const d = new Date(utcMs);
  if (Number.isNaN(d.getTime())) return null;
  // Use UTC Y-M-D from the serial, then pin to 09:00 WIB
  return atJakartaMorning(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, minute);
}

function fromDateObject(d: Date, hour = 9, minute = 0): Date | null {
  if (Number.isNaN(d.getTime())) return null;
  // xlsx cellDates often lands near UTC midnight of the intended day; shift to WIB wall date.
  const wib = new Date(d.getTime() + 7 * 60 * 60 * 1000);
  return atJakartaMorning(wib.getUTCFullYear(), wib.getUTCMonth(), wib.getUTCDate(), hour, minute);
}

/**
 * Parse many Excel date shapes → Date at 09:00 Asia/Jakarta.
 * Supports: Date objects, Excel serials, 21-Aug-2026, 21 Aug 2026, 21/08/2026, 2026-08-21, etc.
 */
export function parseCalendarDate(
  raw: string | number | Date | null | undefined,
  hour = 9,
  minute = 0,
): Date | null {
  if (raw == null || raw === '') return null;

  if (raw instanceof Date) return fromDateObject(raw, hour, minute);

  if (typeof raw === 'number') {
    return fromExcelSerial(raw, hour, minute);
  }

  const s = String(raw).trim();
  if (!s) return null;

  // Numeric string that looks like Excel serial
  if (/^\d+(\.\d+)?$/.test(s)) {
    const n = Number(s);
    const serial = fromExcelSerial(n, hour, minute);
    if (serial) return serial;
  }

  // ISO / yyyy-mm-dd / yyyy/mm/dd (optional time)
  let m = s.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?:[ T].*)?$/);
  if (m) {
    return atJakartaMorning(Number(m[1]), Number(m[2]) - 1, Number(m[3]), hour, minute);
  }

  // dd-MMM-yyyy / dd MMM yyyy / dd/MMM/yyyy / dd.MMM.yyyy (year 2 or 4 digits)
  // e.g. 21-Aug-2026, 21 Aug 2026, 21-Aug-26, 01/Jul/2026
  m = s.match(/^(\d{1,2})[\s\/\-._]+([A-Za-zÀ-ÿ.]+)[\s\/\-._]+(\d{2,4})$/);
  if (m) {
    const day = Number(m[1]);
    const mon = resolveMonthToken(m[2]);
    const year = expandYear(Number(m[3]));
    if (mon != null && day >= 1 && day <= 31) {
      return atJakartaMorning(year, mon, day, hour, minute);
    }
  }

  // dd/mm/yyyy or dd-mm-yyyy (prefer DMY — Indonesia)
  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    const year = expandYear(Number(m[3]));
    // If first > 12 → must be D/M/Y; if second > 12 → M/D/Y; else assume D/M/Y
    let day: number;
    let monthIndex: number;
    if (a > 12 && b <= 12) {
      day = a;
      monthIndex = b - 1;
    } else if (b > 12 && a <= 12) {
      day = b;
      monthIndex = a - 1;
    } else {
      day = a;
      monthIndex = b - 1;
    }
    if (monthIndex >= 0 && monthIndex <= 11 && day >= 1 && day <= 31) {
      return atJakartaMorning(year, monthIndex, day, hour, minute);
    }
  }

  // Last resort: Date.parse, then pin to WIB morning of that wall day
  const parsed = Date.parse(s);
  if (!Number.isNaN(parsed)) {
    return fromDateObject(new Date(parsed), hour, minute);
  }

  return null;
}

function cellToString(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString();
  return String(value).trim();
}

function sheetToAoa(wb: XLSX.WorkBook, name: string): unknown[][] {
  const sheet = wb.Sheets[name];
  if (!sheet) return [];
  // Prefer formatted cell text (what users see in Excel), e.g. "21-Aug-2026" / "21 Jul 2026".
  // Still keep Dates/numbers if the library returns them.
  return XLSX.utils.sheet_to_json(sheet, {
    header: 1,
    defval: '',
    raw: false,
  }) as unknown[][];
}

function findHeaderRow(aoa: unknown[][], required: string[]): number {
  const want = required.map((h) => h.toLowerCase());
  for (let i = 0; i < aoa.length; i++) {
    const cells = aoa[i].map((c) => cellToString(c).toLowerCase());
    if (want.every((h) => cells.some((c) => c === h || c.includes(h)))) return i;
  }
  return -1;
}

function colIndex(header: unknown[], ...names: string[]): number {
  const lower = header.map((h) => cellToString(h).toLowerCase());
  for (const name of names) {
    const i = lower.findIndex((h) => h === name.toLowerCase() || h.includes(name.toLowerCase()));
    if (i >= 0) return i;
  }
  return -1;
}

function parseChannels(raw: string): ScheduledPostChannel[] {
  const s = raw.toLowerCase();
  const out: ScheduledPostChannel[] = [];
  if (s.includes('instagram') || s.includes('ig')) out.push('instagram');
  if (s.includes('facebook') || s.includes('fb')) out.push('facebook');
  if (!out.length) out.push('instagram', 'facebook');
  return out;
}

function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/gi, ' ').trim();
}

/**
 * Parse content calendar workbook
 * (sheets: Content Calendar, Caption Feed, Prompt Desain Feed).
 */
export function parseContentCalendarWorkbook(data: ArrayBuffer): CalendarImportRow[] {
  const wb = XLSX.read(data, { type: 'array', cellDates: true });

  const calendarAoa = sheetToAoa(wb, 'Content Calendar');
  const captionAoa = sheetToAoa(wb, 'Caption Feed');
  const promptAoa = sheetToAoa(wb, 'Prompt Desain Feed');

  if (!calendarAoa.length) throw new Error('Sheet "Content Calendar" tidak ditemukan.');

  const calHeaderIdx = findHeaderRow(calendarAoa, ['tanggal', 'ide']);
  if (calHeaderIdx < 0) throw new Error('Header Content Calendar tidak dikenali.');
  const calHeader = calendarAoa[calHeaderIdx];
  const iTanggal = colIndex(calHeader, 'tanggal');
  const iPlatform = colIndex(calHeader, 'platform');
  const iKategori = colIndex(calHeader, 'kategori');
  const iTema = colIndex(calHeader, 'ide', 'tema');
  const iHook = colIndex(calHeader, 'hook', 'angle');
  const iFormat = colIndex(calHeader, 'format');
  const iCta = colIndex(calHeader, 'cta');
  if (iTanggal < 0 || iTema < 0) throw new Error('Kolom Tanggal / Ide Konten wajib ada.');

  // Style guide: exact header row "Style Guide Visual", body on the next non-empty row.
  // Do NOT match the instructional sentence that merely mentions "Style Guide Visual".
  let styleGuide = '';
  for (let i = 0; i < promptAoa.length; i++) {
    const label = cellToString(promptAoa[i][0]).trim();
    if (/^style\s*guide(\s+visual)?$/i.test(label)) {
      for (let j = i + 1; j < promptAoa.length; j++) {
        const body = cellToString(promptAoa[j][0]).trim();
        if (!body) continue;
        if (/^kode$/i.test(body)) break;
        styleGuide = body;
        break;
      }
      break;
    }
  }

  // Captions in sheet order (same order as Content Calendar in this workbook)
  const captionRows: { code: string; title: string; caption: string }[] = [];
  const captionsByCode = new Map<string, { title: string; caption: string }>();
  const captionsByTitle = new Map<string, { code: string; caption: string }>();
  const capHeaderIdx = findHeaderRow(captionAoa, ['kode', 'caption']);
  if (capHeaderIdx >= 0) {
    const h = captionAoa[capHeaderIdx];
    const cKode = colIndex(h, 'kode');
    const cJudul = colIndex(h, 'judul');
    const cCap = colIndex(h, 'caption');
    for (let i = capHeaderIdx + 1; i < captionAoa.length; i++) {
      const row = captionAoa[i];
      const code = cellToString(row[cKode]).toUpperCase();
      const title = cellToString(row[cJudul]);
      const caption = cellToString(row[cCap]);
      if (!code && !title) continue;
      captionRows.push({ code, title, caption });
      if (code) captionsByCode.set(code, { title, caption });
      if (title) captionsByTitle.set(normalizeTitle(title), { code, caption });
    }
  }

  // Design prompts by code / title
  const promptsByCode = new Map<string, string>();
  const promptsByTitle = new Map<string, { code: string; prompt: string }>();
  const prHeaderIdx = findHeaderRow(promptAoa, ['kode', 'prompt']);
  if (prHeaderIdx >= 0) {
    const h = promptAoa[prHeaderIdx];
    const pKode = colIndex(h, 'kode');
    const pJudul = colIndex(h, 'judul');
    const pPrompt = colIndex(h, 'prompt');
    for (let i = prHeaderIdx + 1; i < promptAoa.length; i++) {
      const row = promptAoa[i];
      const code = cellToString(row[pKode]).toUpperCase();
      const title = cellToString(row[pJudul]);
      const prompt = cellToString(row[pPrompt]);
      if (!code) continue;
      promptsByCode.set(code, prompt);
      if (title) promptsByTitle.set(normalizeTitle(title), { code, prompt });
    }
  }

  function resolveCaption(
    tema: string,
    rowIndex: number,
  ): { contentCode: string; caption: string } {
    const nt = normalizeTitle(tema);

    // 1) Exact title
    const exact = captionsByTitle.get(nt);
    if (exact?.code) return { contentCode: exact.code, caption: exact.caption };

    // 2) Fuzzy: calendar title starts with caption title (Excel often adds detail in parentheses)
    for (const [key, val] of captionsByTitle) {
      if (!key || !val.code) continue;
      if (nt.startsWith(key) || key.startsWith(nt)) {
        return { contentCode: val.code, caption: val.caption };
      }
    }

    // 3) Same sheet order as Caption Feed (this workbook is 1:1)
    const byIndex = captionRows[rowIndex];
    if (byIndex?.code) {
      return { contentCode: byIndex.code, caption: byIndex.caption };
    }

    return { contentCode: '', caption: '' };
  }

  const rows: CalendarImportRow[] = [];
  let dataIndex = 0;

  for (let i = calHeaderIdx + 1; i < calendarAoa.length; i++) {
    const row = calendarAoa[i];
    const tanggalRaw = row[iTanggal];
    const tema = cellToString(row[iTema]);
    if ((tanggalRaw == null || tanggalRaw === '') && !tema) continue;
    if (!tema) continue;

    const scheduled = parseCalendarDate(tanggalRaw as string | number | Date);
    if (!scheduled) {
      throw new Error(
        `Tanggal tidak valid di baris ${i + 1}: "${cellToString(tanggalRaw)}"`,
      );
    }

    const category = iKategori >= 0 ? cellToString(row[iKategori]) : '';
    const hook = iHook >= 0 ? cellToString(row[iHook]) : '';
    const contentFormat = iFormat >= 0 ? cellToString(row[iFormat]) : '';
    const cta = iCta >= 0 ? cellToString(row[iCta]) : '';
    const channels = parseChannels(iPlatform >= 0 ? cellToString(row[iPlatform]) : '');

    const resolved = resolveCaption(tema, dataIndex);
    let contentCode = resolved.contentCode;
    let caption = resolved.caption;

    if (!contentCode) {
      const isTips = /tips/i.test(category);
      const n = rows.filter((r) => r.contentCode.startsWith(isTips ? 'TIPS-' : 'EDU-')).length + 1;
      contentCode = `${isTips ? 'TIPS' : 'EDU'}-${String(n).padStart(2, '0')}`;
      const byCode = captionsByCode.get(contentCode);
      if (byCode?.caption) caption = byCode.caption;
    } else {
      const byCode = captionsByCode.get(contentCode);
      if (byCode?.caption) caption = byCode.caption;
    }

    const designPrompt =
      promptsByCode.get(contentCode) ||
      promptsByTitle.get(normalizeTitle(tema))?.prompt ||
      '';

    rows.push({
      contentCode,
      title: tema.slice(0, 200),
      caption: caption.slice(0, 2200),
      channels,
      scheduledAt: scheduled.toISOString(),
      category,
      hook,
      contentFormat,
      cta,
      designPrompt,
      styleGuide,
    });
    dataIndex += 1;
  }

  if (!rows.length) throw new Error('Tidak ada baris konten yang bisa diimpor.');
  return rows;
}
