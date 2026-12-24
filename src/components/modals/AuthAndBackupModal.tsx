import { EXCEL_TEMPLATE_URL, formatIssue, parseGiaPhaRows, readImportFileRows, type ExcelIssue } from '../../utils/excelImport';
import { HelpButton } from './Guide';
import React, { useRef, useState } from 'react';
import {
  CloudUpload,
  Download,
  FileJson,
  FileSpreadsheet,
  KeyRound,
  LogOut,
  Smartphone,
  Upload,
  X,
} from 'lucide-react';
import { Member, MemberChange, PendingRequest, UserRole } from '../../types/genealogy';
import { CompareChangesModal } from '../admin/CompareChangesModal';
import { FinalExportSection, type FinalExportReason } from '../print/FinalExportSection';
import { buildMemberDiff, SelectedWritePlan } from '../../utils/diffCompare';
import { PasswordInput } from '../common/PasswordInput';
import { serializeMemberChangesCsv } from '../../utils/changeLog';
import {
  ExportRecord,
  MemberChangesResult,
  VersionConflictError,
} from '../../hooks/useGenealogyStore';
import {
  parseBackupJson,
  parseCSVToMembers,
  serializeBackupJson,
  serializeMembersCsv,
  triggerFileDownload,
} from '../../utils/csv';

