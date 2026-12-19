// Nhắc giỗ cá nhân (12/12/2026): mỗi người tự chọn danh sách giỗ muốn
// nhắc trên máy của mình (localStorage), nối Google Calendar (link
// TEMPLATE từng giỗ) hoặc tải file lịch máy .ics (5 năm tới, VALARM).
// Ngày giỗ lưu DD/MM âm lịch (ngay_gio_am); quy đổi dương lịch bằng
// lunar.ts (thuật toán Hồ Ngọc Đức). Ngày 30 của tháng thiếu dời về 29
// như phong tục cúng giỗ (khớp upcomingAnniversaries).
import type { Member } from '../types/genealogy';
import { lunarToSolar, solarToLunar } from './lunar';

/** localStorage: danh sách id người đã chọn nhắc giỗ trên máy này. */
export const LS_GIO_SELECTED_KEY = 'gia_pha_gio_selected_v1';
/** localStorage: nhắc trước bao nhiêu ngày (1 / 3 / 7). */
export const LS_GIO_REMIND_DAYS_KEY = 'gia_pha_gio_remind_days_v1';

export type GioRemindDays = 1 | 3 | 7;

export function loadGioSelected(): string[] {
  try {
    const raw = localStorage.getItem(LS_GIO_SELECTED_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveGioSelected(ids: string[]): void {
  try {
    localStorage.setItem(LS_GIO_SELECTED_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // ignore storage errors
  }
}

export function loadGioRemindDays(): GioRemindDays {
  try {
    const v = Number(localStorage.getItem(LS_GIO_REMIND_DAYS_KEY));
    return v === 1 || v === 7 ? v : 3;
  } catch {
    return 3;
  }
}

export function saveGioRemindDays(days: GioRemindDays): void {
  try {
    localStorage.setItem(LS_GIO_REMIND_DAYS_KEY, String(days));
  } catch {
    // ignore storage errors
  }
}

/** Người có thể chọn nhắc giỗ: đã mất và có ngày giỗ âm DD/MM hợp lệ. */
export function canRemindGio(m: Pick<Member, 'trang_thai' | 'ngay_gio_am'>): boolean {
  return m.trang_thai === 'da_mat' && parseGioAm(m.ngay_gio_am) !== null;
}

export function parseGioAm(text: string): { day: number; month: number } | null {
  const match = (text ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!match) return null;
  const day = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  if (day < 1 || day > 30 || month < 1 || month > 12) return null;
  return { day, month };
}

function solarOfLunarYear(
  gio: { day: number; month: number },
  lunarYear: number,
): Date | null {
  let solar = lunarToSolar(gio.day, gio.month, lunarYear);
  if (!solar && gio.day === 30) solar = lunarToSolar(29, gio.month, lunarYear);
  if (!solar) return null;
  return new Date(solar.year, solar.month - 1, solar.day);
}

/**
 * Các lần giỗ sắp tới (ngày dương) của một người: từ hôm nay trở đi,
 * lấy `count` lần (mặc định 5 năm tới cho file .ics).
 */
export function upcomingGioSolarDates(
  member: Pick<Member, 'ngay_gio_am'>,
  count = 5,
  today: Date = new Date(),
): Date[] {
  const gio = parseGioAm(member.ngay_gio_am);
  if (!gio) return [];
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const lunarNow = solarToLunar(start.getDate(), start.getMonth() + 1, start.getFullYear());
  const out: Date[] = [];
  for (let ly = lunarNow.year; out.length < count && ly <= lunarNow.year + count + 2; ly += 1) {
    const solar = solarOfLunarYear(gio, ly);
    if (solar && solar.getTime() >= start.getTime()) out.push(solar);
  }
  return out;
}

/** Lần giỗ tới (ngày dương) hoặc null nếu chưa có ngày giỗ âm. */
export function nextGioSolarDate(
  member: Pick<Member, 'ngay_gio_am'>,
  today: Date = new Date(),
): Date | null {
  return upcomingGioSolarDates(member, 1, today)[0] ?? null;
}

export function gioEventTitle(member: Pick<Member, 'ho_ten' | 'ngay_gio_am'>): string {
  const gio = parseGioAm(member.ngay_gio_am);
  const lunarText = gio ? `${gio.day}/${gio.month}` : member.ngay_gio_am;
  return `Giỗ ${member.ho_ten} (${lunarText} ÂL)`;
}

function yyyymmdd(d: Date): string {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

function plusDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
}

/**
 * Link "Thêm vào Google Calendar" cho lần giỗ tới (sự kiện cả ngày).
 * Link TEMPLATE của Google không có tham số đặt thông báo nhắc trước,
 * nên lựa chọn nhắc trước được ghi vào mô tả để người dùng đặt thông
 * báo tương ứng khi bấm Lưu (giao diện cũng dặn rõ việc này).
 */
export function googleCalendarGioUrl(
  member: Member,
  remindDays: GioRemindDays,
  today: Date = new Date(),
): string | null {
  const solar = nextGioSolarDate(member, today);
  if (!solar) return null;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: gioEventTitle(member),
    dates: `${yyyymmdd(solar)}/${yyyymmdd(plusDays(solar, 1))}`,
    details:
      `Ngày giỗ Âm lịch ${member.ngay_gio_am} của ${member.ho_ten} (Đời ${member.doi}) — ` +
      `Gia phả họ tộc Nguyễn Hữu - Nguyễn Xuân. Nhắc trước: đặt thông báo trước ${remindDays} ngày khi lưu sự kiện này.`,
    ctz: 'Asia/Ho_Chi_Minh',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function icsEscape(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Gập dòng .ics theo RFC 5545 (tối đa 75 octet, dòng tiếp bắt đầu bằng dấu cách). */
function icsFold(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const ch of line) {
    const len = encoder.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + len > limit) {
      parts.push(current);
      current = ch;
      currentBytes = len;
    } else {
      current += ch;
      currentBytes += len;
    }
  }
  if (current) parts.push(current);
  return parts.join('\r\n ');
}

function icsStamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

/**
 * File .ics chứa sự kiện giỗ cả ngày quy đổi sẵn `years` năm tới cho mỗi
 * người đã chọn, kèm VALARM nhắc trước `remindDays` ngày.
 */
export function buildGioIcs(
  members: Member[],
  remindDays: GioRemindDays,
  years = 5,
  today: Date = new Date(),
): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Gia pha dong toc//Nhac gio ca nhan//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:Giỗ dòng tộc',
  ];
  const stamp = icsStamp(today);
  for (const member of members) {
    const dates = upcomingGioSolarDates(member, years, today);
    for (const solar of dates) {
      lines.push(
        'BEGIN:VEVENT',
        `UID:gio-${member.id}-${yyyymmdd(solar)}@gia-pha-mau`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${yyyymmdd(solar)}`,
        `DTEND;VALUE=DATE:${yyyymmdd(plusDays(solar, 1))}`,
        `SUMMARY:${icsEscape(gioEventTitle(member))}`,
        `DESCRIPTION:${icsEscape(
          `Ngày giỗ Âm lịch ${member.ngay_gio_am} của ${member.ho_ten} (Đời ${member.doi}) — Gia phả họ tộc Nguyễn Hữu - Nguyễn Xuân.`,
        )}`,
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${icsEscape(gioEventTitle(member))}`,
        `TRIGGER:-P${remindDays}D`,
        'END:VALARM',
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

/** Tải file .ics xuống máy (trình duyệt). */
export function downloadGioIcs(members: Member[], remindDays: GioRemindDays): string {
  const ics = buildGioIcs(members, remindDays, 5);
  const fileName = 'nhac-gio.ics';
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return fileName;
}
