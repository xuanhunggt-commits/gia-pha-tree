import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import rawBundledCsv from '../../data/gia-pha-mau.csv?raw';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { loginAttemptsFor, missingLoginEmailVars } from '../lib/loginAccounts';
import {
  AppSettings,
  CSV_COLUMNS,
  ChangeContext,
  ChangeSource,
  CsvColumnKey,
  FieldDelta,
  Member,
  MemberChange,
  MemberConfirmation,
  MemberMedia,
  MemberStory,
  PendingRequest,
  UndoAction,
  UserRole,
  XacNhanStatus,
} from '../types/genealogy';
import { parseMembersCsv } from '../utils/csv';
import {
  CHANGE_CONTEXT_COLUMNS,
  isMissingChangeContextColumnError,
  isMissingMemberChangesTableError,
  loadEditorName,
  makeChangeContext,
  newBatchId,
  saveEditorName,
  changeContextColumns,
} from '../utils/changeLog';
import {
  applyGioStatus,
  applyHoTenUpper,
  applySiblingOrderShift,
  applyWifeOrderShift,
  canonicalSpouseLabelNote,
  canonicalWifeOfNote,
  isStandaloneDaughterInLaw,
  normalizeHoTen,
  reassignThuTuByAge,
  syncSpouseNoteName,
} from '../utils/genealogyRules';
import { motherConfirmRows } from '../utils/motherProposal';
import { decodeWifeOrder, WIFE_ORDER_CHANGE_FIELD, WIFE_ORDER_REQUEST_TYPE, wifeOrderRows, wivesOfHusband } from '../utils/wifeOrder';
import type { SelectedWritePlan } from '../utils/diffCompare';
import { compressGravePhoto, compressImage, deleteMediaFile, resolveMediaUrls, signedMediaUrl, uploadMediaFile } from '../utils/media';
import { newPasswordProblem, type DoiMatKhauTarget } from '../utils/matKhau';
import { CHO_XOA_THONG_BAO, graveRealCount, graveSlotLabel, graveSlotProblem, isChoXoa, slotFromCaption, SERVER_MAX_GRAVE_ROWS, upsertMediaById } from '../utils/moPhan';
import {
  confirmBoi,
  disputesForMember,
  evaluateConfirmationState,
  LY_DO_SUA_SAU_XAC_NHAN,
  revokeBoi,
  untickIfEditedAfterConfirm,
} from '../utils/confirmation';
import {
  GioRemindDays,
  loadGioRemindDays,
  loadGioSelected,
  saveGioRemindDays,
  saveGioSelected,
} from '../utils/gioReminder';

// Khóa localStorage của bản mẫu.
const LS_MEMBERS_KEY = 'gia_pha_mau_members_v3';
const LS_REQUESTS_KEY = 'gia_pha_mau_requests_v3';
const LS_SETTINGS_KEY = 'gia_pha_mau_settings_v2';
const LS_ROLE_KEY = 'gia_pha_mau_role_v1';
// Bản gia phả thật gần nhất đã tải thành công trên máy này (xem offline).
// Chỉ ghi khi đã đăng nhập và tải được dữ liệu thật; đăng xuất là xoá.
const LS_OFFLINE_MEMBERS_KEY = 'gia_pha_offline_members_v1';

function saveOfflineMembers(members: Member[]) {
  try {
    localStorage.setItem(
      LS_OFFLINE_MEMBERS_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), members }),
    );
  } catch {
    /* hết chỗ lưu thì bỏ qua, online vẫn chạy bình thường */
  }
}

function loadOfflineMembers(): { savedAt: string; members: Member[] } | null {
  try {
    const raw = localStorage.getItem(LS_OFFLINE_MEMBERS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.members) || parsed.members.length === 0) return null;
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      members: parsed.members.map(normalizeMemberRow),
    };
  } catch {
    return null;
  }
}

function clearOfflineMembers() {
  try {
    localStorage.removeItem(LS_OFFLINE_MEMBERS_KEY);
  } catch {
    /* ignore */
  }
}

const DEFAULT_SETTINGS: AppSettings = {
  id: 'default',
  reminder_email: '',
  reminder_days_before: 3,
  ten_ho: 'Nguyễn Hữu - Nguyễn Xuân',
  cau_doi_trai: 'Phúc Đức Tổ Tiên Gieo Trồng Từ Kiếp Trước',
  cau_doi_phai: 'Nhân Tâm Con Cháu Bồi Đắp Mãi Về Sau',
};

/** Chuẩn hóa 1 hàng app_settings (từ Supabase / localStorage / realtime). */
function normalizeSettings(row: any): AppSettings {
  const days = Number(row?.reminder_days_before);
  // Bản chia sẻ họ Mẫu: cài đặt trống thì hiện MẪU (đổi trong Cài đặt).
  const rawTenHo = typeof row?.ten_ho === 'string' ? row.ten_ho.trim() : '';
  return {
    id: 'default',
    reminder_email: typeof row?.reminder_email === 'string' ? row.reminder_email : '',
    reminder_days_before: Number.isFinite(days) ? Math.min(30, Math.max(0, Math.round(days))) : 3,
    ten_ho: !rawTenHo || rawTenHo === 'MẪU' ? 'Nguyễn Hữu - Nguyễn Xuân' : rawTenHo,
    cau_doi_trai: typeof row?.cau_doi_trai === 'string' ? row.cau_doi_trai : 'Phúc Đức Tổ Tiên Gieo Trồng Từ Kiếp Trước',
    cau_doi_phai: typeof row?.cau_doi_phai === 'string' ? row.cau_doi_phai : 'Nhân Tâm Con Cháu Bồi Đắp Mãi Về Sau',
    updated_at: row?.updated_at,
  };
}

/** Chuẩn hoa họ tên trong đề xuất chờ duyệt (kể cả đề xuất cũ chữ thường). */
function normalizePendingRequest(row: any): PendingRequest {
  const req = row as PendingRequest;
  const delta = req?.changes?.ho_ten;
  if (!delta) return req;
  return {
    ...req,
    changes: {
      ...req.changes,
      ho_ten: {
        old: delta.old == null ? delta.old : normalizeHoTen(delta.old),
        new: delta.new == null ? delta.new : normalizeHoTen(delta.new),
      },
    },
  };
}

function normalizeMediaRow(row: any): MemberMedia {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    kind: ['avatar', 'photo', 'audio', 'mo'].includes(row.kind) ? row.kind : 'photo',
    url: String(row.url ?? ''),
    caption: String(row.caption ?? ''),
    created_at: String(row.created_at ?? ''),
    xoa_de_xuat_boi: String(row.xoa_de_xuat_boi ?? ''),
    xoa_de_xuat_luc: String(row.xoa_de_xuat_luc ?? ''),
  };
}

function normalizeStoryRow(row: any): MemberStory {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    title: String(row.title ?? ''),
    content: String(row.content ?? ''),
    audio_url: String(row.audio_url ?? ''),
    created_at: String(row.created_at ?? ''),
  };
}

function stripToDbMember(m: Member, ctx?: ChangeContext) {
  return {
    id: m.id,
    ho_ten: normalizeHoTen(m.ho_ten),
    vai_tro: m.vai_tro,
    gioi_tinh: m.gioi_tinh,
    doi: Number(m.doi) || 1,
    id_bo: m.id_bo ?? '',
    id_chong: m.id_chong ?? '',
    thu_tu: Number(m.thu_tu) || 1,
    trang_thai: applyGioStatus(m).trang_thai,
    nam_sinh: m.nam_sinh ?? '',
    ngay_mat: m.ngay_mat ?? '',
    ngay_gio_am: m.ngay_gio_am ?? '',
    thong_tin_chong: m.thong_tin_chong ?? '',
    nghe_nghiep: m.nghe_nghiep ?? '',
    noi_cong_tac: m.noi_cong_tac ?? '',
    hoc_vi: m.hoc_vi ?? '',
    hoc_ham: m.hoc_ham ?? '',
    giai_thuong: m.giai_thuong ?? '',
    so_dien_thoai: m.so_dien_thoai ?? '',
    dia_chi: m.dia_chi ?? '',
    ghi_chu: m.ghi_chu ?? '',
    chua_xac_minh: m.chua_xac_minh === true,
    id_me: m.id_me ?? '',
    // Lệnh 013: biệt danh, nơi an táng, link bản đồ mộ.
    biet_danh: m.biet_danh ?? '',
    noi_an_tang: m.noi_an_tang ?? '',
    link_ban_do: m.link_ban_do ?? '',
    hien_thi_in: m.hien_thi_in !== false,
    // Mục 4: trạng thái xác nhận cả họ (chưa chạy migration thì đường ghi
    // tự bỏ 3 cột này như id_me — xem upsertMemberRowsToSupabase).
    xac_nhan: m.xac_nhan ?? 'chua',
    xac_nhan_boi: m.xac_nhan_boi ?? '',
    xac_nhan_luc: m.xac_nhan_luc ?? null,
    version: Math.max(1, Number(m.version) || 1),
    updated_at: new Date().toISOString(),
    // Ngữ cảnh nhật ký sửa: trigger chép sang member_changes.
    ...(ctx ? changeContextColumns(ctx) : {}),
  };
}

export interface MemberWriteResult {
  /** Phải bỏ id_me vì Supabase chưa có cột mẹ. */
  droppedIdMe: boolean;
  /** Phải bỏ 5 cột ngữ cảnh vì chưa chạy migration nhật ký sửa. */
  droppedChangeContext: boolean;
  /** Phải bỏ 3 cột xac_nhan vì chưa chạy migration mục 4. */
  droppedXacNhan: boolean;
}

export const XAC_NHAN_NOT_ACTIVATED_MSG =
  'Xác nhận cả họ chưa kích hoạt — cần chạy migration-2026-12-12-xac-nhan.sql trên Supabase (sau migration mục 2+3).';

export const XAC_NHAN_COLUMNS = ['xac_nhan', 'xac_nhan_boi', 'xac_nhan_luc'] as const;

/** Lỗi Supabase có phải do chưa có cột/bảng xác nhận cả họ (chưa chạy migration mục 4)? */
export function isMissingConfirmationError(error: {
  message?: string;
  code?: string;
} | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    /xac_nhan|member_confirmations/.test(msg) &&
    (error.code === 'PGRST204' ||
      error.code === 'PGRST205' ||
      error.code === '42703' ||
      error.code === '42P01' ||
      /column|schema cache|does not exist|could not find/i.test(msg))
  );
}

/** Lệnh 013: 3 cột mới của members. */
export const MO_PHAN_COLUMNS = ['biet_danh', 'noi_an_tang', 'link_ban_do'] as const;

/** Lỗi do chưa chạy 0001_nhap_lieu.sql (thiếu cột biet_danh/noi_an_tang/link_ban_do)? */
export function isMissingMoPhanColumnError(error: { message?: string; code?: string } | null | undefined): boolean {
  if (!error) return false;
  const msg = error.message ?? '';
  return (
    /biet_danh|noi_an_tang|link_ban_do/.test(msg) &&
    (error.code === 'PGRST204' || error.code === '42703' || /column|schema cache/i.test(msg))
  );
}

/** Lệch version: dữ liệu đã đổi trên máy khác kể từ lúc đọc/so sánh. */
export class VersionConflictError extends Error {
  conflictIds: string[];
  constructor(conflictIds: string[]) {
    super(
      `Dữ liệu đã đổi trên máy khác (${conflictIds.join(', ')}). Chưa ghi các dòng này — hãy xem lại màn hình So sánh với bản mới nhất.`,
    );
    this.name = 'VersionConflictError';
    this.conflictIds = conflictIds;
  }
}

export interface ExportRecord {
  fileName: string;
  peopleCount: number;
  changesCount: number;
  exportedBy: string;
  /** Ghi chú xuất bản cuối (lý do người chưa xác nhận) — cột exports.note, mục 4. */
  note?: string;
}

const LS_LAST_EXPORT_KEY = 'gia_pha_last_export_at_v1';

export interface MemberChangesResult {
  /** false = chưa có bảng member_changes (chưa chạy migration) hoặc chưa nối Supabase. */
  available: boolean;
  rows: MemberChange[];
}

function normalizeMemberChangeRow(row: any): MemberChange {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    field: String(row.field ?? ''),
    old_value: row.old_value === null || row.old_value === undefined ? null : String(row.old_value),
    new_value: row.new_value === null || row.new_value === undefined ? null : String(row.new_value),
    changed_by: String(row.changed_by ?? ''),
    source: String(row.source ?? ''),
    request_id: row.request_id ? String(row.request_id) : null,
    confirmed_by: String(row.confirmed_by ?? ''),
    batch_id: row.batch_id ? String(row.batch_id) : null,
    created_at: String(row.created_at ?? ''),
  };
}

function normalizeMemberRow(row: any): Member {
  return {
    id: String(row.id ?? '').trim(),
    // Hiển thị luôn hoa hoàn toàn, kể cả bản ghi cũ còn chữ thường.
    ho_ten: normalizeHoTen(row.ho_ten),
    vai_tro: ['xuat_dinh', 'vo_dau', 'con_gai'].includes(row.vai_tro) ? row.vai_tro : 'xuat_dinh',
    gioi_tinh: row.gioi_tinh === 'Nu' ? 'Nu' : 'Nam',
    doi: Math.max(1, Number(row.doi) || 1),
    id_bo: String(row.id_bo ?? '').trim(),
    id_chong: String(row.id_chong ?? '').trim(),
    thu_tu: Math.max(1, Number(row.thu_tu) || 1),
    trang_thai:
      row.trang_thai === 'da_mat' || String(row.ngay_gio_am ?? '').trim() ? 'da_mat' : 'con_song',
    nam_sinh: String(row.nam_sinh ?? '').trim(),
    ngay_mat: String(row.ngay_mat ?? '').trim(),
    ngay_gio_am: String(row.ngay_gio_am ?? '').trim(),
    thong_tin_chong: String(row.thong_tin_chong ?? '').trim(),
    nghe_nghiep: String(row.nghe_nghiep ?? '').trim(),
    noi_cong_tac: String(row.noi_cong_tac ?? '').trim(),
    hoc_vi: String(row.hoc_vi ?? '').trim(),
    hoc_ham: String(row.hoc_ham ?? '').trim(),
    giai_thuong: String(row.giai_thuong ?? '').trim(),
    so_dien_thoai: String(row.so_dien_thoai ?? '').trim(),
    dia_chi: String(row.dia_chi ?? '').trim(),
    ghi_chu: String(row.ghi_chu ?? '').trim(),
    chua_xac_minh: row.chua_xac_minh === true || row.chua_xac_minh === 1 || row.chua_xac_minh === '1',
    id_me: String(row.id_me ?? '').trim(),
    biet_danh: String(row.biet_danh ?? '').trim(),
    noi_an_tang: String(row.noi_an_tang ?? '').trim(),
    link_ban_do: String(row.link_ban_do ?? '').trim(),
    hien_thi_in: !(row.hien_thi_in === false || row.hien_thi_in === 0 || row.hien_thi_in === '0' || row.hien_thi_in === 'false'),
    xac_nhan: (['chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap'].includes(row.xac_nhan)
      ? row.xac_nhan
      : 'chua') as XacNhanStatus,
    xac_nhan_boi: String(row.xac_nhan_boi ?? '').trim(),
    xac_nhan_luc: row.xac_nhan_luc ? String(row.xac_nhan_luc) : null,
    version: Math.max(1, Number(row.version) || 1),
    updated_at: row.updated_at,
  };
}

function normalizeConfirmationRow(row: any): MemberConfirmation {
  return {
    id: String(row.id ?? ''),
    member_id: String(row.member_id ?? ''),
    by_name: String(row.by_name ?? ''),
    relation: String(row.relation ?? ''),
    verdict: row.verdict === 'sai' ? 'sai' : 'dung',
    note: String(row.note ?? ''),
    created_at: String(row.created_at ?? ''),
  };
}

export type RealtimeStatus = 'connecting' | 'connected' | 'local' | 'error';