interface LoginModalProps {
  open: boolean;
  currentRole: UserRole;
  onLogin: (password: string, asAdmin?: boolean) => Promise<UserRole | null>;
  onLogout: () => void;
  onClose: () => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  open,
  currentRole,
  onLogin,
  onLogout,
  onClose,
}) => {
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;
  // Lệnh 037: một ô mật khẩu, một nút ĐĂNG NHẬP. App tự thử tài khoản
  // Thành viên rồi Admin; mật khẩu nào khớp vào đúng quyền đó, sai báo chung.
  const doLogin = async () => {
    if (busy) return;
    setBusy(true);
    const matched = await onLogin(password);
    setBusy(false);
    if (!matched) {
      setErr('Mật khẩu không đúng. Vui lòng kiểm tra lại.');
      return;
    }
    setPassword('');
    setErr('');
    onClose();
  };
  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void doLogin();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-md rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-red-900 to-stone-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-amber-300" />
            <h2 className="font-bold text-base">Đăng Nhập Phân Quyền Gia Phả</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="p-3 rounded-xl bg-white border border-stone-200 space-y-1.5">
            <div className="text-stone-500">Quyền hiện tại của bạn:</div>
            <div className="font-extrabold text-sm text-red-900 flex items-center justify-between">
              <span>
                {currentRole === 'admin'
                  ? '🛡️ Quản trị viên (Admin)'
                  : currentRole === 'member'
                  ? '👤 Thành viên dòng họ'
                  : '👁️ Khách xem (Mặc định)'}
              </span>
              {currentRole !== 'guest' && (
                <button
                  type="button"
                  onClick={() => {
                    onLogout();
                    onClose();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" /> Đăng xuất
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block font-bold text-stone-700 mb-1">
              Nhập mật khẩu Thành viên hoặc Admin:
            </label>
            {/* Ô tên đăng nhập ẩn để Chrome lưu mật khẩu đúng chuẩn:
                người dùng chỉ gõ mật khẩu, Chrome lưu kèm tên "gia-pha". */}
            <input
              type="text"
              name="username"
              autoComplete="username"
              defaultValue="gia-pha"
              readOnly
              hidden
              aria-hidden="true"
              tabIndex={-1}
            />
            <PasswordInput
              value={password}
              onChange={setPassword}
              placeholder="Nhập mật khẩu để nâng quyền..."
              autoFocus
              name="password"
              autoComplete="current-password"
            />
            {err && <p className="text-red-700 font-semibold mt-1.5">{err}</p>}
          </div>

          {/* 16/12/2026 anh Hán chốt: dưới ô mật khẩu chỉ 1 nút ĐĂNG NHẬP.
              Mật khẩu của vai trò nào thì vào đúng tư cách đó
              (loginWithPassword tự thử cả hai, quyền lấy từ app_metadata). */}
          <button
            type="submit"
            disabled={busy}
            data-nut-dang-nhap
            className="w-full px-4 py-2.5 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold cursor-pointer disabled:opacity-50"
          >
            {busy ? 'ĐANG ĐĂNG NHẬP…' : 'ĐĂNG NHẬP'}
          </button>
        </form>
      </div>
    </div>
  );
};

interface AdminBackupModalProps {
  open: boolean;
  members: Member[];
  requests: PendingRequest[];
  supabaseNeedsSeed: boolean;
  isSupabaseConfigured: boolean;
  editorName: string;
  onEditorNameChange: (name: string) => void;
  onSeedBundledToSupabase: () => Promise<void>;
  /** Ghi theo kế hoạch đã xác nhận ở màn hình So sánh (mục 2). */
  onCommitImport: (
    plan: SelectedWritePlan,
    label: string,
    ctx: { confirmedBy: string; changedBy: string },
  ) => Promise<void>;
  /** Đọc toàn bộ nhật ký sửa để xuất kèm; chưa kích hoạt thì available=false. */
  fetchAllMemberChanges?: () => Promise<MemberChangesResult>;
  fetchChangesForMembers?: (ids: string[]) => Promise<MemberChangesResult>;
  fetchChangesSince?: (sinceIso: string | null) => Promise<MemberChangesResult>;
  fetchFreshMembers?: () => Promise<Member[]>;
  getLastExportAt?: () => Promise<string | null>;
  recordExport?: (record: ExportRecord) => Promise<void>;
  prepareProposed?: (proposed: Member[], replaceAll: boolean) => Member[];
  /** Kiểm tra mật khẩu Admin (thay toàn bộ phải nhập lại). */
  /** Lệnh 024: kiểm thật mật khẩu Admin cho bước Thay toàn bộ. */
  onCheckAdminPassword?: (password?: string) => Promise<boolean>;
  /** Mục 4: ghi lý do xuất bản cuối vào nhật ký (trước khi tải file). */
  onLogFinalExportReasons?: (reasons: FinalExportReason[]) => Promise<void>;
  onClose: () => void;
}

export const AdminBackupModal: React.FC<AdminBackupModalProps> = ({
  open,
  members,
  requests,
  supabaseNeedsSeed,
  isSupabaseConfigured,
  editorName,
  onEditorNameChange,
  onSeedBundledToSupabase,
  onCommitImport,
  fetchAllMemberChanges,
  fetchChangesForMembers,
  fetchChangesSince,
  fetchFreshMembers,
  getLastExportAt,
  recordExport,
  prepareProposed,
  onCheckAdminPassword,
  onLogFinalExportReasons,
  onClose,
}) => {
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceAllMode, setReplaceAllMode] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // Màn hình So sánh trước khi nhập (mục 2): hủy = không ghi gì.
  const [compareState, setCompareState] = useState<{
    current: Member[];
    proposed: Member[];
    label: string;
    fileName: string;
    history: MemberChange[];
    historyAvailable: boolean;
    notice?: string;
    /** Lệnh 013: id người mới nhập Excel chưa có bố (R2 điền sẵn lý do). */
    unlinkedNewIds?: string[];
    nonce: number;
  } | null>(null);
  // Lệnh 013 (Excel): hook phải đứng trước câu return bên dưới, kẻo mở hộp là trang trắng.
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [excelIssues, setExcelIssues] = useState<{ errors: ExcelIssue[]; warnings: ExcelIssue[] } | null>(null);

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);

  const handleExportCsv = async (finalReasons?: FinalExportReason[]) => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
    const fileName = finalReasons
      ? `gia-pha-mau-ban-cuoi-${stamp}.csv`
      : `gia-pha-mau-${stamp}.csv`;
    // Bản cuối: ghi lý do từng người chưa xác nhận vào nhật ký trước.
    if (finalReasons && onLogFinalExportReasons) {
      await onLogFinalExportReasons(finalReasons);
    }
    triggerFileDownload(serializeMembersCsv(members), fileName, 'text/csv;charset=utf-8;');

    // Kèm thay đổi kể từ lần xuất trước (member_changes) + toàn bộ nhật ký.
    let changesCount = 0;
    const extras: string[] = [];
    try {
      const lastExportAt = getLastExportAt ? await getLastExportAt() : null;
      if (fetchChangesSince) {
        const since = await fetchChangesSince(lastExportAt);
        if (since.available) {
          changesCount = since.rows.length;
          triggerFileDownload(
            serializeMemberChangesCsv(since.rows),
            'thay-doi-tu-ban-truoc.csv',
            'text/csv;charset=utf-8;',
          );
          extras.push(
            `Kèm thay-doi-tu-ban-truoc.csv (${changesCount} thay đổi kể từ lần xuất trước).`,
          );
        }
      }
      if (fetchAllMemberChanges) {
        const res = await fetchAllMemberChanges();
        if (res.available) {
          triggerFileDownload(
            serializeMemberChangesCsv(res.rows),
            'nhat-ky-sua.csv',
            'text/csv;charset=utf-8;',
          );
          extras.push(`Kèm nhat-ky-sua.csv (${res.rows.length} dòng nhật ký sửa).`);
        }
      }
    } catch {
      // Nhật ký chưa đọc được: CSV thành viên đã xuất xong, không chặn.
    }
    if (recordExport) {
      await recordExport({
        fileName,
        peopleCount: members.length,
        changesCount,
        exportedBy: editorName.trim(),
        note: finalReasons
          ? finalReasons.length === 0
            ? 'Xuất bản cuối: toàn họ đã xác nhận đủ.'
            : `Xuất bản cuối, người chưa xác nhận kèm lý do: ${finalReasons
                .map((r) => `${r.hoTen}: ${r.reason}`)
                .join(' | ')}`
          : undefined,
      });
    }
    setStatusMsg(
      `✅ Đã xuất ${finalReasons ? 'bản cuối ' : ''}${members.length} thành viên ra ${fileName} (26 cột, UTF-8 BOM). ${extras.join(' ')}`.trim(),
    );
  };

  const handleExportJson = () => {
    const jsonContent = serializeBackupJson(members, requests);
    triggerFileDownload(
      jsonContent,
      `gia-pha-mau-backup-${dateStamp}.json`,
      'application/json;charset=utf-8;'
    );
    setStatusMsg(`✅ Đã xuất bản sao lưu JSON đầy đủ (${members.length} thành viên).`);
  };

  // Lệnh 013: nhập gia phả từ file Excel mẫu (cột STT). Chỉ thêm người mới.
  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setStatusMsg('');
    setExcelIssues(null);
    // Nhập Excel luôn là "chỉ thêm": tắt ô "Thay toàn bộ" nếu đang bật.
    setReplaceAllMode(false);
    try {
      const rows = await readImportFileRows(file);
      const res = parseGiaPhaRows(rows, members);
      setExcelIssues({ errors: res.errors, warnings: res.warnings });
      if (res.errors.length > 0) {
        setStatusMsg(`Chưa nhập được: file có ${res.errors.length} lỗi (chữ đỏ bên dưới). Sửa trong Excel rồi tải lại.`);
        return;
      }
      const base = [...members, ...res.added];
      const proposed = prepareProposed ? prepareProposed(base, false) : base;
      setCompareState({
        current: members,
        proposed,
        label: `Nhập Excel "${file.name}" (thêm ${res.added.length} người${res.unlinkedCount ? `, ${res.unlinkedCount} chưa nối` : ''})`,
        fileName: file.name,
        history: [],
        historyAvailable: false,
        notice: res.warnings.length
          ? `${res.warnings.length} cảnh báo vàng (vẫn lưu được): ${res.warnings.slice(0, 3).map(formatIssue).join(' | ')}${res.warnings.length > 3 ? ' …' : ''}`
          : undefined,
        unlinkedNewIds: res.added.filter((m) => m.vai_tro !== 'vo_dau' && !m.id_bo && m.doi > 1).map((m) => m.id),
        nonce: Date.now(),
      });
    } catch (err: any) {
      setStatusMsg(`Chưa nhập được: ${err?.message || 'file không đọc được'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
    format: 'csv' | 'json'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setBusy(true);
    setStatusMsg('');
    try {
      const text = await file.text();
      // File cũ chưa có cột id_me: giữ nguyên gán mẹ hiện tại theo ID,
      // tránh nhập file 22 cột làm mất thông tin mẹ đã gán.
      const preserveMothers = (imported: Member[], keepCurrentMothers = true): Member[] => {
        const currentById = new Map(members.map((m) => [m.id, m]));
        return imported.map((m) => {
          const cur = currentById.get(m.id);
          return {
            ...m,
            // File có cột id_me thì tôn trọng file; file cũ mới giữ mẹ hiện tại.
            id_me: keepCurrentMothers ? (cur?.id_me ?? m.id_me ?? '') : (m.id_me ?? ''),
            // Mục 4: file CSV/JSON cũ không mang trạng thái xác nhận cả họ
            // — giữ nguyên trạng thái hiện tại, nhập file không xóa xác nhận.
            xac_nhan: cur?.xac_nhan ?? m.xac_nhan ?? 'chua',
            xac_nhan_boi: cur?.xac_nhan_boi ?? m.xac_nhan_boi ?? '',
            xac_nhan_luc: cur?.xac_nhan_luc ?? m.xac_nhan_luc ?? null,
          };
        });
      };
      let parsed: Member[];
      let label: string;
      if (format === 'csv') {
        const { members: parsedRaw, errors, hasIdMeColumn, present013Columns = [] } = parseCSVToMembers(text);
        if (parsedRaw.length === 0) {
          throw new Error(errors[0] || 'File CSV không có dòng dữ liệu hợp lệ.');
        }
        parsed = preserveMothers(parsedRaw, !hasIdMeColumn);
        // Lệnh 013: file cũ 23 cột không có biệt danh / nơi an táng / link bản đồ
        // → giữ nguyên giá trị đang có, không xoá trắng.
        const missing013 = (['biet_danh', 'noi_an_tang', 'link_ban_do'] as const).filter((c) => !present013Columns.includes(c));
        if (missing013.length > 0) {
          const curById = new Map(members.map((m) => [m.id, m]));
          parsed = parsed.map((m) => {
            const cur = curById.get(m.id);
            if (!cur) return m;
            const keep: Partial<Member> = {};
            for (const c of missing013) keep[c] = cur[c] ?? '';
            return { ...m, ...keep };
          });
        }
        label = `Nhập file CSV "${file.name}" (${parsed.length} thành viên)${hasIdMeColumn ? '' : ' — file cũ 22 cột, giữ nguyên thông tin mẹ'}`;
      } else {
        const { members: parsedRaw } = parseBackupJson(text);
        const hasIdMe = parsedRaw.some((m) => Object.prototype.hasOwnProperty.call(m, 'id_me'));
        // Luôn giữ trạng thái xác nhận hiện tại (file sao lưu cũ chưa có).
        parsed = preserveMothers(parsedRaw, !hasIdMe);
        // Lệnh 013: bản sao lưu cũ chưa có 3 trường mới → giữ giá trị đang có.
        {
          const curById = new Map(members.map((m) => [m.id, m]));
          parsed = parsed.map((m) => {
            const cur = curById.get(m.id);
            const fill: Partial<Member> = {};
            for (const c of ['biet_danh', 'noi_an_tang', 'link_ban_do'] as const) {
              if (m[c] === undefined || m[c] === null) fill[c] = cur?.[c] ?? '';
            }
            return Object.keys(fill).length ? { ...m, ...fill } : m;
          });
        }
        label = `Khôi phục JSON "${file.name}" (${parsed.length} thành viên)`;
      }

      // Mục 2: so sánh trước khi ghi. Mặc định chỉ áp dụng các ô khác;
      // thay toàn bộ mới tính người bị xóa (+ nhập lại mật khẩu Admin).
      const proposed = prepareProposed ? prepareProposed(parsed, replaceAllMode) : parsed;
      const mode = replaceAllMode ? 'replaceAll' : 'partial';
      const diff = buildMemberDiff(members, proposed, { mode });
      const involvedIds = [...new Set(diff.cells.map((c) => c.memberId))];
      let history: MemberChange[] = [];
      let historyAvailable = false;
      if (fetchChangesForMembers && involvedIds.length > 0) {
        const res = await fetchChangesForMembers(involvedIds);
        history = res.rows;
        historyAvailable = res.available;
      }
      setCompareState({
        current: members,
        proposed,
        label,
        fileName: file.name,
        history,
        historyAvailable,
        nonce: Date.now(),
      });
    } catch (err: any) {
      setStatusMsg(`❌ Lỗi nhập dữ liệu: ${err?.message || 'Định dạng không hợp lệ'}`);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmImport = async (plan: SelectedWritePlan) => {
    if (!compareState) return;
    try {
      await onCommitImport(plan, compareState.label, {
        // Nhật ký: nguồn import_csv, người xác nhận = tên file nhập.
        confirmedBy: compareState.fileName,
        changedBy: editorName.trim(),
      });
      setCompareState(null);
      setStatusMsg(`✅ Đã nhập theo các thay đổi đã giữ từ file "${compareState.fileName}".`);
    } catch (err: any) {
      if (err instanceof VersionConflictError && fetchFreshMembers) {
        // Dữ liệu đã đổi trên máy khác: mở lại So sánh với bản mới nhất.
        const fresh = await fetchFreshMembers();
        const diff = buildMemberDiff(fresh, compareState.proposed, {
          mode: replaceAllMode ? 'replaceAll' : 'partial',
        });
        const involvedIds = [...new Set(diff.cells.map((c) => c.memberId))];
        let history = compareState.history;
        let historyAvailable = compareState.historyAvailable;
        if (fetchChangesForMembers && involvedIds.length > 0) {
          const res = await fetchChangesForMembers(involvedIds);
          history = res.rows;
          historyAvailable = res.available;
        }
        setCompareState({
          ...compareState,
          current: fresh,
          history,
          historyAvailable,
          notice: err.message,
          nonce: Date.now(),
        });
        return;
      }
      throw err;
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-lg rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-stone-900 to-red-900 text-white flex items-center justify-between">
          <div>
            <h2 className="font-bold text-base">Độc Quyền Admin: Xuất / Nhập CSV & Sao Lưu JSON</h2>
            <p className="text-xs text-amber-200/85">
              Đúng chuẩn 26 cột UTF-8 BOM mở trực tiếp trên Microsoft Excel không lỗi dấu
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {isSupabaseConfigured && supabaseNeedsSeed && (
            <div className="p-3.5 rounded-xl bg-amber-100 border border-amber-400 text-amber-950 space-y-2">
              <div className="font-bold">
                ☁️ Bảng `members` trên Supabase hiện đang trống (0 bản ghi)!
              </div>
              <p>
                Bạn có thể bấm nút bên dưới để nạp ngay toàn bộ thành viên mẫu từ CSV lên
                Supabase (tương đương chạy lệnh <code>npm run seed</code>).
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onSeedBundledToSupabase();
                    setStatusMsg('✅ Đã đồng bộ thành viên mẫu lên Supabase thành công!');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="px-3.5 py-2 rounded-lg bg-red-800 hover:bg-red-900 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <CloudUpload className="w-4 h-4" /> Nạp thành viên mẫu lên Supabase ngay
              </button>
            </div>
          )}

          {/* Export Section */}
          <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-2.5">
            <div className="font-bold text-stone-900 uppercase tracking-wider text-[11px]">
              1. Xuất dữ liệu (Export) — Hiện có {members.length} thành viên
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="p-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
              >
                <FileSpreadsheet className="w-4 h-4" />
                Xuất CSV 26 cột (Excel)
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="p-3 rounded-xl bg-stone-800 hover:bg-stone-900 text-white font-bold flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
              >
                <FileJson className="w-4 h-4" />
                Xuất JSON Sao lưu
              </button>
            </div>
          </div>

          <FinalExportSection
            members={members}
            buttonLabel="Xuất bản cuối (CSV 26 cột)"
            editorName={editorName}
            onEditorNameChange={onEditorNameChange}
            onProceed={async (reasons) => {
              await handleExportCsv(reasons);
            }}
          />

          {/* Import Section */}
          <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-3">
            <div className="font-bold text-stone-900 uppercase tracking-wider text-[11px]">
              2. Nhập / Khôi phục dữ liệu (Import Upsert)
            </div>

            <div>
              <label className="block font-bold text-stone-700 mb-1">
                Bạn là ai? (ghi vào nhật ký sửa khi nhập file)
              </label>
              <input
                type="text"
                value={editorName}
                onChange={(e) => onEditorNameChange(e.target.value)}
                placeholder="Họ tên người nhập file (lưu lại cho lần sau)"
                className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
              />
              <p className="mt-1 text-stone-500">
                Người xác nhận / nguồn khi nhập CSV tự ghi là tên file. Trước khi ghi, app mở màn
                hình So sánh (cờ đỏ Lùi phiên bản nếu file trả lại giá trị cũ). Xuất CSV kèm
                thay-doi-tu-ban-truoc.csv + nhat-ky-sua.csv.
              </p>
            </div>

            <div className="p-3 rounded-xl border border-sky-300 bg-sky-50 space-y-2">
              <div className="font-bold text-sm text-sky-950 flex items-center gap-1">
                Nhập gia phả từ Excel (file mẫu có cột STT)
                <HelpButton topic="nhap_excel" />
              </div>
              <p className="text-sm text-sky-950/90">
                Chỉ thêm người mới, không sửa và không xoá ai đã có. Xem lại ở màn hình So sánh trước khi lưu.
              </p>
              <input
                ref={excelInputRef}
                type="file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                onChange={handleExcelFile}
                className="hidden"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={EXCEL_TEMPLATE_URL}
                  download="mau-nhap-gia-pha.xlsx"
                  className="min-h-[44px] p-2.5 rounded-xl border border-sky-400 bg-white hover:bg-sky-100 text-sky-950 font-bold flex items-center justify-center gap-1.5 text-sm"
                >
                  <Download className="w-4 h-4" /> Tải file mẫu
                </a>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => excelInputRef.current?.click()}
                  className="min-h-[44px] p-2.5 rounded-xl bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white font-bold flex items-center justify-center gap-1.5 text-sm cursor-pointer"
                >
                  <Upload className="w-4 h-4" /> Chọn file Excel đã điền
                </button>
              </div>
              {excelIssues && (excelIssues.errors.length > 0 || excelIssues.warnings.length > 0) ? (
                <div className="max-h-48 overflow-y-auto rounded-lg bg-white border border-stone-200 p-2 space-y-1 text-sm">
                  {excelIssues.errors.slice(0, 50).map((x, i) => (
                    <div key={`e${i}`} className="text-rose-700 font-semibold">• {formatIssue(x)}</div>
                  ))}
                  {excelIssues.errors.length > 50 ? <div className="text-rose-700">… và {excelIssues.errors.length - 50} lỗi nữa.</div> : null}
                  {excelIssues.warnings.slice(0, 50).map((x, i) => (
                    <div key={`w${i}`} className="text-amber-800">• {formatIssue(x)}</div>
                  ))}
                </div>
              ) : null}
            </div>

            <label className="flex items-center gap-2 text-stone-700 cursor-pointer">
              <input
                type="checkbox"
                checked={replaceAllMode}
                onChange={(e) => setReplaceAllMode(e.target.checked)}
                className="rounded border-stone-300"
              />
              <span>
                Thay toàn bộ bằng file nhập — người không có trong file sẽ bị xóa, phải nhập lại
                mật khẩu Admin khi xác nhận (Mặc định: chỉ áp dụng các ô khác dữ liệu hiện tại)
              </span>
            </label>

            <input
              ref={csvInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={(e) => handleFileChange(e, 'csv')}
              className="hidden"
            />
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => handleFileChange(e, 'json')}
              className="hidden"
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => csvInputRef.current?.click()}
                className="p-2.5 rounded-xl border-2 border-dashed border-emerald-400 bg-emerald-50/60 hover:bg-emerald-100 text-emerald-950 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" /> Nhập từ file CSV (26 cột)
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => jsonInputRef.current?.click()}
                className="p-2.5 rounded-xl border-2 border-dashed border-stone-400 bg-stone-50 hover:bg-stone-100 text-stone-900 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download className="w-4 h-4" /> Khôi phục từ file JSON
              </button>
            </div>
          </div>

          {statusMsg && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 font-semibold text-stone-800">
              {statusMsg}
            </div>
          )}
        </div>
      </div>

      {compareState && (
        <CompareChangesModal
          key={compareState.nonce}
          open
          title={compareState.label}
          current={compareState.current}
          proposed={compareState.proposed}
          mode={replaceAllMode ? 'replaceAll' : 'partial'}
          history={compareState.history}
          historyAvailable={compareState.historyAvailable}
          notice={compareState.notice}
          defaultBypassReason={
            compareState.unlinkedNewIds?.length
              ? (issue) =>
                  issue.rule === 'R2' && compareState.unlinkedNewIds!.includes(issue.memberId) && /chưa nối bố/.test(issue.message)
                    ? 'Nhập Excel: chưa biết bố, để ở hàng Chưa nối'
                    : ''
              : undefined
          }
          requireAdminPassword={replaceAllMode}
          onCheckAdminPassword={onCheckAdminPassword}
          onCancel={() => {
            setCompareState(null);
            setStatusMsg('Đã hủy nhập file — không ghi thay đổi nào.');
          }}
          onConfirm={handleConfirmImport}
        />
      )}
    </div>
  );
};

interface PwaInstallModalProps {
  open: boolean;
  canNativeInstall: boolean;
  onTriggerNativeInstall: () => void;
  onClose: () => void;
}

export const PwaInstallModal: React.FC<PwaInstallModalProps> = ({
  open,
  canNativeInstall,
  onTriggerNativeInstall,
  onClose,
}) => {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-md rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden">
        <div className="px-5 py-4 bg-gradient-to-r from-red-900 to-amber-900 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-amber-300" />
            <h2 className="font-bold text-base">Cài như app ra màn hình chính</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3.5 text-sm leading-relaxed text-stone-700">
          <p>
            Cài xong, màn hình điện thoại có biểu tượng <strong>Gia phả họ Nguyễn</strong>,
            bấm vào là mở ngay như app. Mất mạng vẫn xem được bản gia phả gần nhất đã lưu
            trên máy; có mạng app tự cập nhật bản mới.
          </p>
          {canNativeInstall && (
            <button
              type="button"
              onClick={() => {
                onTriggerNativeInstall();
                onClose();
              }}
              className="w-full min-h-12 py-3 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold text-base cursor-pointer shadow"
            >
              📲 Cài ngay lên máy này
            </button>
          )}

          <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-1.5">
            <div className="font-bold text-stone-900">🍎 Điện thoại iPhone / iPad (Safari):</div>
            <p>
              1. Mở trang này bằng <strong>Safari</strong>, bấm nút <strong>Chia sẻ (↑)</strong> ở thanh dưới cùng.
              <br />
              2. Cuộn xuống chọn <strong>"Thêm vào Màn hình chính"</strong> → bấm{' '}
              <strong>Thêm</strong>.
            </p>
          </div>

          <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-1.5">
            <div className="font-bold text-stone-900">🤖 Điện thoại Android (Chrome):</div>
            <p>
              Bấm nút <strong>Cài ngay</strong> ở trên nếu có. Không có thì bấm biểu tượng{' '}
              <strong>⋮ (3 chấm góc phải trên)</strong> → chọn <strong>"Cài đặt ứng dụng"</strong>{' '}
              hoặc <strong>"Thêm vào màn hình chính"</strong>.
            </p>
          </div>

          <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-1.5">
            <div className="font-bold text-stone-900">💻 Máy tính Windows / Mac (Chrome, Edge):</div>
            <p>
              Bấm biểu tượng <strong>Cài đặt (🖥️↓)</strong> ở góc phải thanh địa chỉ URL để ghim
              App ra Desktop / Taskbar như phần mềm độc lập.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