export function useGenealogyStore() {
  const bundledMembers = useMemo(() => parseMembersCsv(rawBundledCsv), []);

  const [members, setMembers] = useState<Member[]>(() => {
    if (!isSupabaseConfigured) {
      try {
        const saved = localStorage.getItem(LS_MEMBERS_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed) && parsed.length > 0) {
            // Giữ nguyên thứ tự đã lưu (chèn chủ động thắng sắp theo tuổi).
            return parsed.map(normalizeMemberRow);
          }
        }
      } catch {
        // fallback to bundled CSV
      }
      return bundledMembers;
    }
    // Có Supabase: không bao giờ hiện họ Mẫu đóng gói sẵn. Chưa tải xong
    // thì để trống + màn hình "Đang tải gia phả…" (anh Hùng chốt 24/12/2026).
    return [];
  });

  const [requests, setRequests] = useState<PendingRequest[]>(() => {
    if (!isSupabaseConfigured) {
      try {
        const saved = localStorage.getItem(LS_REQUESTS_KEY);
        if (saved) return (JSON.parse(saved) as PendingRequest[]).map(normalizePendingRequest);
      } catch {
        // ignore
      }
    }
    return [];
  });

  const [settings, setSettings] = useState<AppSettings>(() => {
    if (!isSupabaseConfigured) {
      try {
        const saved = localStorage.getItem(LS_SETTINGS_KEY);
        if (saved) return normalizeSettings(JSON.parse(saved));
      } catch {
        // ignore
      }
    }
    return DEFAULT_SETTINGS;
  });

  const [role, setRoleState] = useState<UserRole>('guest');

  const [editTabUnlocked, setEditTabUnlocked] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(isSupabaseConfigured);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>(
    isSupabaseConfigured ? 'connecting' : 'local'
  );
  const [supabaseNeedsSeed, setSupabaseNeedsSeed] = useState<boolean>(false);
  // Lỗi tải dữ liệu thật từ Supabase (mạng/RLS/bảng trống): giao diện hiện
  // thông báo thân thiện + nút "Tải lại" to, không hiện họ Mẫu thay thế.
  const [loadError, setLoadError] = useState<string | null>(null);
  // Đang hiện bản lưu trên máy vì chưa tải được dữ liệu mới (mất mạng):
  // giao diện hiện dải thông báo rõ ràng, có mạng tải lại là hết.
  const [offlineData, setOfflineData] = useState<boolean>(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string>('');
  // Bản Nâng cấp: ảnh/ghi âm (member_media) + ký ức/lời kể (member_stories).
  // `*Available` = bảng đã tồn tại trên Supabase; chưa chạy migration thì false
  // và giao diện ẩn các mục nâng cấp, app chạy như cũ.
  const [media, setMedia] = useState<MemberMedia[]>([]);
  const [stories, setStories] = useState<MemberStory[]>([]);
  // Mục 4: lượt xác nhận "Đúng" + trạng thái kích hoạt (bảng/cột đã có chưa).
  const [confirmations, setConfirmations] = useState<MemberConfirmation[]>([]);
  // Chạy local không Supabase: nút xác nhận ghi localStorage nên coi như đã kích hoạt.
  const [confirmationAvailable, setConfirmationAvailable] = useState<boolean>(!isSupabaseConfigured);
  // Nhắc giỗ cá nhân: danh sách đã chọn + nhắc trước, lưu localStorage máy này.
  const [gioSelectedIds, setGioSelectedIds] = useState<string[]>(() => loadGioSelected());
  const [gioRemindDays, setGioRemindDaysState] = useState<GioRemindDays>(() =>
    loadGioRemindDays(),
  );
  const [mediaAvailable, setMediaAvailable] = useState<boolean>(false);
  const [storiesAvailable, setStoriesAvailable] = useState<boolean>(false);
  const [undoStack, setUndoStack] = useState<UndoAction[]>([]);
  const [toast, setToast] = useState<{ message: string; tone: 'success' | 'error' | 'info' } | null>(
    null
  );

  // Nhật ký sửa: "Bạn là ai" (changed_by), lưu localStorage, sửa được trong form Admin.
  const [editorName, setEditorNameState] = useState<string>(() => loadEditorName());
  const setEditorName = useCallback((name: string) => {
    setEditorNameState(name);
    saveEditorName(name);
  }, []);
  // Toast nhắc chạy migration nhật ký chỉ hiện một lần mỗi phiên.
  const changeLogToastShownRef = useRef(false);

  const broadcastRef = useRef<BroadcastChannel | null>(null);
  // Kênh realtime phụ (media/stories/xác nhận): chỉ đăng ký một lần dù
  // loadInitial chạy lại sau đăng nhập / bấm Tải lại.
  const upgradeChannelRef = useRef<ReturnType<NonNullable<typeof supabase>['channel']> | null>(null);
  // Số thứ tự lượt tải: lượt cũ về muộn không ghi đè lượt mới.
  const loadSeqRef = useRef(0);
  // Phiên đăng nhập đã nạp dữ liệu (user id + vai trò): đổi phiên mới nạp
  // lại, làm mới token (TOKEN_REFRESHED) thì không nạp lại.
  const authIdentityRef = useRef<string | null>(null);
  // Bản sao mới nhất cho các callback xác nhận (tránh closure cũ khi vừa
  // gửi đề xuất/lượt Đúng xong phải tính lại trạng thái ngay).
  const membersRef = useRef<Member[]>([]);
  const requestsRef = useRef<PendingRequest[]>([]);
  const confirmationsRef = useRef<MemberConfirmation[]>([]);
  useEffect(() => {
    membersRef.current = members;
  }, [members]);
  // Giữ bản offline luôn là bản thật mới nhất trên máy này (chỉ khi đã
  // đăng nhập; bản đang hiện do fallback offline thì không ghi đè mốc lưu).
  useEffect(() => {
    if (!isSupabaseConfigured || offlineData) return;
    if (role !== 'admin' && role !== 'member') return;
    if (members.length > 0) saveOfflineMembers(members);
  }, [members, role, offlineData]);
  useEffect(() => {
    requestsRef.current = requests;
  }, [requests]);
  useEffect(() => {
    confirmationsRef.current = confirmations;
  }, [confirmations]);

  const showToast = useCallback(
    (message: string, tone: 'success' | 'error' | 'info' = 'success') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4200);
    return () => clearTimeout(timer);
  }, [toast]);

  const setRole = useCallback((nextRole: UserRole) => {
    setRoleState(nextRole);
    if (nextRole !== 'admin') {
      setEditTabUnlocked(false);
    }
    try {
      sessionStorage.setItem(LS_ROLE_KEY, nextRole);
    } catch {
      // ignore
    }
  }, []);


  // Local persistence + cross-tab sync when running without Supabase .env
  const persistLocal = useCallback(
    (nextMembers?: Member[], nextRequests?: PendingRequest[], nextSettings?: AppSettings) => {
      if (isSupabaseConfigured) return;
      try {
        if (nextMembers) localStorage.setItem(LS_MEMBERS_KEY, JSON.stringify(nextMembers));
        if (nextRequests) localStorage.setItem(LS_REQUESTS_KEY, JSON.stringify(nextRequests));
        if (nextSettings) localStorage.setItem(LS_SETTINGS_KEY, JSON.stringify(nextSettings));
        broadcastRef.current?.postMessage({ type: 'SYNC_LOCAL' });
      } catch {
        // ignore quota errors
      }
    },
    []
  );

  useEffect(() => {
    if (isSupabaseConfigured) return;
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('gia-pha-mau-sync');
    broadcastRef.current = ch;
    ch.onmessage = () => {
      try {
        const m = localStorage.getItem(LS_MEMBERS_KEY);
        if (m) setMembers(JSON.parse(m).map(normalizeMemberRow));
        const r = localStorage.getItem(LS_REQUESTS_KEY);
        if (r) setRequests((JSON.parse(r) as PendingRequest[]).map(normalizePendingRequest));
        const s = localStorage.getItem(LS_SETTINGS_KEY);
        if (s) setSettings(normalizeSettings(JSON.parse(s)));
      } catch {
        // ignore
      }
    };
    return () => ch.close();
  }, []);

  // Nạp dữ liệu thật từ Supabase. Chạy khi có phiên đăng nhập (kể cả vừa
  // đăng nhập xong, không cần tải lại trang) và khi bấm nút "Tải lại".
  // Không bao giờ thay bằng họ Mẫu đóng gói sẵn khi lỗi/bảng trống.
  // Không tải được dữ liệu mới: hiện bản thật gần nhất đã lưu trên máy
  // (nếu có) kèm thông báo offline; không có bản lưu mới báo lỗi Tải lại.
  // Không bao giờ hiện họ Mẫu.
  const showOfflineFallback = useCallback(() => {
    if (membersRef.current.length > 0) {
      setOfflineData(true);
      showToast('Chưa tải được dữ liệu mới, đang hiện bản lưu trên máy.', 'error');
      return;
    }
    const cached = loadOfflineMembers();
    if (cached) {
      setMembers(cached.members);
      setOfflineSavedAt(cached.savedAt);
      setOfflineData(true);
      setLoadError(null);
    } else {
      setMembers([]);
      setLoadError(
        'Chưa tải được gia phả. Bác kiểm tra lại mạng rồi bấm nút Tải lại giúp cháu ạ.',
      );
    }
  }, [showToast]);

  const loadInitial = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) return;
    const seq = ++loadSeqRef.current;
    const alive = () => loadSeqRef.current === seq;
    setLoading(true);
    try {
      // Chưa đăng nhập thì máy chủ không cho đọc (RLS): để trống, chờ
      // đăng nhập xong auth effect bên dưới sẽ gọi nạp lại.
      const { data: sessionData } = await supabase.auth.getSession();
      if (!alive()) return;
      if (!sessionData.session) {
        clearOfflineMembers();
        setMembers([]);
        setOfflineData(false);
        setLoadError(null);
        return;
      }
      const [membersRes, reqsRes, settingsRes] = await Promise.all([
        supabase.from('members').select('*').order('doi', { ascending: true }).limit(5000),
        supabase.from('pending_requests').select('*').order('ts', { ascending: true }).limit(2000),
        supabase.from('app_settings').select('*').eq('id', 'default').maybeSingle(),
      ]);
      if (!alive()) return;

      if (membersRes.error) {
        console.error('Supabase members fetch error:', membersRes.error);
        setRealtimeStatus('error');
        // Đã có dữ liệu thật trên màn hình thì giữ nguyên, chỉ báo lỗi
        // khi chưa có gì để hiện (không thay bằng họ Mẫu).
        showOfflineFallback();
      } else if (membersRes.data && membersRes.data.length > 0) {
        const fresh = membersRes.data.map(normalizeMemberRow);
        setMembers(fresh);
        saveOfflineMembers(fresh);
        setOfflineData(false);
        setOfflineSavedAt('');
        setSupabaseNeedsSeed(false);
        setLoadError(null);
      } else {
        // Bảng trống trên máy chủ: để trống + báo rõ, Admin vẫn nạp
        // dữ liệu được qua hộp Sao lưu (supabaseNeedsSeed).
        clearOfflineMembers();
        setMembers([]);
        setOfflineData(false);
        setSupabaseNeedsSeed(true);
        setLoadError(
          'Chưa có dữ liệu gia phả trên máy chủ. Bác bấm Tải lại, nếu vẫn vậy nhờ quản trị kiểm tra giúp ạ.',
        );
      }

      if (!reqsRes.error && reqsRes.data) {
        setRequests((reqsRes.data as PendingRequest[]).map(normalizePendingRequest));
      }

      if (!settingsRes.error && settingsRes.data) {
        setSettings(normalizeSettings(settingsRes.data));
      }

      // Bản Nâng cấp: tải media/stories riêng — bảng chưa tồn tại (chưa chạy
      // migration) thì chỉ tắt tính năng nâng cấp, không báo lỗi, không chặn app.
      const [mediaRes, storiesRes, confirmationsRes] = await Promise.all([
        supabase.from('member_media').select('*').order('created_at', { ascending: true }).limit(5000),
        supabase.from('member_stories').select('*').order('created_at', { ascending: true }).limit(5000),
        // Mục 4: bảng member_confirmations — chưa chạy migration thì lỗi
        // ở đây chỉ tắt luồng xác nhận, app chính chạy như cũ.
        supabase.from('member_confirmations').select('*').order('created_at', { ascending: true }).limit(10000),
      ]);
      if (alive() && !confirmationsRes.error && confirmationsRes.data) {
        setConfirmations(confirmationsRes.data.map(normalizeConfirmationRow));
        // Kích hoạt đầy đủ cần cả cột xac_nhan trên members (kiểm tra trên
        // hàng thật đã tải; bảng trống thì coi như đã có theo bảng lượt).
        const firstRow: any = membersRes.data?.[0];
        setConfirmationAvailable(!firstRow || 'xac_nhan' in firstRow);
      }
      if (!alive()) return;
      if (!mediaRes.error && mediaRes.data) {
        setMedia(await resolveMediaUrls(mediaRes.data.map(normalizeMediaRow)));
        setMediaAvailable(true);
      }
      if (!storiesRes.error && storiesRes.data) {
        setStories(await Promise.all(storiesRes.data.map(normalizeStoryRow).map(async (r) => ({ ...r, audio_url: r.audio_url ? await signedMediaUrl(r.audio_url) : r.audio_url }))));
        setStoriesAvailable(true);
      }
      // Chỉ đăng ký realtime cho bảng đã tồn tại, trên kênh riêng để lỗi của
      // kênh nâng cấp không làm kênh chính báo "mất kết nối".
      if (
        !upgradeChannelRef.current &&
        ((!mediaRes.error && mediaRes.data) ||
          (!storiesRes.error && storiesRes.data) ||
          (!confirmationsRes.error && confirmationsRes.data))
      ) {
        const upChannel = supabase.channel('gia-pha-mau-nang-cap');
        if (!mediaRes.error && mediaRes.data) {
          upChannel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'member_media' },
            (payload) => {
              if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
                const incoming = normalizeMediaRow(payload.new);
                void resolveMediaUrls([incoming]).then(([resolved]) => {
                setMedia((prev) => {
                  const idx = prev.findIndex((x) => x.id === incoming.id);
                  return idx === -1 ? [...prev, resolved] : prev.map((x, i) => (i === idx ? resolved : x));
                });
                });
              } else if (payload.eventType === 'DELETE') {
                const oldId = (payload.old as any)?.id;
                if (oldId) setMedia((prev) => prev.filter((x) => x.id !== oldId));
              }
            },
          );
        }
        if (!storiesRes.error && storiesRes.data) {
          upChannel.on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'member_stories' },
            (payload) => {
              if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
                const incoming = normalizeStoryRow(payload.new);
                void signedMediaUrl(incoming.audio_url).then((signed) => {
                  const resolved = { ...incoming, audio_url: signed };
                  setStories((prev) => {
                    const idx = prev.findIndex((x) => x.id === incoming.id);
                    return idx === -1 ? [...prev, resolved] : prev.map((x, i) => (i === idx ? resolved : x));
                  });
                });
              } else if (payload.eventType === 'DELETE') {
                const oldId = (payload.old as any)?.id;
                if (oldId) setStories((prev) => prev.filter((x) => x.id !== oldId));
              }
            },
          );
        }
        if (!confirmationsRes.error && confirmationsRes.data) {
          upChannel.on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'member_confirmations' },
            (payload) => {
              const incoming = normalizeConfirmationRow(payload.new);
              setConfirmations((prev) =>
                prev.some((x) => x.id === incoming.id) ? prev : [...prev, incoming],
              );
            },
          );
        }
        upChannel.subscribe();
        upgradeChannelRef.current = upChannel;
      }
    } catch (err: any) {
      if (alive()) {
        console.error('Supabase load error:', err);
        setRealtimeStatus('error');
        showOfflineFallback();
      }
    } finally {
      if (alive()) setLoading(false);
    }
  }, [showOfflineFallback]);

  // Lệnh 004: quyền lấy từ phiên Supabase Auth (app_metadata.role).
  // Phiên mới xuất hiện/đổi người -> nạp lại dữ liệu thật ngay, không cần
  // tải lại trang (trước đây đăng nhập xong vẫn hiện họ Mẫu nạp lúc chưa
  // đăng nhập). Đăng xuất -> xoá dữ liệu khỏi màn hình.
  useEffect(() => {
    if (!supabase) return;
    const applySession = (
      session: { user?: { id?: string; app_metadata?: Record<string, unknown> } } | null,
    ) => {
      const r = session?.user?.app_metadata?.role;
      setRoleState(r === 'admin' || r === 'member' ? r : 'guest');
      if (r !== 'admin') setEditTabUnlocked(false);
      const identity = session?.user?.id ? `${session.user.id}:${String(r ?? '')}` : null;
      if (identity === authIdentityRef.current) {
        if (!identity) setLoading(false);
        return;
      }
      authIdentityRef.current = identity;
      if (identity) {
        void loadInitial();
      } else {
        loadSeqRef.current += 1;
        clearOfflineMembers();
        setMembers([]);
        setOfflineData(false);
        setLoadError(null);
        setLoading(false);
      }
    };
    supabase.auth.getSession().then(({ data }) => applySession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, session) => applySession(session));
    return () => sub.subscription.unsubscribe();
  }, [loadInitial]);

  // Real-time Subscriptions (đăng ký một lần)
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;

    const channel = supabase
      .channel('gia-pha-mau-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'members' }, (payload) => {
        if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
          const incoming = normalizeMemberRow(payload.new);
          setSupabaseNeedsSeed(false);
          setLoadError(null);
          setOfflineData(false);
          setMembers((prev) => {
            const idx = prev.findIndex((m) => m.id === incoming.id);
            if (idx === -1) return [...prev, incoming];
            const copy = [...prev];
            copy[idx] = incoming;
            return copy;
          });
        } else if (payload.eventType === 'DELETE') {
          const oldId = (payload.old as any)?.id;
          if (oldId) {
            setMembers((prev) => prev.filter((m) => m.id !== oldId));
          }
        }
      })
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pending_requests' },
        (payload) => {
          if (payload.eventType === 'INSERT' || payload.eventType === 'UPDATE') {
            const incoming = normalizePendingRequest(payload.new);
            setRequests((prev) => {
              const idx = prev.findIndex((r) => r.req_id === incoming.req_id);
              const next = idx === -1 ? [...prev, incoming] : prev.map((r, i) => (i === idx ? incoming : r));
              return next.sort((a, b) => a.ts - b.ts);
            });
          } else if (payload.eventType === 'DELETE') {
            const oldId = (payload.old as any)?.req_id;
            if (oldId) {
              setRequests((prev) => prev.filter((r) => r.req_id !== oldId));
            }
          }
        }
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, (payload) => {
        if (payload.new && (payload.new as any).id === 'default') {
          setSettings(normalizeSettings(payload.new));
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          setRealtimeStatus('connected');
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          setRealtimeStatus('error');
        }
      });

    const sb = supabase;
    return () => {
      sb.removeChannel(channel);
      if (upgradeChannelRef.current) {
        sb.removeChannel(upgradeChannelRef.current);
        upgradeChannelRef.current = null;
      }
    };
  }, []);

  const pushUndo = useCallback((label: string, snapshot: Member[]) => {
    setUndoStack((prev) => [
      { label, timestamp: Date.now(), previousMembers: snapshot.map((m) => ({ ...m })) },
      ...prev.slice(0, 29),
    ]);
  }, []);

  // Ghi các hàng members lên Supabase kèm ngữ cảnh nhật ký sửa.
  // Suy giảm nhẹ nhàng: chưa chạy migration id_me thì bỏ id_me; chưa chạy
  // migration nhật ký (thiếu 5 cột last_*) thì bỏ ngữ cảnh và ghi như cũ,
  // kèm toast nhắc chạy migration (một lần mỗi phiên).
  // ctx có thể là hàm theo từng hàng (vd người mới source='create',
  // người cũ source='admin_direct' trong cùng một đợt lưu).
  const upsertMemberRowsToSupabase = useCallback(
    async (
      rows: Member[],
      ctx?: ChangeContext | ((m: Member) => ChangeContext),
    ): Promise<MemberWriteResult> => {
      const result: MemberWriteResult = { droppedIdMe: false, droppedChangeContext: false, droppedXacNhan: false };
      if (!supabase) return result;
      const ctxFor = (m: Member) => (typeof ctx === 'function' ? ctx(m) : ctx);
      const BATCH_SIZE = 100;
      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        let chunk: Record<string, unknown>[] = rows
          .slice(i, i + BATCH_SIZE)
          .map((m) => stripToDbMember(m, ctxFor(m)));
        // Thử ghi; thiếu cột nào thì bỏ đúng nhóm cột đó rồi ghi lại.
        for (;;) {
          const { error } = await supabase.from('members').upsert(chunk, { onConflict: 'id' });
          if (!error) break;
          const missingIdMeCol =
            /id_me/.test(error.message) &&
            (error.code === 'PGRST204' || error.code === '42703' || /column|schema cache/i.test(error.message));
          if (missingIdMeCol && chunk.some((r) => 'id_me' in r)) {
            chunk = chunk.map(({ id_me: _idMe, ...rest }) => rest);
            result.droppedIdMe = true;
            continue;
          }
          if (isMissingMoPhanColumnError(error) && chunk.some((r) => 'biet_danh' in r)) {
            chunk = chunk.map((r) => {
              const copy = { ...r };
              for (const col of MO_PHAN_COLUMNS) delete copy[col];
              return copy;
            });
            continue;
          }
          if (isMissingConfirmationError(error) && chunk.some((r) => 'xac_nhan' in r)) {
            chunk = chunk.map((r) => {
              const copy = { ...r };
              for (const col of XAC_NHAN_COLUMNS) delete copy[col];
              return copy;
            });
            result.droppedXacNhan = true;
            continue;
          }
          if (isMissingChangeContextColumnError(error) && chunk.some((r) => 'last_changed_by' in r)) {
            chunk = chunk.map((r) => {
              const copy = { ...r };
              for (const col of CHANGE_CONTEXT_COLUMNS) delete copy[col];
              return copy;
            });
            result.droppedChangeContext = true;
            continue;
          }
          showToast(`Lỗi lưu Supabase: ${error.message}`, 'error');
          throw error;
        }
      }
      if (result.droppedChangeContext && !changeLogToastShownRef.current) {
        changeLogToastShownRef.current = true;
        showToast(
          'Đã lưu như cũ. Nhật ký sửa chưa kích hoạt — cần chạy migration-2026-12-12-nhat-ky-sua.sql trên Supabase.',
          'info',
        );
      }
      return result;
    },
    [showToast],
  );

  /**
   * Ghi members kèm KHÓA THEO PHIÊN BẢN (mục 2 cải tiến 12/12/2026).
   * expectedVersions: id -> version đã đọc khi so sánh (null = người mới).
   * - Kiểm tra trước phía client: đọc version hiện tại trên Supabase, lệch
   *   bất kỳ dòng nào thì chặn toàn bộ đợt ghi (không ghi dòng nào) và ném
   *   VersionConflictError để giao diện mở lại So sánh với bản mới.
   * - Ưu tiên RPC save_members (security definer, chỉ UPDATE khi version còn
   *   khớp). Chưa chạy migration (chưa có RPC) thì lùi về upsert cũ sau khi
   *   đã kiểm tra version phía client.
   */
  const saveRowsVersionChecked = useCallback(
    async (
      rows: Member[],
      ctx: ChangeContext | ((m: Member) => ChangeContext) | undefined,
      expectedVersions: Map<string, number | null>,
    ): Promise<MemberWriteResult> => {
      const result: MemberWriteResult = { droppedIdMe: false, droppedChangeContext: false, droppedXacNhan: false };
      if (!supabase || rows.length === 0) return result;
      const ctxFor = (m: Member) => (typeof ctx === 'function' ? ctx(m) : ctx);

      // 1) Kiểm tra version hiện tại trên máy chủ trước khi ghi bất cứ dòng nào.
      const ids = rows.map((r) => r.id);
      const { data: currentRows, error: readError } = await supabase
        .from('members')
        .select('id, version')
        .in('id', ids);
      if (readError) {
        showToast(`Lỗi kiểm tra phiên bản dữ liệu: ${readError.message}`, 'error');
        throw readError;
      }
      const serverVersion = new Map<string, number>(
        (currentRows ?? []).map((r: any) => [String(r.id), Math.max(1, Number(r.version) || 1)]),
      );
      const conflicts: string[] = [];
      for (const row of rows) {
        const expected = expectedVersions.get(row.id);
        const server = serverVersion.get(row.id);
        if (expected === null || expected === undefined) {
          if (server !== undefined) conflicts.push(row.id); // tưởng người mới nhưng đã có
        } else if (server === undefined || server !== expected) {
          conflicts.push(row.id);
        }
      }
      if (conflicts.length > 0) {
        throw new VersionConflictError(conflicts);
      }

      // 2) Ghi qua RPC save_members nếu đã chạy migration mục 2.
      const rpcRows = rows.map((m) => {
        const { version: _v, updated_at: _u, ...rest } = stripToDbMember(m, ctxFor(m));
        return { ...rest, expected_version: expectedVersions.get(m.id) ?? null };
      });
      const { data: rpcData, error: rpcError } = await supabase.rpc('save_members', {
        rows: rpcRows,
      });
      if (!rpcError) {
        const results = Array.isArray(rpcData) ? rpcData : [];
        const failedRows = results.filter((r: any) => r && r.ok === false);
        const ruleFailed = failedRows.filter((r: any) => r.reason === 'data_rule');
        if (ruleFailed.length > 0) {
          // Mục 3: máy chủ chặn R1/R2/R3/R7 — báo đúng quy tắc + lý do.
          const detail = ruleFailed
            .map((r: any) => `[${r.rule}] ${r.id}: ${r.message ?? 'vi phạm quy tắc dữ liệu'}`)
            .join('; ');
          throw new Error(`Máy chủ chặn lưu vì quy tắc dữ liệu: ${detail}`);
        }
        const failed = failedRows.map((r: any) => String(r.id));
        if (failed.length > 0) {
          // Đua ghi giữa bước kiểm tra và RPC: các dòng còn lại đã ghi xong.
          throw new VersionConflictError(failed);
        }
        return result;
      }
      const rpcMissing =
        rpcError.code === 'PGRST202' ||
        /save_members/.test(rpcError.message) &&
          /could not find|does not exist|schema cache|function/i.test(rpcError.message);
      if (!rpcMissing) {
        showToast(`Lỗi lưu Supabase: ${rpcError.message}`, 'error');
        throw rpcError;
      }

      // 3) Chưa có RPC: upsert như cũ (đã kiểm tra version ở bước 1),
      //    version ghi = version đã đọc + 1 (người mới = 1).
      const bumped = rows.map((m) => ({
        ...m,
        version: (expectedVersions.get(m.id) ?? 0) + 1,
      }));
      return upsertMemberRowsToSupabase(bumped, ctx);
    },
    [showToast, upsertMemberRowsToSupabase],
  );

  // Xóa hàng members kèm ngữ cảnh: cập nhật 5 cột last_* ngay trước khi xóa
  // để trigger DELETE chép đúng ai/nguồn/xác nhận từ dòng cũ. Chưa có cột
  // ngữ cảnh thì bỏ qua bước cập nhật và xóa như cũ.
  const deleteMembersWithContext = useCallback(
    async (ids: string[], ctx: ChangeContext) => {
      if (!supabase || ids.length === 0) return;
      const { error: ctxError } = await supabase
        .from('members')
        .update(changeContextColumns(ctx))
        .in('id', ids);
      if (ctxError && !isMissingChangeContextColumnError(ctxError)) {
        // Không chặn việc xóa vì lỗi ghi ngữ cảnh; trigger vẫn ghi dòng '*'
        // với ngữ cảnh cũ/mặc định 'delete'.
        console.warn('Không ghi được ngữ cảnh trước khi xóa:', ctxError.message);
      }
      const { error } = await supabase.from('members').delete().in('id', ids);
      if (error) {
        showToast(`Lỗi xóa trên Supabase: ${error.message}`, 'error');
        throw error;
      }
    },
    [showToast],
  );

  /** Dựng ngữ cảnh mặc định từ "Bạn là ai" + thông tin caller cung cấp. */
  const buildContext = useCallback(
    (partial: {
      source: ChangeSource;
      confirmedBy?: string;
      changedBy?: string;
      batchId?: string;
      requestId?: string;
    }): ChangeContext =>
      makeChangeContext({
        changedBy: partial.changedBy ?? editorName,
        source: partial.source,
        confirmedBy: partial.confirmedBy ?? editorName,
        batchId: partial.batchId,
        requestId: partial.requestId,
      }),
    [editorName],
  );

  /**
   * Đồng bộ ghi chú vợ/chồng khi đổi tên: với mỗi người vừa đổi ho_ten, thay
   * tên cũ -> tên mới (kể cả dạng Title Case) trong ghi_chu của phối ngẫu và
   * đưa hàng phối ngẫu vào cùng lượt lưu. Chỉ đụng ghi chú của phối ngẫu.
   */
  const withSpouseNoteSync = useCallback(
    (updatedRows: Member[], replaceAll = false): Member[] => {
      // Tên luôn hoa hoàn toàn; kể cả chỉ khác hoa/thường vẫn đồng bộ ghi
      // chú phối ngẫu về tên hoa.
      updatedRows = updatedRows.map((m) => applyHoTenUpper(m));
      const currentById = new Map(members.map((m) => [m.id, m]));
      const result = new Map(updatedRows.map((m) => [m.id, m]));
      const allKnown = new Map([...currentById, ...result]);
      for (const updated of updatedRows) {
        const current = currentById.get(updated.id);
        if (!current) continue;
        const spouseIds = new Set<string>();
        for (const version of [current, updated]) {
          if (version.vai_tro === 'xuat_dinh') {
            for (const m of allKnown.values()) {
              if (m.vai_tro === 'vo_dau' && m.id_chong === version.id) spouseIds.add(m.id);
            }
          } else if (version.vai_tro === 'vo_dau' && version.id_chong) {
            spouseIds.add(version.id_chong);
          }
        }
        // Ghi chú của chính người vừa sửa: vợ thì đoạn "vợ của …" luôn
        // khớp tên chồng theo id_chong (kể cả khi chỉ sửa tên vợ, hoặc
        // khôi phục tên chồng từ lịch sử — kéo theo ghi chú phối ngẫu).
        {
          const selfBase = result.get(updated.id) ?? updated;
          let selfNote = selfBase.ghi_chu;
          if (updated.vai_tro === 'vo_dau' && updated.id_chong) {
            const husband = allKnown.get(updated.id_chong);
            if (husband) {
              selfNote = canonicalSpouseLabelNote(
                canonicalWifeOfNote(selfNote, husband.ho_ten), 'Chồng', husband.ho_ten);
            }
          }
          if (selfNote !== selfBase.ghi_chu) {
            result.set(updated.id, { ...selfBase, ghi_chu: selfNote });
          }
        }
        for (const spouseId of spouseIds) {
          if (spouseId === updated.id) continue;
          if (replaceAll && !result.has(spouseId)) continue;
          const base = result.get(spouseId) ?? currentById.get(spouseId);
          if (!base) continue;
          let syncedNote = syncSpouseNoteName(base.ghi_chu, current.ho_ten, updated.ho_ten);
          // Chuẩn hoá theo quan hệ thật: ghi chú vợ khớp tên chồng mới
          // dù đang ghi tên trung gian sai; ghi chú chồng khớp tên vợ mới.
          if (base.vai_tro === 'vo_dau' && base.id_chong === updated.id) {
            syncedNote = canonicalSpouseLabelNote(
              canonicalWifeOfNote(syncedNote, updated.ho_ten), 'Chồng', updated.ho_ten);
          } else if (updated.vai_tro === 'vo_dau' && updated.id_chong === base.id) {
            syncedNote = canonicalSpouseLabelNote(syncedNote, 'Vợ', updated.ho_ten);
          }
          if (syncedNote === base.ghi_chu) continue;
          result.set(spouseId, {
            ...base,
            ghi_chu: syncedNote,
            version: result.has(spouseId) ? base.version : (base.version || 1) + 1,
          });
        }
      }
      return [...result.values()];
    },
    [members],
  );

  /** Đọc lại toàn bộ members mới nhất từ Supabase (sau lệch version). */
  const fetchFreshMembers = useCallback(async (): Promise<Member[]> => {
    if (!isSupabaseConfigured || !supabase) return members;
    const { data, error } = await supabase
      .from('members')
      .select('*')
      .order('doi', { ascending: true })
      .limit(5000);
    if (error || !data) return members;
    const fresh = data.map(normalizeMemberRow);
    setMembers(fresh);
    return fresh;
  }, [members]);

  // ===== Mục 4: xác nhận cả họ =====
  // Ghi trạng thái xac_nhan qua đường ghi members thường (UPDATE từng
  // phần + khóa version + ngữ cảnh nhật ký source='xac_nhan'), không qua
  // RPC save_members để bản RPC cũ (chưa có cột xac_nhan) không nuốt mất
  // thay đổi. Chưa chạy migration mục 4: báo cần kích hoạt, không ghi.
  const writeConfirmationState = useCallback(
    async (
      memberId: string,
      next: XacNhanStatus,
      opts: {
        changedBy: string;
        confirmedBy: string;
        boi?: string;
        luc?: string | null;
        retryFresh?: boolean;
      },
    ): Promise<boolean> => {
      const member = membersRef.current.find((m) => m.id === memberId);
      if (!member) return false;
      const boi = opts.boi ?? member.xac_nhan_boi ?? '';
      const luc = opts.luc !== undefined ? opts.luc : (member.xac_nhan_luc ?? null);
      if (member.xac_nhan === next && boi === (member.xac_nhan_boi ?? '') && luc === (member.xac_nhan_luc ?? null)) {
        return true;
      }
      const applyLocal = (version: number, lucOverride?: string | null) => {
        const updated = { ...member, xac_nhan: next, xac_nhan_boi: boi, xac_nhan_luc: lucOverride !== undefined ? lucOverride : luc, version };
        membersRef.current = membersRef.current.map((m) => (m.id === memberId ? updated : m));
        setMembers((prev) => prev.map((m) => (m.id === memberId ? updated : m)));
      };
      if (!isSupabaseConfigured || !supabase) {
        applyLocal((member.version || 1) + 1);
        persistLocal(membersRef.current);
        return true;
      }
      // Lệnh 016 + Auth 004: RLS chỉ Admin ghi trực tiếp bảng members nên
      // Thành viên xác nhận qua RPC confirm_member (security definer, chỉ
      // đổi 3 cột xac_nhan + version/updated_at + ngữ cảnh nhật ký, kiểm
      // vai trò member/admin; gỡ 'chua' chỉ Admin). Chưa có RPC (schema cũ)
      // thì fallback UPDATE trực tiếp ở dưới (Admin vẫn ghi được).
      const { data: rpcData, error: rpcError } = await supabase.rpc('confirm_member', {
        p_id: memberId,
        p_xac_nhan: next,
        p_boi: boi,
        p_version: member.version || 1,
        p_changed_by: opts.changedBy,
        p_confirmed_by: opts.confirmedBy,
      });
      if (!rpcError) {
        const row = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        if (row && typeof row.version === 'number') {
          // Giờ xác nhận lấy giờ máy chủ RPC trả về, không lấy giờ máy khách.
          applyLocal(row.version, row.xac_nhan_luc ? String(row.xac_nhan_luc) : luc);
          return true;
        }
        // RPC không trả hàng = lệch version: đọc bản mới, thử lại 1 lần.
        if (!opts.retryFresh) {
          const fresh = await fetchFreshMembers();
          membersRef.current = fresh;
          return writeConfirmationState(memberId, next, { ...opts, retryFresh: true });
        }
        showToast('Dữ liệu vừa đổi trên máy khác — hãy tải lại trang rồi thử lại.', 'error');
        return false;
      }
      const rpcMissing =
        rpcError.code === 'PGRST202' ||
        rpcError.code === '42883' ||
        /confirm_member/.test(rpcError.message ?? '');
      if (rpcMissing && role !== 'admin') {
        // Schema cũ chưa có RPC: Thành viên ghi thẳng bị RLS chặn (0 dòng),
        // báo đúng việc cần làm thay vì "dữ liệu vừa đổi trên máy khác".
        showToast('Cần chạy lại supabase/schema.sql để bật nút Xác nhận.', 'error');
        return false;
      }
      if (!rpcMissing && role !== 'admin') {
        if (isMissingConfirmationError(rpcError)) {
          setConfirmationAvailable(false);
          showToast(XAC_NHAN_NOT_ACTIVATED_MSG, 'info');
          return false;
        }
        showToast(`Không ghi được trạng thái xác nhận: ${rpcError.message}`, 'error');
        return false;
      }
      // Fallback UPDATE trực tiếp (chưa chạy RPC mới, hoặc Admin).
      const ctx = buildContext({
        source: 'xac_nhan',
        changedBy: opts.changedBy,
        confirmedBy: opts.confirmedBy,
      });
      const { data, error } = await supabase
        .from('members')
        .update({
          xac_nhan: next,
          xac_nhan_boi: boi,
          xac_nhan_luc: luc,
          version: (member.version || 1) + 1,
          updated_at: new Date().toISOString(),
          ...changeContextColumns(ctx),
        })
        .eq('id', memberId)
        .eq('version', member.version || 1)
        .select('id, version');
      if (error) {
        if (isMissingConfirmationError(error)) {
          setConfirmationAvailable(false);
          showToast(XAC_NHAN_NOT_ACTIVATED_MSG, 'info');
          return false;
        }
        if (isMissingChangeContextColumnError(error)) {
          // Chưa có cột ngữ cảnh (mục 1 chưa chạy): ghi không kèm ngữ cảnh.
          const retry = await supabase
            .from('members')
            .update({
              xac_nhan: next,
              xac_nhan_boi: boi,
              xac_nhan_luc: luc,
              version: (member.version || 1) + 1,
              updated_at: new Date().toISOString(),
            })
            .eq('id', memberId)
            .eq('version', member.version || 1)
            .select('id, version');
          if (!retry.error && retry.data && retry.data.length > 0) {
            applyLocal((member.version || 1) + 1);
            return true;
          }
        }
        showToast(`Không ghi được trạng thái xác nhận: ${error.message}`, 'error');
        return false;
      }
      if (!data || data.length === 0) {
        // Lệch version: đọc bản mới rồi thử lại một lần với trạng thái tính lại.
        if (!opts.retryFresh) {
          const fresh = await fetchFreshMembers();
          membersRef.current = fresh;
          return writeConfirmationState(memberId, next, { ...opts, retryFresh: true });
        }
        showToast('Dữ liệu vừa đổi trên máy khác — hãy tải lại trang rồi thử lại.', 'error');
        return false;
      }
      applyLocal((member.version || 1) + 1);
      return true;
    },
    [buildContext, fetchFreshMembers, persistLocal, role, showToast],
  );

  /** Tính lại trạng thái một người từ lượt Đúng + đề xuất chờ, ghi nếu đổi. */
  const reevaluateConfirmation = useCallback(
    async (
      memberId: string,
      opts: {
        changedBy: string;
        confirmedBy: string;
        confirmations?: MemberConfirmation[];
        requests?: PendingRequest[];
      },
    ): Promise<XacNhanStatus | null> => {
      const member = membersRef.current.find((m) => m.id === memberId);
      if (!member) return null;
      const next = evaluateConfirmationState({
        current: member.xac_nhan ?? 'chua',
        confirmations: opts.confirmations ?? confirmationsRef.current,
        pendingRequests: opts.requests ?? requestsRef.current,
        memberId,
      });
      if (next !== member.xac_nhan) {
        await writeConfirmationState(memberId, next, {
          changedBy: opts.changedBy,
          confirmedBy: opts.confirmedBy,
        });
      }
      return next;
    },
    [writeConfirmationState],
  );

  /**
   * Bấm "Đúng" ở trang xác nhận theo chi: lưu 1 lượt member_confirmations
   * (tên + quan hệ TỰ KHAI), rồi tính lại trạng thái (đủ 2 người khác
   * nhau + không đề xuất chờ -> cho_duyet).
   */
  const submitDungConfirmation = useCallback(
    async (member: Member, byName: string, relation: string, note = '') => {
      const cleanName = byName.trim();
      const cleanRelation = relation.trim();
      if (!cleanName) throw new Error('Vui lòng nhập họ tên của bạn (người xác nhận).');
      if (!cleanRelation) throw new Error('Vui lòng nhập quan hệ của bạn với người được xác nhận.');
      if (!isSupabaseConfigured || !supabase) {
        throw new Error('Chưa nối Supabase nên luồng xác nhận cả họ chưa dùng được.');
      }
      const { data, error } = await supabase
        .from('member_confirmations')
        .insert({
          member_id: member.id,
          by_name: cleanName,
          relation: cleanRelation,
          verdict: 'dung',
          note: note.trim(),
        })
        .select('*')
        .single();
      if (error) {
        if (isMissingConfirmationError(error)) {
          setConfirmationAvailable(false);
          throw new Error(XAC_NHAN_NOT_ACTIVATED_MSG);
        }
        throw new Error(`Không lưu được lượt xác nhận: ${error.message}`);
      }
      const saved = normalizeConfirmationRow(data);
      const nextConfirmations = [...confirmationsRef.current, saved];
      confirmationsRef.current = nextConfirmations;
      setConfirmations(nextConfirmations);
      const state = await reevaluateConfirmation(member.id, {
        changedBy: cleanName,
        confirmedBy: `${cleanName} (${cleanRelation}) bấm "Đúng" — tên tự khai, là gợi ý không phải bằng chứng`,
        confirmations: nextConfirmations,
      });
      showToast(
        state === 'cho_duyet'
          ? `Đã ghi lượt "Đúng" cho ${member.ho_ten}. Đủ 2 người xác nhận — chuyển Chờ Admin duyệt.`
          : `Đã ghi lượt "Đúng" cho ${member.ho_ten}. Cảm ơn bạn đã kiểm tra giúp họ.`,
        'success',
      );
      return saved;
    },
    [reevaluateConfirmation, showToast],
  );

  /** Chỉ Admin: duyệt da_xac_nhan (kèm người duyệt + thời điểm, ghi nhật ký). */
  const adminApproveConfirmation = useCallback(
    async (member: Member, adminName: string) => {
      const clean = adminName.trim();
      if (!clean) throw new Error('Cần điền "Bạn là ai" (tên Admin) trước khi duyệt xác nhận.');
      const ok = await writeConfirmationState(member.id, 'da_xac_nhan', {
        changedBy: clean,
        confirmedBy: `Admin ${clean} duyệt "Đã xác nhận" (lượt Đúng là tên tự khai — gợi ý, không phải bằng chứng)`,
        boi: clean,
        luc: new Date().toISOString(),
      });
      if (ok) showToast(`Đã duyệt xác nhận cho ${member.ho_ten}.`, 'success');
      return ok;
    },
    [showToast, writeConfirmationState],
  );

  /**
   * Lệnh 016: nút "Xác nhận thông tin đúng" trong hồ sơ. Thành viên hoặc
   * Admin gõ tên -> chuyển ngay da_xac_nhan (tích xanh), không cần Admin
   * duyệt. App tự ghi người + giờ (xac_nhan_boi/luc + nhật ký). Kèm 1 lượt
   * "Đúng" trong member_confirmations (lỗi bảng này không chặn xác nhận).
   */
  const confirmMember = useCallback(
    async (member: Member, byName: string) => {
      const clean = byName.trim().replace(/\s+/g, ' ');
      if (!clean) throw new Error('Vui lòng gõ tên của bạn (người xác nhận).');
      const asRole: 'member' | 'admin' = role === 'admin' ? 'admin' : 'member';
      const boi = confirmBoi(asRole, clean);
      const ok = await writeConfirmationState(member.id, 'da_xac_nhan', {
        changedBy: clean,
        confirmedBy: boi,
        boi,
        luc: new Date().toISOString(),
      });
      if (!ok) return false;
      if (isSupabaseConfigured && supabase) {
        const { data, error } = await supabase
          .from('member_confirmations')
          .insert({ member_id: member.id, by_name: clean, relation: '', verdict: 'dung', note: boi })
          .select('*')
          .single();
        if (!error && data) {
          const next = [...confirmationsRef.current, normalizeConfirmationRow(data)];
          confirmationsRef.current = next;
          setConfirmations(next);
        }
      }
      showToast(`Đã xác nhận thông tin ${member.ho_ten} — ${clean}.`, 'success');
      return true;
    },
    [role, showToast, writeConfirmationState],
  );

  /** Lệnh 016: chỉ Admin gỡ xác nhận (ghi người gỡ + giờ). */
  const adminRevokeConfirmation = useCallback(
    async (member: Member, adminName: string) => {
      const clean = adminName.trim().replace(/\s+/g, ' ');
      if (role !== 'admin') throw new Error('Chỉ Admin được gỡ xác nhận.');
      if (!clean) throw new Error('Vui lòng gõ tên Admin trước khi gỡ xác nhận.');
      const boi = revokeBoi(clean);
      const ok = await writeConfirmationState(member.id, 'chua', {
        changedBy: clean,
        confirmedBy: `${boi} (trước đó: ${member.xac_nhan_boi || 'Admin xác nhận'})`,
        boi,
        luc: new Date().toISOString(),
      });
      if (ok) showToast(`Đã gỡ xác nhận của ${member.ho_ten}.`, 'success');
      return ok;
    },
    [role, showToast, writeConfirmationState],
  );

  /**
   * Xuất bản cuối: ghi lý do cho từng người chưa da_xac_nhan vào nhật ký
   * (ghi chú ngữ cảnh source='xac_nhan', tiền tố [Xuất bản cuối] — trigger
   * mục 4 ghi 1 dòng member_changes cho mỗi người) và trả về để caller
   * ghi thêm vào bảng exports (cột note).
   */
  const logFinalExportReasons = useCallback(
    async (
      items: { memberId: string; hoTen: string; reason: string }[],
      exportedBy: string,
    ): Promise<number> => {
      if (!isSupabaseConfigured || !supabase || items.length === 0) return 0;
      const batchId = newBatchId();
      let logged = 0;
      for (const item of items) {
        const ctx = buildContext({
          source: 'xac_nhan',
          changedBy: exportedBy.trim(),
          confirmedBy: `[Xuất bản cuối] ${item.hoTen} chưa xác nhận — lý do Admin ghi: ${item.reason.trim()}`,
          batchId,
        });
        const { error } = await supabase
          .from('members')
          .update(changeContextColumns(ctx))
          .eq('id', item.memberId);
        if (!error) logged += 1;
        else console.warn('Không ghi được lý do xuất bản cuối:', error.message);
      }
      return logged;
    },
    [buildContext],
  );

  // ===== Nhắc giỗ cá nhân (localStorage trên máy này) =====
  const toggleGioSelected = useCallback((memberId: string, selected: boolean) => {
    setGioSelectedIds((prev) => {
      const next = selected
        ? [...new Set([...prev, memberId])]
        : prev.filter((id) => id !== memberId);
      saveGioSelected(next);
      return next;
    });
  }, []);
  const clearGioSelected = useCallback(() => {
    saveGioSelected([]);
    setGioSelectedIds([]);
  }, []);
  const setGioRemindDays = useCallback((days: GioRemindDays) => {
    saveGioRemindDays(days);
    setGioRemindDaysState(days);
  }, []);

  // Upsert batch of members to Supabase or LocalStorage, kèm ngữ cảnh nhật ký.
  const upsertMembersBatch = useCallback(
    async (
      updatedRows: Member[],
      replaceAll = false,
      ctx?: ChangeContext | ((m: Member) => ChangeContext),
      expectedVersions?: Map<string, number | null>,
    ): Promise<MemberWriteResult> => {
      // Khóa liên động giỗ → đã mất + tên viết hoa: áp cho mọi đường ghi
      // qua đây (đề xuất được duyệt, Admin sửa, bảng Excel, nhập CSV/JSON).
      updatedRows = updatedRows.map((m) => applyHoTenUpper(applyGioStatus(m)));
      // Ảnh chụp trước khi ghi: ghi lỗi (không phải lệch version) thì trả màn hình về.
      const snapshotBefore = membersRef.current;
      const prevAll = replaceAll ? [] : membersRef.current;
      const prevById = new Map(prevAll.map((m) => [m.id, m]));

      // Lệnh 016: sửa thông tin người đã xác nhận (tích xanh) -> tự bỏ
      // tích, lý do "đã sửa sau xác nhận" (xac_nhan_boi + nhật ký). Chỉ
      // đổi thu_tu/version thì giữ tích. replaceAll (nạp/nhập toàn bộ)
      // giữ nguyên trạng thái trong dữ liệu nhập (prevById rỗng).
      const untickedIds = new Set<string>();
      const untickAt = new Date().toISOString();
      updatedRows = updatedRows.map((row) => {
        const unticked = untickIfEditedAfterConfirm(prevById.get(row.id), row, untickAt);
        if (!unticked) return row;
        untickedIds.add(row.id);
        return unticked;
      });
      if (untickedIds.size > 0) {
        const baseCtx = ctx;
        ctx = (m: Member): ChangeContext => {
          const base =
            typeof baseCtx === 'function'
              ? baseCtx(m)
              : (baseCtx ?? buildContext({ source: 'admin_direct' }));
          if (!untickedIds.has(m.id)) return base;
          const reason = `Bỏ tích xanh: ${LY_DO_SUA_SAU_XAC_NHAN}`;
          return { ...base, confirmedBy: base.confirmedBy ? `${base.confirmedBy} — ${reason}` : reason };
        };
      }
      const updatedIds = new Set(updatedRows.map((m) => m.id));

      // Chèn/dịch thứ tự anh chị em (chốt 13/12/2026): thêm con Thứ N thì
      // anh chị em cũ >= N tự +1 và được ghi kèm (nhật ký thu_tu), sửa
      // thu_tu/chuyển nhà cũng dịch/đóng hở, con dâu chưa rõ chồng xếp
      // cuối. Thứ tự chèn chủ động thắng sắp theo tuổi.
      const shifted = applySiblingOrderShift(prevAll, updatedRows);
      const wifeShifted = applyWifeOrderShift(prevAll, shifted.changedRows);
      let nextAll = wifeShifted.members;
      const changedById = new Map(wifeShifted.changedRows.map((m) => [m.id, m]));

      // Chỉ sửa năm sinh (không chèn/đổi thứ tự): giữ công thức cũ sắp
      // anh chị em theo tuổi, và ghi kèm các hàng bị đổi thu_tu.
      const ageFathers = new Set<string>();
      for (const row of updatedRows) {
        const prev = prevById.get(row.id);
        if (
          prev &&
          prev.nam_sinh !== row.nam_sinh &&
          prev.thu_tu === row.thu_tu &&
          prev.id_bo === row.id_bo &&
          prev.vai_tro === row.vai_tro &&
          row.id_bo &&
          !nextAll.some((m) => isStandaloneDaughterInLaw(m) && m.id_bo === row.id_bo)
        ) {
          ageFathers.add(row.id_bo);
        }
      }
      if (ageFathers.size > 0) {
        const ageNext = reassignThuTuByAge(nextAll);
        nextAll = ageNext.map((m) => {
          const before = nextAll.find((x) => x.id === m.id);
          if (before && before.thu_tu !== m.thu_tu && ageFathers.has(m.id_bo)) {
            changedById.set(m.id, m);
            return m;
          }
          return before ?? m;
        });
      }

      // Hàng anh chị em bị dịch: tăng version, khóa theo version đã đọc.
      const rowsToWrite = [...changedById.values()].map((row) =>
        updatedIds.has(row.id)
          ? row
          : { ...row, version: (prevById.get(row.id)?.version || 1) + 1 },
      );
      const writeExpected = expectedVersions ? new Map(expectedVersions) : undefined;
      if (writeExpected) {
        for (const row of rowsToWrite) {
          if (!writeExpected.has(row.id)) {
            writeExpected.set(row.id, prevById.get(row.id)?.version ?? null);
          }
        }
      }
      // Đồng bộ version hàng bị dịch vào trạng thái local.
      const writtenById = new Map(rowsToWrite.map((m) => [m.id, m]));
      nextAll = nextAll.map((m) => writtenById.get(m.id) ?? m);
      membersRef.current = nextAll;
      setMembers(nextAll);

      if (isSupabaseConfigured && supabase) {
        try {
          const writeResult = writeExpected
            ? await saveRowsVersionChecked(rowsToWrite, ctx, writeExpected)
            : await upsertMemberRowsToSupabase(rowsToWrite, ctx);
          setSupabaseNeedsSeed(false);
          return writeResult;
        } catch (err) {
          // Lệch version: trạng thái local vừa cập nhật lạc quan không còn
          // đúng — đọc lại bản mới nhất từ máy chủ rồi mới báo lỗi lên trên.
          if (err instanceof VersionConflictError) {
            await fetchFreshMembers();
            showToast(err.message, 'error');
          } else if (!replaceAll) {
            // Lỗi khác (không có quyền, mất mạng...): bỏ phần cập nhật lạc
            // quan, đưa các hàng vừa đổi về như trước rồi đọc lại máy chủ.
            membersRef.current = snapshotBefore;
            setMembers(snapshotBefore);
            await fetchFreshMembers().catch(() => undefined);
          }
          throw err;
        }
      }
      persistLocal(nextAll);
      return { droppedIdMe: false, droppedChangeContext: false, droppedXacNhan: false };
    },
    [buildContext, fetchFreshMembers, persistLocal, saveRowsVersionChecked, showToast, upsertMemberRowsToSupabase]
  );

  // Nạp dữ liệu mẫu kèm theo lên Supabase từ giao diện Admin
  const seedBundledCsvToSupabase = useCallback(async () => {
    await upsertMembersBatch(
      bundledMembers,
      true,
      buildContext({ source: 'import_csv', confirmedBy: 'CSV gốc đóng gói trong app' }),
    );
    setSupabaseNeedsSeed(false);
    setLoadError(null);
    showToast(`Đã nạp thành công ${bundledMembers.length} thành viên lên Supabase!`, 'success');
  }, [buildContext, bundledMembers, showToast, upsertMembersBatch]);

  // Lệnh 004: đăng nhập thật qua Supabase Auth, email ẩn theo vai trò
  // (lệnh 021: email lấy từ VITE_ADMIN_EMAIL / VITE_MEMBER_EMAIL).
  // Lệnh 037: không truyền asAdmin = một nút ĐĂNG NHẬP: thử email Thành viên
  // rồi email Admin, mật khẩu khớp tài khoản nào thì vào với quyền đó.
  // Lần thử sai không làm mất phiên đang có. asAdmin = true: chỉ thử Admin.
  const loginWithPassword = useCallback(
    async (password: string, asAdmin?: boolean): Promise<UserRole | null> => {
      if (!supabase) return null;
      const pw = password.trim();
      if (!pw) return null;
      const attempts = loginAttemptsFor(asAdmin);
      const missing = missingLoginEmailVars(asAdmin);
      if (attempts.length === 0) {
        showToast(
          `Chưa cấu hình ${missing.join(', ')} (email tài khoản đăng nhập) trong biến môi trường. Xem README bước 5.`,
          'error',
        );
        return null;
      }
      for (const attempt of attempts) {
        const { data, error } = await supabase.auth.signInWithPassword({
          email: attempt.email,
          password: pw,
        });
        if (error || !data.user) continue;
        const r = data.user.app_metadata?.role;
        const role: UserRole | null = r === 'admin' || r === 'member' ? r : null;
        if (!role || (attempt.asAdmin && role !== 'admin')) {
          await supabase.auth.signOut();
          return null;
        }
        setRole(role);
        showToast(
          role === 'admin'
            ? 'Đã đăng nhập quyền Quản trị viên (Admin).'
            : 'Đã đăng nhập quyền Thành viên dòng họ.',
          'success',
        );
        return role;
      }
      if (missing.length > 0) {
        // Sai mật khẩu và còn thiếu biến email: báo để người cài biết.
        console.warn(`Gia phả: chưa đặt ${missing.join(', ')}, chỉ thử được tài khoản còn lại.`);
      }
      return null;
    },
    [setRole, showToast],
  );

  const verifyAdminForEditTab = useCallback(
    (_password?: string): boolean => {
      if (role === 'admin') {
        setEditTabUnlocked(true);
        return true;
      }
      return false;
    },
    [role],
  );

  /**
   * Lệnh 024: kiểm thật mật khẩu Admin (vd bước "Thay toàn bộ"). Trước đây ô
   * này chỉ xem đã đăng nhập Admin chưa, gõ gì cũng qua. Giờ đăng nhập lại
   * bằng đúng email Admin đang dùng; sai thì phiên hiện tại giữ nguyên.
   */
  const checkAdminPassword = useCallback(
    async (password?: string): Promise<boolean> => {
      if (role !== 'admin' || !supabase) return false;
      const pw = (password ?? '').trim();
      if (!pw) return false;
      const { data: userData } = await supabase.auth.getUser();
      const email = userData.user?.email;
      if (!email) return false;
      const { data, error } = await supabase.auth.signInWithPassword({ email, password: pw });
      if (error || !data.user) return false;
      return data.user.app_metadata?.role === 'admin';
    },
    [role],
  );

  const logout = useCallback(async () => {
    clearOfflineMembers();
    setOfflineData(false);
    if (supabase) await supabase.auth.signOut();
    setRole('guest');
    showToast('Đã đăng xuất, phả đồ đã khóa lại.', 'info');
  }, [setRole, showToast]);

  // Lưu app_settings lên Supabase (hoặc local). Nếu cột nhắc giỗ chưa có
  // (chưa chạy migration nâng cấp) thì tự lưu lại không kèm 2 cột đó.
  // Không ghi cột mật khẩu nào (lệnh 004: đăng nhập dùng Supabase Auth).
  const saveSettings = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      if (isSupabaseConfigured && supabase) {
        const settingsRow = next;
        const { error } = await supabase.from('app_settings').upsert(settingsRow, { onConflict: 'id' });
        if (error) {
          const missingReminderCol =
            /reminder_(email|days_before)/.test(error.message) ||
            error.code === 'PGRST204' ||
            error.code === '42703';
          if (!missingReminderCol) {
            showToast(`Lỗi lưu cài đặt lên Supabase: ${error.message}`, 'error');
            throw error;
          }
          const { reminder_email: _e, reminder_days_before: _d, ten_ho: _t, cau_doi_trai: _ct, cau_doi_phai: _cp, ...legacy } = settingsRow;
          const retry = await supabase.from('app_settings').upsert(legacy, { onConflict: 'id' });
          if (retry.error) {
            showToast(`Lỗi lưu cài đặt lên Supabase: ${retry.error.message}`, 'error');
            throw retry.error;
          }
          showToast(
            'Đã lưu cài đặt. Riêng email nhắc giỗ cần chạy lại supabase/schema.sql mới đồng bộ được.',
            'info',
          );
        }
      } else {
        persistLocal(undefined, undefined, next);
      }
    },
    [persistLocal, showToast],
  );

  // Lệnh 024: Admin đổi mật khẩu Admin hoặc Thành viên ngay trong app.
  // Máy chủ /api/doi-mat-khau kiểm phiên Admin, kiểm mật khẩu Admin hiện tại
  // bằng đăng nhập lại thật trên Supabase Auth, rồi đổi bằng khóa service role
  // (khóa này chỉ nằm trên máy chủ, không có trong trình duyệt).
  const changePassword = useCallback(
    async (target: DoiMatKhauTarget, currentAdminPassword: string, newPassword: string) => {
      if (role !== 'admin' || !supabase) throw new Error('Chỉ Admin đã đăng nhập mới đổi được mật khẩu.');
      if (!currentAdminPassword.trim()) throw new Error('Chưa nhập mật khẩu Admin hiện tại.');
      const problem = newPasswordProblem(target, newPassword, currentAdminPassword);
      if (problem) throw new Error(problem);
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) throw new Error('Phiên đăng nhập đã hết hạn. Hãy đăng nhập Admin lại.');
      let res: Response;
      try {
        res = await fetch('/api/doi-mat-khau', {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ target, currentAdminPassword, newPassword }),
        });
      } catch {
        throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.');
      }
      const isJson = (res.headers.get('content-type') || '').includes('application/json');
      // 404/405, hoặc máy chủ trả trang web thay vì JSON (chạy thử bằng
      // `npm run dev`, hay máy chủ không phải Vercel): chưa có /api/doi-mat-khau.
      if (res.status === 404 || res.status === 405 || !isJson) {
        throw new Error(
          'Máy chủ chưa có chức năng đổi mật khẩu (cần triển khai bản mới lên Vercel). Tạm thời đổi trong Supabase Dashboard.',
        );
      }
      let body: { ok?: boolean; error?: string } = {};
      try {
        body = await res.json();
      } catch {
        /* phản hồi không phải JSON */
      }
      if (!res.ok || !body.ok) throw new Error(body.error || `Không đổi được mật khẩu (mã ${res.status}).`);
      showToast(
        target === 'admin' ? 'Đã đổi mật khẩu Admin.' : 'Đã đổi mật khẩu Thành viên. Nhớ báo mật khẩu mới cho bà con.',
        'success',
      );
    },
    [role, showToast],
  );

  // Admin: Cài đặt nhắc giỗ qua email (bản Nâng cấp)
  const updateReminderSettings = useCallback(
    async (email: string, daysBefore: number, printText?: { ten_ho: string; cau_doi_trai: string; cau_doi_phai: string }) => {
      const cleanEmail = email.trim();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        throw new Error('Địa chỉ email nhận nhắc giỗ chưa đúng định dạng.');
      }
      const days = Math.min(30, Math.max(0, Math.round(Number(daysBefore) || 0)));
      await saveSettings({
        ...settings,
        id: 'default',
        reminder_email: cleanEmail,
        reminder_days_before: days,
        ...(printText ? { ten_ho: printText.ten_ho.trim(), cau_doi_trai: printText.cau_doi_trai.trim(), cau_doi_phai: printText.cau_doi_phai.trim() } : {}),
        updated_at: new Date().toISOString(),
      });
      showToast(
        cleanEmail
          ? `Đã lưu nhắc giỗ: gửi email tới ${cleanEmail} trước ngày giỗ ${days} ngày.`
          : 'Đã tắt nhắc giỗ qua email (vẫn nhắc trong app).',
        'success',
      );
    },
    [saveSettings, settings, showToast],
  );

  // Member / Admin: Submit pending request to FIFO queue
  const submitPendingRequest = useCallback(
    async (params: {
      targetId: string;
      baseVersion: number;
      type: string;
      note: string;
      by: string;
      changes: Record<string, FieldDelta>;
    }) => {
      if (!params.by.trim()) throw new Error('Vui lòng nhập Họ tên người gửi.');
      if (!params.note.trim()) throw new Error('Vui lòng nhập Ghi chú (Note) giải thích lý do cập nhật.');
      if (Object.keys(params.changes).length === 0) {
        throw new Error('Chưa có trường thông tin nào thay đổi so với dữ liệu hiện tại.');
      }

      // Họ tên trong đề xuất luôn viết hoa hoàn toàn.
      const normalizedChanges = params.changes.ho_ten
        ? {
            ...params.changes,
            ho_ten: {
              old:
                params.changes.ho_ten.old == null
                  ? params.changes.ho_ten.old
                  : normalizeHoTen(params.changes.ho_ten.old),
              new:
                params.changes.ho_ten.new == null
                  ? params.changes.ho_ten.new
                  : normalizeHoTen(params.changes.ho_ten.new),
            },
          }
        : params.changes;
      const ts = Date.now();
      const req: PendingRequest = {
        req_id: `REQ_${ts}_${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        ts,
        target_id: params.targetId,
        base_version: params.baseVersion,
        type: params.type,
        note: params.note.trim(),
        by: params.by.trim(),
        changes: normalizedChanges,
        status: 'PENDING',
        created_at: new Date(ts).toISOString(),
      };

      const nextReqs = [...requests, req].sort((a, b) => a.ts - b.ts);
      setRequests(nextReqs);

      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase.from('pending_requests').insert({
          req_id: req.req_id,
          ts: req.ts,
          target_id: req.target_id,
          base_version: req.base_version,
          type: req.type,
          note: req.note,
          by: req.by,
          changes: req.changes,
          status: req.status,
        });
        if (error) {
          showToast(`Lỗi gửi đề xuất lên Supabase: ${error.message}`, 'error');
          throw error;
        }
      } else {
        persistLocal(undefined, nextReqs);
      }

      requestsRef.current = nextReqs;
      // Mục 4: đề xuất mới có thể tạo tranh chấp (2 giá trị khác nhau cùng
      // một ô) — tính lại trạng thái xác nhận của người đó ngay.
      if (params.type !== WIFE_ORDER_REQUEST_TYPE) {
        await reevaluateConfirmation(params.targetId, {
          changedBy: params.by.trim(),
          confirmedBy: `Đề xuất sửa của ${params.by.trim()} — ${params.note.trim()}`,
          requests: nextReqs,
        });
      }

      showToast('Đã gửi đề xuất vào hàng chờ Admin phê duyệt!', 'success');
      return req;
    },
    [persistLocal, reevaluateConfirmation, requests, showToast]
  );

  // Admin: Approve FIFO request with Field-Level Delta Merge + Conflict Resolutions
  const approvePendingRequest = useCallback(
    async (
      req: PendingRequest,
      conflictResolutions: Record<string, 'keep_current' | 'use_new'> = {},
      opts: { disputeReason?: string } = {},
    ) => {
      // Mục 4: người đang tranh chấp (2 đề xuất khác giá trị cùng một ô)
      // thì Admin phải chọn giá trị (duyệt đề xuất mang giá trị đó) và
      // BẮT BUỘC ghi lý do — lý do vào ghi chú ngữ cảnh nhật ký.
      const disputeCells = req.type === WIFE_ORDER_REQUEST_TYPE ? [] : disputesForMember(requests, req.target_id);
      if (disputeCells.length > 0 && !opts.disputeReason?.trim()) {
        throw new Error(
          'Người này đang tranh chấp thông tin: cần chọn một giá trị và ghi lý do phân xử trước khi duyệt.',
        );
      }
      // Enforce Sequential Lock per target_id (FIFO)
      const earlierForSameTarget = requests.find(
        (r) => r.status === 'PENDING' && r.target_id === req.target_id && r.ts < req.ts
      );
      if (earlierForSameTarget) {
        throw new Error(
          `Cần xử lý đề xuất gửi trước cho cùng thành viên trước.`
        );
      }

      pushUndo(`Duyệt đề xuất $`, members);

      const existing = members.find((m) => m.id === req.target_id);
      const isCreateNew = req.changes._action?.new === 'CREATE_MEMBER' || !existing;

      let updatedMember: Member;
      if (isCreateNew && !existing) {
        const draft: any = {
          id: req.target_id,
          ho_ten: 'THÀNH VIÊN MỚI',
          vai_tro: 'xuat_dinh',
          gioi_tinh: 'Nam',
          doi: 1,
          id_bo: '',
          id_chong: '',
          thu_tu: 1,
          trang_thai: 'con_song',
          nam_sinh: '',
          ngay_mat: '',
          ngay_gio_am: '',
          thong_tin_chong: '',
          nghe_nghiep: '',
          noi_cong_tac: '',
          hoc_vi: '',
          hoc_ham: '',
          giai_thuong: '',
          so_dien_thoai: '',
          dia_chi: '',
          ghi_chu: '',
          chua_xac_minh: false,
          id_me: '',
          biet_danh: '',
          noi_an_tang: '',
          link_ban_do: '',
          hien_thi_in: true,
          version: 1,
        };
        for (const col of CSV_COLUMNS) {
          if (req.changes[col] !== undefined) {
            draft[col] = req.changes[col].new;
          }
        }
        updatedMember = normalizeMemberRow(draft);
      } else if (existing) {
        const merged: any = { ...existing };
        for (const [field, delta] of Object.entries(req.changes)) {
          if (field === '_action') continue;
          if (!CSV_COLUMNS.includes(field as CsvColumnKey)) continue;

          const currentVal = String((existing as any)[field] ?? '');
          const oldVal = String(delta.old ?? '');
          const isConflict = currentVal !== oldVal;

          if (isConflict && conflictResolutions[field] === 'keep_current') {
            continue;
          }
          merged[field] = delta.new;
        }
        merged.version = (existing.version || 1) + 1;
        updatedMember = normalizeMemberRow(merged);
      } else {
        throw new Error('Không tìm thấy thành viên mục tiêu.');
      }

      const approveCtx = buildContext({
        source: 'approve_request',
        // Người xác nhận = người gửi đề xuất kèm ghi chú của họ.
        confirmedBy:
          (req.note ? `${req.by} — ${req.note}` : req.by) +
          (opts.disputeReason?.trim()
            ? ` [Phân xử tranh chấp: ${opts.disputeReason.trim()}]`
            : ''),
        requestId: req.req_id,
      });
      const isWifeOrder = req.type === WIFE_ORDER_REQUEST_TYPE;
      let wifeRows: Member[] = [];
      if (isWifeOrder) {
        if (!existing) throw new Error('Không tìm thấy chồng trong đề xuất thứ tự vợ.');
        const oldIds = decodeWifeOrder(req.changes[WIFE_ORDER_CHANGE_FIELD]?.old);
        const newIds = decodeWifeOrder(req.changes[WIFE_ORDER_CHANGE_FIELD]?.new);
        const currentIds = wivesOfHusband(members, req.target_id).map((w) => w.id);
        const sameAs = (ids: string[]) => ids.length === currentIds.length && ids.every((id, i) => id === currentIds[i]);
        if (!sameAs(oldIds) && !sameAs(newIds)) {
          throw new Error('Thứ tự vợ đã thay đổi từ lúc gửi đề xuất. Cần từ chối đề xuất này và gửi lại thứ tự mới.');
        }
        wifeRows = wifeOrderRows(members, req.target_id, newIds);
      }
      const approveRows = isWifeOrder ? wifeRows : withSpouseNoteSync([updatedMember]);
      const approveExpected = new Map<string, number | null>(
        approveRows.map((row) => {
          const cur = members.find((m) => m.id === row.id);
          return [row.id, cur ? cur.version : null];
        }),
      );
      const { droppedIdMe } = await upsertMembersBatch(
        approveRows,
        false,
        approveCtx,
        approveExpected,
      );

      const nextReqs = requests.map((r) =>
        r.req_id === req.req_id ? { ...r, status: 'APPROVED' as const } : r
      );
      setRequests(nextReqs);

      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase
          .from('pending_requests')
          .update({ status: 'APPROVED' })
          .eq('req_id', req.req_id);
        if (error) {
          showToast(`Lỗi cập nhật trạng thái yêu cầu: ${error.message}`, 'error');
          throw error;
        }
      } else {
        persistLocal(undefined, nextReqs);
      }

      // Mục 4: duyệt xong tính lại trạng thái xác nhận (hết tranh chấp /
      // đủ điều kiện chờ duyệt) với danh sách đề xuất mới nhất.
      requestsRef.current = nextReqs;
      // Giữ 3 cột xac_nhan vừa ghi (lệnh 016: sửa sau xác nhận đã bỏ tích).
      membersRef.current = membersRef.current.map((m) => {
        const r = approveRows.find((x) => x.id === m.id);
        return r ? { ...r, xac_nhan: m.xac_nhan, xac_nhan_boi: m.xac_nhan_boi, xac_nhan_luc: m.xac_nhan_luc } : m;
      });
      if (!approveRows.some((r) => r.id === updatedMember.id)) {
        membersRef.current = [...membersRef.current, updatedMember];
      }
      if (req.type !== WIFE_ORDER_REQUEST_TYPE) await reevaluateConfirmation(req.target_id, {
        changedBy: editorName.trim() || 'Admin',
        confirmedBy: `Sau khi duyệt đề xuất $ của ${req.by}${
          opts.disputeReason?.trim() ? ` [Phân xử tranh chấp: ${opts.disputeReason.trim()}]` : ''
        }`,
        requests: nextReqs,
      });

      showToast(
        droppedIdMe
          ? `Đã phê duyệt đề xuất cho ${updatedMember.ho_ten}. Riêng thông tin mẹ cần chạy migration id_me mới đồng bộ được.`
          : `Đã phê duyệt đề xuất cho ${updatedMember.ho_ten} (v${updatedMember.version}).`,
        droppedIdMe ? 'info' : 'success'
      );
    },
    [buildContext, editorName, members, persistLocal, pushUndo, reevaluateConfirmation, requests, showToast, upsertMembersBatch, withSpouseNoteSync]
  );

  // Admin: Reject pending request
  const rejectPendingRequest = useCallback(
    async (req: PendingRequest) => {
      const earlierForSameTarget = requests.find(
        (r) => r.status === 'PENDING' && r.target_id === req.target_id && r.ts < req.ts
      );
      if (earlierForSameTarget) {
        throw new Error(
          `Cần xử lý đề xuất gửi trước cho cùng thành viên trước.`
        );
      }

      const nextReqs = requests.map((r) =>
        r.req_id === req.req_id ? { ...r, status: 'REJECTED' as const } : r
      );
      setRequests(nextReqs);

      if (isSupabaseConfigured && supabase) {
        const { error } = await supabase
          .from('pending_requests')
          .update({ status: 'REJECTED' })
          .eq('req_id', req.req_id);
        if (error) {
          showToast(`Lỗi từ chối yêu cầu: ${error.message}`, 'error');
          throw error;
        }
      } else {
        persistLocal(undefined, nextReqs);
      }

      requestsRef.current = nextReqs;
      if (req.type !== WIFE_ORDER_REQUEST_TYPE) await reevaluateConfirmation(req.target_id, {
        changedBy: editorName.trim() || 'Admin',
        confirmedBy: `Sau khi từ chối đề xuất $ của ${req.by}`,
        requests: nextReqs,
      });
      showToast(`Đã từ chối đề xuất $.`, 'info');
    },
    [editorName, persistLocal, reevaluateConfirmation, requests, showToast]
  );

  // Admin: Direct update 1 or many members (with Undo tracking).
  // ctxPartial: caller khai báo nguồn/người xác nhận; mặc định sửa trực tiếp
  // (người chưa có trong dữ liệu thì source='create', cùng một batch_id).
  const adminUpdateMembers = useCallback(
    async (
      updatedList: Member[],
      actionLabel: string,
      replaceAll = false,
      ctxPartial?: {
        source?: ChangeSource;
        confirmedBy?: string;
        changedBy?: string;
        requestId?: string;
      },
    ) => {
      pushUndo(actionLabel, members);
      const bumped = updatedList.map((m) => ({
        ...normalizeMemberRow(m),
        version: (m.version || 1) + 1,
      }));
      const existingIds = new Set(members.map((m) => m.id));
      const batchId = newBatchId();
      const baseSource: ChangeSource = ctxPartial?.source ?? 'admin_direct';
      const ctxFor = (m: Member): ChangeContext =>
        buildContext({
          // Thêm người mới qua form Admin ghi source='create'; nhập CSV /
          // duyệt đề xuất giữ nguyên nguồn caller đã khai báo.
          source:
            baseSource === 'admin_direct' && !existingIds.has(m.id) ? 'create' : baseSource,
          confirmedBy: ctxPartial?.confirmedBy,
          changedBy: ctxPartial?.changedBy,
          batchId,
          requestId: ctxPartial?.requestId,
        });
      const rowsToWrite = withSpouseNoteSync(bumped, replaceAll);
      // Khóa theo phiên bản: version đã đọc của từng hàng (người mới = null).
      // Hàng phối ngẫu do đồng bộ ghi chú thêm vào lấy version hiện tại.
      const currentById = new Map(members.map((m) => [m.id, m]));
      const readVersionById = new Map(updatedList.map((m) => [m.id, m.version || 1]));
      const expectedVersions = new Map<string, number | null>(
        rowsToWrite.map((row) => [
          row.id,
          currentById.has(row.id)
            ? (readVersionById.get(row.id) ?? currentById.get(row.id)!.version)
            : null,
        ]),
      );
      const { droppedIdMe } = await upsertMembersBatch(
        rowsToWrite,
        replaceAll,
        ctxFor,
        expectedVersions,
      );
      showToast(
        droppedIdMe
          ? `Đã lưu: ${actionLabel}. Riêng thông tin mẹ cần chạy migration id_me mới đồng bộ được.`
          : `Đã lưu: ${actionLabel}`,
        droppedIdMe ? 'info' : 'success',
      );
    },
    [buildContext, members, pushUndo, showToast, upsertMembersBatch, withSpouseNoteSync]
  );

  /**
   * Lệnh 021 lần 3: Thành viên tích chọn con của một người vợ rồi xác nhận
   * (áp dụng ngay). RLS và save_members chỉ cho Admin ghi members, nên
   * Thành viên ghi qua RPC set_child_mother (security definer, chỉ đổi
   * id_me, kiểm con đúng của chồng mẹ này, khóa version, ghi tên người xác
   * nhận vào nhật ký). Không cập nhật lạc quan: chỉ đổi màn hình theo các
   * hàng máy chủ trả về, lỗi thì màn hình giữ nguyên như trước khi bấm.
   */
  const memberSetChildMother = useCallback(
    async (
      mother: Member,
      changes: { child: Member; motherId: string }[],
      byName: string,
      note: string,
    ) => {
      const clean = byName.trim().replace(/\s+/g, ' ');
      if (!clean) throw new Error('Vui lòng gõ họ tên người xác nhận trước khi xác nhận.');
      if (!changes.length) return;
      if (!isSupabaseConfigured || !supabase) {
        // Chế độ chạy thử không có máy chủ: ghi local như Admin.
        await adminUpdateMembers(motherConfirmRows(changes), note, false, {
          source: 'member_confirm',
          changedBy: clean,
          confirmedBy: note,
        });
        return;
      }
      const payload = changes.map(({ child, motherId }) => ({
        id: child.id,
        assign: motherId === mother.id,
        version: child.version || 1,
      }));
      const { data, error } = await supabase.rpc('set_child_mother', {
        p_mother_id: mother.id,
        p_changes: payload,
        p_ten: clean,
        p_note: note,
        p_batch_id: newBatchId(),
      });
      if (error) {
        const msg = error.message ?? '';
        if (error.code === 'PGRST202' || error.code === '42883' || /set_child_mother/.test(msg)) {
          throw new Error('Cần chạy lại supabase/schema.sql để bật nút gán con cho Thành viên.');
        }
        if (/vua doi/i.test(msg)) {
          await fetchFreshMembers();
          throw new Error('Dữ liệu vừa đổi trên máy khác. Đã tải bản mới, hãy xem lại rồi bấm xác nhận lại.');
        }
        throw new Error(`Không áp dụng được gán con: ${msg}`);
      }
      type Row = {
        id: string;
        version: number;
        id_me: string | null;
        xac_nhan: XacNhanStatus | null;
        xac_nhan_boi: string | null;
        xac_nhan_luc: string | null;
      };
      const rows: Row[] = Array.isArray(data) ? (data as Row[]) : data ? [data as Row] : [];
      const byId = new Map(rows.map((r) => [String(r.id), r]));
      const apply = (m: Member): Member => {
        const r = byId.get(m.id);
        if (!r) return m;
        return {
          ...m,
          id_me: r.id_me ?? '',
          version: typeof r.version === 'number' ? r.version : (m.version || 1) + 1,
          xac_nhan: r.xac_nhan ?? m.xac_nhan,
          xac_nhan_boi: r.xac_nhan_boi ?? m.xac_nhan_boi,
          xac_nhan_luc: r.xac_nhan_luc ? String(r.xac_nhan_luc) : (m.xac_nhan_luc ?? null),
        };
      };
      membersRef.current = membersRef.current.map(apply);
      setMembers((prev) => prev.map(apply));
      showToast(`Đã áp dụng ${rows.length} thay đổi gán con cho ${mother.ho_ten} — ${clean}.`, 'success');
    },
    [adminUpdateMembers, fetchFreshMembers, showToast],
  );

  // Admin: Delete a member (optional safeguard with Undo)
  const adminDeleteMember = useCallback(
    async (
      memberId: string,
      ctxPartial?: { confirmedBy?: string; changedBy?: string },
    ) => {
      const target = members.find((m) => m.id === memberId);
      if (!target) return;
      pushUndo(`Xóa thẻ ${target.ho_ten}`, members);

      // Xoá người thì đóng hở thứ tự: anh chị em sau dịch -1, ghi kèm
      // để nhật ký thu_tu khớp dữ liệu (không sắp lại theo tuổi).
      const shifted = applySiblingOrderShift(members, [], [memberId]);
      const prevById = new Map(members.map((m) => [m.id, m]));
      const shiftedRows = shifted.changedRows.map((row) => ({
        ...row,
        version: (prevById.get(row.id)?.version || 1) + 1,
      }));
      const shiftedById = new Map(shiftedRows.map((m) => [m.id, m]));
      const next = shifted.members.map((m) => shiftedById.get(m.id) ?? m);
      membersRef.current = next;
      setMembers(next);

      if (isSupabaseConfigured && supabase) {
        const deleteCtx = buildContext({
          source: 'delete',
          confirmedBy: ctxPartial?.confirmedBy,
          changedBy: ctxPartial?.changedBy,
        });
        await deleteMembersWithContext([memberId], deleteCtx);
        if (shiftedRows.length > 0) {
          await upsertMemberRowsToSupabase(shiftedRows, deleteCtx);
        }
      } else {
        persistLocal(next);
      }
      showToast(`Đã xóa thẻ ${target.ho_ten}. Có thể bấm Hoàn tác nếu nhầm.`, 'info');
    },
    [buildContext, deleteMembersWithContext, members, persistLocal, pushUndo, showToast, upsertMemberRowsToSupabase]
  );

  // Admin: Undo last action (nhật ký ghi source='undo', cùng một batch_id)
  const undoLastAction = useCallback(async () => {
    if (undoStack.length === 0) return;
    const [latest, ...rest] = undoStack;
    setUndoStack(rest);

    const prevMap = new Map(latest.previousMembers.map((m) => [m.id, m]));
    const currMap = new Map(members.map((m) => [m.id, m]));

    // Find rows that changed or were removed
    const toUpsert: Member[] = [];
    for (const pm of latest.previousMembers) {
      const cm = currMap.get(pm.id);
      if (!cm || JSON.stringify(cm) !== JSON.stringify(pm)) {
        toUpsert.push({ ...pm, version: (cm?.version ?? pm.version) + 1 });
      }
    }

    // Find rows that were newly added after snapshot and should be deleted
    const addedIds: string[] = [];
    for (const cm of members) {
      if (!prevMap.has(cm.id)) addedIds.push(cm.id);
    }

    setMembers(latest.previousMembers);

    if (isSupabaseConfigured && supabase) {
      const undoCtx = buildContext({
        source: 'undo',
        confirmedBy: `Hoàn tác: ${latest.label}`,
      });
      if (toUpsert.length > 0) {
        const undoExpected = new Map<string, number | null>(
          toUpsert.map((row) => {
            const cur = currMap.get(row.id);
            return [row.id, cur ? cur.version : null];
          }),
        );
        await saveRowsVersionChecked(toUpsert, undoCtx, undoExpected);
      }
      if (addedIds.length > 0) {
        await deleteMembersWithContext(addedIds, undoCtx);
      }
    } else {
      persistLocal(latest.previousMembers);
    }

    showToast(`↩ Đã hoàn tác: ${latest.label}`, 'info');
  }, [buildContext, deleteMembersWithContext, members, persistLocal, saveRowsVersionChecked, showToast, undoStack]);

  // ===== Nhật ký sửa: đọc member_changes (chỉ đọc) =====
  // Chưa có bảng (chưa chạy migration) thì available=false để giao diện hiện
  // thông báo kích hoạt, app chạy như cũ — không ném lỗi.

  /** Lịch sử của một người, mới nhất trước. */
  const fetchMemberChanges = useCallback(
    async (memberId: string, limit = 200): Promise<MemberChangesResult> => {
      if (!isSupabaseConfigured || !supabase) return { available: false, rows: [] };
      const { data, error } = await supabase
        .from('member_changes')
        .select('*')
        .eq('member_id', memberId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) {
        if (!isMissingMemberChangesTableError(error)) {
          console.warn('Không đọc được nhật ký sửa:', error.message);
        }
        return { available: false, rows: [] };
      }
      return { available: true, rows: (data ?? []).map(normalizeMemberChangeRow) };
    },
    [],
  );

  /** Lịch sử tổng cho modal Admin: lọc ngày / người sửa / nguồn, tối đa 200 dòng mới nhất. */
  const fetchChangeHistory = useCallback(
    async (filters: {
      fromDate?: string;
      toDate?: string;
      changedBy?: string;
      source?: string;
      limit?: number;
    } = {}): Promise<MemberChangesResult> => {
      if (!isSupabaseConfigured || !supabase) return { available: false, rows: [] };
      let query = supabase
        .from('member_changes')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(filters.limit ?? 200);
      if (filters.fromDate) query = query.gte('created_at', `${filters.fromDate}T00:00:00`);
      if (filters.toDate) query = query.lte('created_at', `${filters.toDate}T23:59:59.999`);
      if (filters.changedBy?.trim()) query = query.ilike('changed_by', `%${filters.changedBy.trim()}%`);
      if (filters.source) query = query.eq('source', filters.source);
      const { data, error } = await query;
      if (error) {
        if (!isMissingMemberChangesTableError(error)) {
          console.warn('Không đọc được nhật ký sửa:', error.message);
        }
        return { available: false, rows: [] };
      }
      return { available: true, rows: (data ?? []).map(normalizeMemberChangeRow) };
    },
    [],
  );

  /** Toàn bộ nhật ký để xuất kèm CSV (đọc theo trang 1000 dòng). */
  const fetchAllMemberChanges = useCallback(async (): Promise<MemberChangesResult> => {
    if (!isSupabaseConfigured || !supabase) return { available: false, rows: [] };
    const rows: MemberChange[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('member_changes')
        .select('*')
        .order('created_at', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) {
        if (!isMissingMemberChangesTableError(error)) {
          console.warn('Không đọc được nhật ký sửa:', error.message);
        }
        return { available: false, rows: [] };
      }
      const page = (data ?? []).map(normalizeMemberChangeRow);
      rows.push(...page);
      if (page.length < PAGE) break;
    }
    return { available: true, rows };
  }, []);

  /** Lịch sử của nhiều người cùng lúc (gắn cờ Lùi phiên bản ở màn hình So sánh). */
  const fetchChangesForMembers = useCallback(
    async (memberIds: string[]): Promise<MemberChangesResult> => {
      if (!isSupabaseConfigured || !supabase || memberIds.length === 0) {
        return { available: isSupabaseConfigured, rows: [] };
      }
      const rows: MemberChange[] = [];
      const CHUNK = 100;
      for (let i = 0; i < memberIds.length; i += CHUNK) {
        const { data, error } = await supabase
          .from('member_changes')
          .select('*')
          .in('member_id', memberIds.slice(i, i + CHUNK))
          .order('created_at', { ascending: false })
          .limit(5000);
        if (error) {
          if (!isMissingMemberChangesTableError(error)) {
            console.warn('Không đọc được nhật ký sửa:', error.message);
          }
          return { available: false, rows: [] };
        }
        rows.push(...(data ?? []).map(normalizeMemberChangeRow));
      }
      return { available: true, rows };
    },
    [],
  );

  /** Thay đổi kể từ một mốc thời gian (xuất kèm thay-doi-tu-ban-truoc.csv). */
  const fetchChangesSince = useCallback(
    async (sinceIso: string | null): Promise<MemberChangesResult> => {
      if (!isSupabaseConfigured || !supabase) return { available: false, rows: [] };
      let query = supabase
        .from('member_changes')
        .select('*')
        .order('created_at', { ascending: true })
        .limit(5000);
      if (sinceIso) query = query.gt('created_at', sinceIso);
      const { data, error } = await query;
      if (error) {
        if (!isMissingMemberChangesTableError(error)) {
          console.warn('Không đọc được nhật ký sửa:', error.message);
        }
        return { available: false, rows: [] };
      }
      return { available: true, rows: (data ?? []).map(normalizeMemberChangeRow) };
    },
    [],
  );

  /**
   * Mốc lần xuất CSV gần nhất: ưu tiên bảng exports trên Supabase (mọi máy
   * cùng thấy), chưa có bảng thì dùng localStorage của máy này.
   */
  const getLastExportAt = useCallback(async (): Promise<string | null> => {
    if (isSupabaseConfigured && supabase) {
      const { data, error } = await supabase
        .from('exports')
        .select('created_at')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!error && data?.created_at) return String(data.created_at);
    }
    try {
      return localStorage.getItem(LS_LAST_EXPORT_KEY);
    } catch {
      return null;
    }
  }, []);

  /** Ghi một dòng vào bảng exports mỗi lần xuất (chưa có bảng thì lưu local). */
  const recordExport = useCallback(async (record: ExportRecord): Promise<void> => {
    try {
      localStorage.setItem(LS_LAST_EXPORT_KEY, new Date().toISOString());
    } catch {
      // ignore storage errors
    }
    if (!isSupabaseConfigured || !supabase) return;
    const row: Record<string, unknown> = {
      file_name: record.fileName,
      people_count: record.peopleCount,
      changes_count: record.changesCount,
      exported_by: record.exportedBy,
    };
    if (record.note?.trim()) row.note = record.note.trim();
    let { error } = await supabase.from('exports').insert(row);
    if (error && 'note' in row && /note/.test(error.message)) {
      // Chưa chạy migration mục 4 (exports chưa có cột note): ghi không kèm
      // ghi chú; lý do bản cuối vẫn nằm trong nhật ký member_changes.
      const { note: _note, ...withoutNote } = row;
      ({ error } = await supabase.from('exports').insert(withoutNote));
    }
    if (error) {
      // Chưa chạy migration mục 2 (chưa có bảng exports): mốc xuất đã lưu
      // localStorage ở trên, không chặn việc xuất file.
      console.warn('Chưa ghi được dòng exports:', error.message);
    }
  }, []);

  /**
   * Chuẩn bị dữ liệu sắp ghi trước khi So sánh: đồng bộ ghi chú phối ngẫu
   * khi đổi tên để thay đổi ghi chú cũng hiện trên màn hình So sánh.
   */
  const prepareProposedWithSpouseSync = useCallback(
    (proposed: Member[], replaceAll = false): Member[] => withSpouseNoteSync(proposed, replaceAll),
    [withSpouseNoteSync],
  );

  /**
   * Ghi theo kế hoạch đã xác nhận ở màn hình So sánh (nhập CSV, bảng Excel,
   * nối/ngắt nhánh, hoàn tác). Ghi database trước (khóa version), thành công
   * mới cập nhật trạng thái local; lệch version thì đọc lại bản mới và ném
   * VersionConflictError để giao diện mở lại So sánh.
   */
  const commitComparedChanges = useCallback(
    async (params: {
      plan: SelectedWritePlan;
      label: string;
      source: ChangeSource;
      confirmedBy: string;
      changedBy?: string;
      /** Hoàn tác: lấy thao tác khỏi ngăn xếp hoàn tác sau khi ghi xong. */
      consumeUndo?: boolean;
    }): Promise<void> => {
      const { plan, label } = params;
      if (plan.rowsToWrite.length === 0 && plan.deleteIds.length === 0) return;
      if (!params.consumeUndo) pushUndo(label, members);
      const ctx = buildContext({
        source: params.source,
        confirmedBy: plan.bypassNote
          ? `${plan.bypassNote} ${params.confirmedBy}`
          : params.confirmedBy,
        changedBy: params.changedBy,
      });
      // Người mới trong đợt nhập/sửa ghi source='create' như đường cũ,
      // trừ nhập CSV/hoàn tác giữ nguyên nguồn đã khai báo.
      const existingIds = new Set(members.map((m) => m.id));
      const ctxFor = (m: Member): ChangeContext =>
        params.source === 'admin_direct' && !existingIds.has(m.id)
          ? { ...ctx, source: 'create' }
          : ctx;

      if (isSupabaseConfigured && supabase) {
        try {
          if (plan.rowsToWrite.length > 0) {
            await saveRowsVersionChecked(plan.rowsToWrite, ctxFor, plan.expectedVersions);
          }
          if (plan.deleteIds.length > 0) {
            await deleteMembersWithContext(plan.deleteIds, ctx);
          }
        } catch (err) {
          if (err instanceof VersionConflictError) {
            await fetchFreshMembers();
            showToast(err.message, 'error');
          }
          throw err;
        }
      }

      const writtenById = new Map(
        plan.rowsToWrite.map((row) => [
          row.id,
          { ...row, version: (plan.expectedVersions.get(row.id) ?? 0) + 1 },
        ]),
      );
      const deleteSet = new Set(plan.deleteIds);
      setMembers((prev) => {
        const next = prev
          .filter((m) => !deleteSet.has(m.id))
          .map((m) => writtenById.get(m.id) ?? m);
        for (const row of writtenById.values()) {
          if (!prev.some((m) => m.id === row.id)) next.push(row);
        }
        return next;
      });
      if (params.consumeUndo) {
        setUndoStack((prev) => prev.slice(1));
      }
      if (!isSupabaseConfigured) {
        // Local: lưu trạng thái mới nhất sau khi setMembers (tính lại từ members).
        const next = members
          .filter((m) => !deleteSet.has(m.id))
          .map((m) => writtenById.get(m.id) ?? m);
        for (const row of writtenById.values()) {
          if (!members.some((m) => m.id === row.id)) next.push(row);
        }
        persistLocal(next);
      }
      showToast(`Đã lưu: ${label}`, 'success');
    },
    [
      buildContext,
      deleteMembersWithContext,
      fetchFreshMembers,
      members,
      persistLocal,
      pushUndo,
      saveRowsVersionChecked,
      showToast,
    ],
  );

  // Generate clean next ID when adding a new member
  const generateNextMemberId = useCallback(
    (doi: number, vaiTro: Member['vai_tro'], husbandId?: string) => {
      const existingIds = new Set(members.map((m) => m.id));
      if (vaiTro === 'vo_dau' && husbandId) {
        let idx = 1;
        while (existingIds.has(`${husbandId}_V${idx}`)) idx++;
        return `${husbandId}_V${idx}`;
      }
      let num = 1;
      const prefix = `D${doi}_`;
      for (const m of members) {
        if (m.id.startsWith(prefix) && !m.id.includes('_V')) {
          const parsed = parseInt(m.id.slice(prefix.length), 10);
          if (!Number.isNaN(parsed) && parsed >= num) num = parsed + 1;
        }
      }
      while (existingIds.has(`${prefix}${String(num).padStart(3, '0')}`)) num++;
      return `${prefix}${String(num).padStart(3, '0')}`;
    },
    [members]
  );

  // ===== Bản Nâng cấp: ảnh đại diện / kho ảnh / ký ức & lời kể =====
  // Chỉ Admin gọi các hàm ghi này (giao diện đã chặn theo role); Thành viên
  // chỉ xem/nghe. Bảng/bucket chưa có thì hàm ném lỗi tiếng Việt rõ ràng.

  /** Map member_id → URL ảnh đại diện (mới nhất) cho ô cây + bản in. */
  const avatarUrls = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of media) {
      if (item.kind === 'avatar' && item.url) map.set(item.member_id, item.url);
    }
    return map;
  }, [media]);

  const requireMediaTables = useCallback(() => {
    if (!isSupabaseConfigured || !supabase) {
      throw new Error('Chưa nối Supabase nên tính năng ảnh/ký ức chưa dùng được.');
    }
    if (!mediaAvailable) {
      throw new Error('Chưa bật ảnh và ghi âm trên Supabase: Admin chạy lại supabase/schema.sql (tạo bảng member_media và kho ảnh gia-pha-media).');
    }
    return supabase;
  }, [mediaAvailable]);

  /** Admin: tải/thay ảnh đại diện (nén 1024px để xem lớn rõ mặt). Ảnh cũ bị xóa khỏi kho. */
  const uploadAvatar = useCallback(
    async (memberId: string, file: File) => {
      const sb = requireMediaTables();
      // Lệnh 031: ảnh đại diện đang chờ Admin duyệt xóa thì chưa đổi được.
      if (media.some((x) => x.member_id === memberId && x.kind === 'avatar' && isChoXoa(x))) {
        throw new Error(CHO_XOA_THONG_BAO);
      }
      const blob = await compressImage(file, 1024);
      const url = await uploadMediaFile(memberId, 'avatar', blob);
      if (role === 'member') {
        // Lệnh 004: Thành viên qua RPC, bắt buộc tên người tải, ghi lịch sử.
        let ten = editorName.trim();
        if (!ten) {
          ten = (window.prompt('Bạn là ai? Nhập họ tên người tải ảnh đại diện:') ?? '').trim();
          if (!ten) {
            await deleteMediaFile(url);
            throw new Error('Phải điền tên người tải ảnh đại diện.');
          }
          setEditorName(ten);
        }
        const { error: rpcError } = await sb.rpc('set_member_avatar', {
          p_member_id: memberId,
          p_avatar_url: url,
          p_ten_nguoi_tai: ten,
        });
        if (rpcError) {
          await deleteMediaFile(url);
          throw new Error(
            /cho duyet xoa/i.test(rpcError.message) ? CHO_XOA_THONG_BAO : `Không lưu được ảnh đại diện: ${rpcError.message}`,
          );
        }
        const signedAvatar = await signedMediaUrl(url);
        // Lệnh 031: lấy đúng mã ảnh trên máy chủ (để bấm xóa ngay sau khi tải vẫn đúng ảnh).
        const { data: realRow } = await sb
          .from('member_media')
          .select('*')
          .eq('member_id', memberId)
          .eq('kind', 'avatar')
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        setMedia((prev) => [
          ...prev.filter((x) => !(x.member_id === memberId && x.kind === 'avatar')),
          normalizeMediaRow(
            realRow
              ? { ...realRow, url: signedAvatar }
              : { id: `avatar-${memberId}-${Date.now()}`, member_id: memberId, kind: 'avatar', url: signedAvatar, caption: '', created_at: new Date().toISOString() },
          ),
        ]);
        showToast('Đã cập nhật ảnh đại diện.', 'success');
        return;
      }
      const { data, error } = await sb
        .from('member_media')
        .insert({ member_id: memberId, kind: 'avatar', url, caption: '' })
        .select('*')
        .single();
      if (error) {
        await deleteMediaFile(url);
        throw new Error(`Không lưu được ảnh đại diện: ${error.message}`);
      }
      const oldAvatars = media.filter((x) => x.member_id === memberId && x.kind === 'avatar');
      setMedia((prev) => [
        ...prev.filter((x) => !(x.member_id === memberId && x.kind === 'avatar')),
        normalizeMediaRow(data),
      ]);
      for (const old of oldAvatars) {
        await sb.from('member_media').delete().eq('id', old.id);
        await deleteMediaFile(old.url);
      }
      showToast('Đã cập nhật ảnh đại diện.', 'success');
    },
    [editorName, media, requireMediaTables, role, setEditorName, showToast],
  );

  /** Admin: gỡ ảnh đại diện. */
  const removeAvatar = useCallback(
    async (memberId: string) => {
      const sb = requireMediaTables();
      const olds = media.filter((x) => x.member_id === memberId && x.kind === 'avatar');
      setMedia((prev) => prev.filter((x) => !(x.member_id === memberId && x.kind === 'avatar')));
      for (const old of olds) {
        await sb.from('member_media').delete().eq('id', old.id);
        await deleteMediaFile(old.url);
      }
      showToast('Đã gỡ ảnh đại diện.', 'info');
    },
    [media, requireMediaTables, showToast],
  );

  /** Admin: tải nhiều ảnh tư liệu (nén 1600px), chú thích chung cho đợt tải. */
  const addPhotos = useCallback(
    async (memberId: string, files: File[], caption: string) => {
      const sb = requireMediaTables();
      const added: MemberMedia[] = [];
      for (const file of files) {
        const blob = await compressImage(file, 1600);
        const url = await uploadMediaFile(memberId, 'photo', blob);
        const { data, error } = await sb
          .from('member_media')
          .insert({ member_id: memberId, kind: 'photo', url, caption: caption.trim() })
          .select('*')
          .single();
        if (error) {
          await deleteMediaFile(url);
          throw new Error(`Không lưu được ảnh tư liệu: ${error.message}`);
        }
        added.push(normalizeMediaRow(data));
      }
      const resolvedAdded = await resolveMediaUrls(added);
      setMedia((prev) => upsertMediaById(prev, resolvedAdded)); // lệnh 027: không trùng với realtime
      showToast(`Đã thêm ${added.length} ảnh tư liệu.`, 'success');
    },
    [requireMediaTables, showToast],
  );

  /**
   * Lệnh 013: thêm ảnh vị trí mộ (Thành viên + Admin) qua RPC add_grave_photo:
   * bắt buộc tên người tải, tối đa 2 ảnh/người (Ảnh mộ, Ảnh bia mộ — lệnh 024), ghi lịch sử. Gỡ ảnh: Admin
   * dùng deleteMedia như ảnh tư liệu.
   */
  const addGravePhoto = useCallback(
    async (memberId: string, file: File, caption: string, replace?: MemberMedia) => {
      const sb = requireMediaTables();
      if (role !== 'admin' && role !== 'member') throw new Error('Cần đăng nhập để thêm ảnh mộ.');
      // Lệnh 024: 2 ô có nhãn (Ảnh mộ, Ảnh bia mộ); caption chính là nhãn ô.
      const slot = slotFromCaption(caption);
      if (!slot) throw new Error('Chọn ô "Ảnh mộ" hoặc "Ảnh bia mộ" để thêm ảnh.');
      const graveRows = media.filter((x) => x.member_id === memberId && x.kind === 'mo');
      // Lệnh 028: "Thay ảnh". Admin: ảnh cũ bị gỡ sau khi ảnh mới lưu xong.
      // Lệnh 031: thay ảnh không cần duyệt. Thành viên thay qua RPC thay_anh_mo:
      // ảnh cũ ra khỏi ô ngay (file cũ vẫn giữ trong kho, có ghi lịch sử).
      // Ảnh đang chờ Admin duyệt xóa thì không thêm/thay vào ô đó.
      const isAdminReplace = Boolean(replace) && role === 'admin';
      if (replace && isChoXoa(replace)) throw new Error(CHO_XOA_THONG_BAO);
      const slotProblem = graveSlotProblem(graveRows, slot, Boolean(replace));
      if (slotProblem) throw new Error(slotProblem);
      // Admin thay khi máy chủ đã đủ 3 ảnh: gỡ ảnh cũ trước để chừa chỗ.
      let oldRemovedFirst = false;
      if (isAdminReplace && replace && graveRealCount(graveRows) >= SERVER_MAX_GRAVE_ROWS) {
        const { error: delErr } = await sb.from('member_media').delete().eq('id', replace.id);
        if (delErr) throw new Error(`Không gỡ được ảnh cũ: ${delErr.message}`);
        setMedia((prev) => prev.filter((x) => x.id !== replace.id));
        await deleteMediaFile(replace.url);
        oldRemovedFirst = true;
      }
      caption = graveSlotLabel(slot);
      let ten = editorName.trim();
      if (!ten) {
        ten = (window.prompt('Bạn là ai? Nhập họ tên người tải ảnh mộ:') ?? '').trim();
        if (!ten) throw new Error('Phải điền tên người tải ảnh.');
        setEditorName(ten);
      }
      const blob = await compressGravePhoto(file);
      const url = await uploadMediaFile(memberId, 'mo', blob);
      // Lệnh 031: Thành viên thay ảnh = 1 lệnh trên máy chủ (gỡ ảnh cũ khỏi ô + lưu ảnh mới).
      if (replace && role === 'member') {
        const { data: thayId, error: thayErr } = await sb.rpc('thay_anh_mo', {
          p_member_id: memberId,
          p_old_id: replace.id,
          p_url: url,
          p_caption: caption.trim(),
          p_ten_nguoi_tai: ten,
        });
        if (!thayErr) {
          const signedThay = await signedMediaUrl(url);
          setMedia((prev) => upsertMediaById(prev.filter((x) => x.id !== replace.id), [
            normalizeMediaRow({
              id: String(thayId ?? `mo-${memberId}-${Date.now()}`),
              member_id: memberId,
              kind: 'mo',
              url: signedThay,
              caption: caption.trim(),
              created_at: new Date().toISOString(),
            }),
          ]));
          showToast('Đã thay ảnh mộ.', 'success');
          return;
        }
        if (/cho duyet xoa/i.test(thayErr.message)) {
          await deleteMediaFile(url);
          throw new Error(CHO_XOA_THONG_BAO);
        }
        if (!/thay_anh_mo|schema cache|could not find/i.test(thayErr.message)) {
          await deleteMediaFile(url);
          throw new Error(`Không thay được ảnh mộ: ${thayErr.message}`);
        }
        // Chưa chạy SQL 031: làm như lệnh 028 (thêm ảnh mới, ảnh cũ chờ Admin gỡ).
      }
      const { data: newId, error: rpcError } = await sb.rpc('add_grave_photo', {
        p_member_id: memberId,
        p_url: url,
        p_caption: caption.trim(),
        p_ten_nguoi_tai: ten,
      });
      if (rpcError) {
        await deleteMediaFile(url);
        const missing = /add_grave_photo|schema cache|could not find/i.test(rpcError.message);
        throw new Error(
          missing
            ? 'Ảnh mộ chưa kích hoạt — Admin cần chạy supabase/migrations/0001_nhap_lieu.sql trên Supabase.'
            : /Toi da 3/.test(rpcError.message)
              ? replace
                ? 'Còn ảnh cũ chưa gỡ nên chưa thay được. Nhờ Admin chạy SQL 031 hoặc gỡ ảnh cũ trong mục Mộ phần.'
                : 'Mỗi người tối đa 2 ảnh mộ (Ảnh mộ và Ảnh bia mộ).'
              : `Không lưu được ảnh mộ: ${rpcError.message}`,
        );
      }
      const signed = await signedMediaUrl(url);
      // Lệnh 027: thêm theo id, realtime có thể đã thêm đúng ảnh này rồi.
      setMedia((prev) => upsertMediaById(prev, [
        normalizeMediaRow({
          id: String(newId ?? `mo-${memberId}-${Date.now()}`),
          member_id: memberId,
          kind: 'mo',
          url: signed,
          caption: caption.trim(),
          created_at: new Date().toISOString(),
        }),
      ]));
      if (isAdminReplace && replace && !oldRemovedFirst) {
        const { error: delErr } = await sb.from('member_media').delete().eq('id', replace.id);
        if (delErr) {
          showToast(`Đã thay ảnh, nhưng chưa gỡ được ảnh cũ: ${delErr.message}`, 'error');
          return;
        }
        setMedia((prev) => prev.filter((x) => x.id !== replace.id));
        await deleteMediaFile(replace.url);
      }
      showToast(
        !replace
          ? 'Đã thêm ảnh mộ.'
          : role === 'admin'
            ? 'Đã thay ảnh mộ.'
            : 'Đã thay ảnh. Ảnh cũ chờ Admin gỡ.',
        'success',
      );
    },
    [editorName, media, requireMediaTables, role, setEditorName, showToast],
  );

  /** Admin: sửa chú thích 1 ảnh. */
  const updateMediaCaption = useCallback(
    async (mediaId: string, caption: string) => {
      const sb = requireMediaTables();
      const { error } = await sb
        .from('member_media')
        .update({ caption: caption.trim() })
        .eq('id', mediaId);
      if (error) throw new Error(`Không lưu được chú thích: ${error.message}`);
      setMedia((prev) => prev.map((x) => (x.id === mediaId ? { ...x, caption: caption.trim() } : x)));
    },
    [requireMediaTables],
  );

  /** Admin: xóa 1 ảnh/ghi âm khỏi kho + bảng. */
  const deleteMedia = useCallback(
    async (item: MemberMedia) => {
      const sb = requireMediaTables();
      const { error } = await sb.from('member_media').delete().eq('id', item.id);
      if (error) throw new Error(`Không xóa được: ${error.message}`);
      setMedia((prev) => prev.filter((x) => x.id !== item.id));
      await deleteMediaFile(item.url);
      showToast('Đã xóa ảnh.', 'info');
    },
    [requireMediaTables, showToast],
  );

  /**
   * Lệnh 031: nút xóa ở góc ảnh mộ / ảnh bia mộ / ảnh đại diện.
   * Admin: xóa ngay. Thành viên: gửi đề xuất xóa (RPC de_xuat_xoa_anh), ảnh vẫn
   * hiện kèm dòng "Chờ Admin duyệt xóa"; trong lúc chờ không thay/tải vào ô đó.
   */
  const xoaAnh = useCallback(
    async (item: MemberMedia) => {
      const sb = requireMediaTables();
      if (role === 'admin') {
        const { error } = await sb.from('member_media').delete().eq('id', item.id);
        if (error) throw new Error(`Không xóa được ảnh: ${error.message}`);
        setMedia((prev) => prev.filter((x) => x.id !== item.id));
        await deleteMediaFile(item.url);
        showToast('Đã xóa ảnh.', 'info');
        return;
      }
      if (role !== 'member') throw new Error('Cần đăng nhập để xóa ảnh.');
      if (isChoXoa(item)) throw new Error('Ảnh này đã gửi đề xuất xóa, đang chờ Admin duyệt.');
      let ten = editorName.trim();
      if (!ten) {
        ten = (window.prompt('Bạn là ai? Nhập họ tên người đề xuất xóa ảnh:') ?? '').trim();
        if (!ten) throw new Error('Phải điền tên người đề xuất xóa ảnh.');
        setEditorName(ten);
      }
      const { error } = await sb.rpc('de_xuat_xoa_anh', { p_media_id: item.id, p_ten_nguoi_de_xuat: ten });
      if (error) {
        throw new Error(
          /de_xuat_xoa_anh|schema cache|could not find/i.test(error.message)
            ? 'Xóa ảnh chưa kích hoạt — Admin cần chạy supabase/migrations/0002_xoa_anh.sql trên Supabase.'
            : `Không gửi được đề xuất xóa ảnh: ${error.message}`,
        );
      }
      const luc = new Date().toISOString();
      setMedia((prev) => prev.map((x) => (x.id === item.id ? { ...x, xoa_de_xuat_boi: ten, xoa_de_xuat_luc: luc } : x)));
      showToast('Đã gửi đề xuất xóa ảnh. Admin duyệt xong ô sẽ trống để tải ảnh mới.', 'success');
    },
    [editorName, requireMediaTables, role, setEditorName, showToast],
  );

  /** Lệnh 031 (Admin): duyệt đề xuất xóa ảnh = xóa ảnh khỏi bảng và kho. */
  const duyetXoaAnh = useCallback(
    async (item: MemberMedia) => {
      const sb = requireMediaTables();
      const { error } = await sb.from('member_media').delete().eq('id', item.id);
      if (error) throw new Error(`Không xóa được ảnh: ${error.message}`);
      setMedia((prev) => prev.filter((x) => x.id !== item.id));
      await deleteMediaFile(item.url);
      showToast('Đã duyệt xóa ảnh. Ô ảnh đã trống để tải ảnh mới.', 'success');
    },
    [requireMediaTables, showToast],
  );

  /** Lệnh 031 (Admin): không đồng ý xóa — giữ ảnh, bỏ dòng chờ xóa. */
  const giuAnh = useCallback(
    async (item: MemberMedia) => {
      const sb = requireMediaTables();
      const { error } = await sb
        .from('member_media')
        .update({ xoa_de_xuat_boi: '', xoa_de_xuat_luc: null })
        .eq('id', item.id);
      if (error) throw new Error(`Không bỏ được đề xuất xóa: ${error.message}`);
      setMedia((prev) => prev.map((x) => (x.id === item.id ? { ...x, xoa_de_xuat_boi: '', xoa_de_xuat_luc: '' } : x)));
      showToast('Đã giữ ảnh.', 'info');
    },
    [requireMediaTables, showToast],
  );

  /**
   * Admin: thêm/sửa bài ký ức & lời kể. `audioBlob` (ghi âm mới hoặc file
   * tải lên) được tải lên kho trước; `removeAudio` gỡ ghi âm hiện có.
   */
  const saveStory = useCallback(
    async (params: {
      id?: string;
      memberId: string;
      title: string;
      content: string;
      audioBlob?: Blob | null;
      removeAudio?: boolean;
    }) => {
      if (!isSupabaseConfigured || !supabase) {
        throw new Error('Chưa nối Supabase nên tính năng ký ức & lời kể chưa dùng được.');
      }
      if (!storiesAvailable) {
        throw new Error('Chưa bật ký ức và lời kể trên Supabase: Admin chạy lại supabase/schema.sql (tạo bảng member_stories).');
      }
      const sb = supabase;
      const existing = params.id ? stories.find((s) => s.id === params.id) : undefined;
      let audioUrl = existing?.audio_url ?? '';
      if (params.audioBlob) {
        audioUrl = await uploadMediaFile(params.memberId, 'audio', params.audioBlob);
      } else if (params.removeAudio) {
        audioUrl = '';
      }
      const row = {
        member_id: params.memberId,
        title: params.title.trim(),
        content: params.content.trim(),
        audio_url: audioUrl,
      };
      const query = existing
        ? sb.from('member_stories').update(row).eq('id', existing.id).select('*').single()
        : sb.from('member_stories').insert(row).select('*').single();
      const { data, error } = await query;
      if (error) {
        if (params.audioBlob) await deleteMediaFile(audioUrl);
        throw new Error(`Không lưu được bài kể: ${error.message}`);
      }
      const savedRaw = normalizeStoryRow(data);
      const saved = { ...savedRaw, audio_url: savedRaw.audio_url ? await signedMediaUrl(savedRaw.audio_url) : savedRaw.audio_url };
      setStories((prev) =>
        existing ? prev.map((s) => (s.id === saved.id ? saved : s)) : [...prev, saved],
      );
      // Dọn file ghi âm cũ khi thay/gỡ.
      if (existing?.audio_url && existing.audio_url !== audioUrl) {
        await deleteMediaFile(existing.audio_url);
      }
      showToast(existing ? 'Đã cập nhật bài kể.' : 'Đã thêm bài ký ức & lời kể.', 'success');
    },
    [showToast, stories, storiesAvailable],
  );

  /** Admin: xóa bài kể (+ file ghi âm kèm theo). */
  const deleteStory = useCallback(
    async (story: MemberStory) => {
      if (!isSupabaseConfigured || !supabase) {
        throw new Error('Chưa nối Supabase nên tính năng ký ức & lời kể chưa dùng được.');
      }
      const { error } = await supabase.from('member_stories').delete().eq('id', story.id);
      if (error) throw new Error(`Không xóa được bài kể: ${error.message}`);
      setStories((prev) => prev.filter((s) => s.id !== story.id));
      if (story.audio_url) await deleteMediaFile(story.audio_url);
      showToast('Đã xóa bài kể.', 'info');
    },
    [showToast],
  );

  const pendingOnly = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').sort((a, b) => a.ts - b.ts),
    [requests]
  );

  return {
    members,
    requests,
    pendingOnly,
    settings,
    role,
    editTabUnlocked,
    setEditTabUnlocked,
    loading,
    loadError,
    offlineData,
    offlineSavedAt,
    reloadData: loadInitial,
    realtimeStatus,
    isSupabaseConfigured,
    supabaseNeedsSeed,
    undoStack,
    toast,
    showToast,
    loginWithPassword,
    verifyAdminForEditTab,
    checkAdminPassword,
    logout,
    changePassword,
    updateReminderSettings,
    // Bản Nâng cấp
    media,
    stories,
    mediaAvailable,
    storiesAvailable,
    avatarUrls,
    uploadAvatar,
    removeAvatar,
    addPhotos,
    addGravePhoto,
    xoaAnh,
    duyetXoaAnh,
    giuAnh,
    updateMediaCaption,
    deleteMedia,
    saveStory,
    deleteStory,
    editorName,
    setEditorName,
    // Mục 4: xác nhận cả họ + nhắc giỗ cá nhân
    confirmations,
    confirmationAvailable,
    submitDungConfirmation,
    adminApproveConfirmation,
    confirmMember,
    adminRevokeConfirmation,
    memberSetChildMother,
    reevaluateConfirmation,
    logFinalExportReasons,
    gioSelectedIds,
    toggleGioSelected,
    clearGioSelected,
    gioRemindDays,
    setGioRemindDays,
    fetchMemberChanges,
    fetchChangeHistory,
    fetchAllMemberChanges,
    fetchChangesForMembers,
    fetchChangesSince,
    fetchFreshMembers,
    getLastExportAt,
    recordExport,
    prepareProposedWithSpouseSync,
    commitComparedChanges,
    submitPendingRequest,
    approvePendingRequest,
    rejectPendingRequest,
    adminUpdateMembers,
    adminDeleteMember,
    undoLastAction,
    seedBundledCsvToSupabase,
    generateNextMemberId,
  };
}
