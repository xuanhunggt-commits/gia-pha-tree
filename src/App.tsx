import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Calendar,
  ChevronDown,
  ChevronUp,
  Database,
  Filter,
  FolderTree,
  History,
  KeyRound,
  Printer,
  Search,
  Send,
  ShieldCheck,
  Smartphone,
  Users,
  Wifi,
  WifiOff,
  Wrench,
  X,
  HelpCircle,
  UserPlus,
} from 'lucide-react';
import { AdminBranchEditorTab } from './components/admin/AdminBranchEditorTab';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { AdminDirectEditModal } from './components/admin/AdminDirectEditModal';
import { anhChoXoa } from './utils/moPhan';
import { ApprovalQueueModal } from './components/admin/ApprovalQueueModal';
import {
  AdminBackupModal,
  LoginModal,
  PwaInstallModal,
} from './components/modals/AuthAndBackupModal';
import { KinshipModal } from './components/modals/KinshipModal';
import { LunarCalendarModal } from './components/modals/LunarCalendarModal';
import { NgayGioQuanTrongModal } from './components/modals/NgayGioQuanTrongModal';
import { MemberDetailDrawer } from './components/common/MemberDetailDrawer';
import { ChangeHistoryModal, formatChangeTime } from './components/admin/ChangeHistory';
// Lệnh 032: giữ bảng "Tiến độ xác nhận" của bản họ Nguyễn Ô Cách (anh Hán chọn giữ).
import { ConfirmationProgressModal } from './components/modals/ConfirmationProgressModal';
import { OrgChartCanvas } from './components/tree/OrgChartCanvas';
import { PrintModal } from './components/print/PrintModal';
import { ProposalModal } from './components/modals/ProposalModal';
import { GuideModal, guideSeen, markGuideSeen } from './components/modals/Guide';
import { StatisticsModal } from './components/modals/StatisticsModal';
import { ConfirmationPage } from './components/common/ConfirmationPage';
import { ConfirmationListModal } from './components/modals/ConfirmationListModal';
import type { FinalExportReason } from './components/print/FinalExportSection';
import { SymbolLegend } from './components/tree/SymbolBadges';
import { TreeControlActions, TreeDisplayControls } from './components/tree/TreeDisplayControls';
import { useGenealogyStore } from './hooks/useGenealogyStore';
import { useAppModals } from './hooks/useAppModals';
import { CsvColumnKey, Member, MemberChange } from './types/genealogy';
import { detectDataWarnings, hasOcrWarningText, rankMemberSearch } from './utils/genealogyRules';
import { chiCua } from './utils/chiPhai';
import { UpdateGuide } from './components/modals/UpdateGuide';
import { motherConfirmNote } from './utils/motherProposal';
import { encodeWifeOrder, WIFE_ORDER_CHANGE_FIELD, WIFE_ORDER_REQUEST_TYPE, wivesOfHusband } from './utils/wifeOrder';
import { daysLeftLabel, upcomingAnniversaries } from './utils/lunar';
import { membersForTree } from './utils/printVisibility';

export function App() {
  const store = useGenealogyStore();
  useEffect(() => {
    // Lệnh 024 (anh Hán 15/12: "ai cần thì đọc lần đầu thôi"): chỉ tự hiện một
    // lần trên mỗi máy. Ghi "đã xem" ngay lúc mở, không đợi bấm Đóng, vì trên
    // Android bấm nút Quay lại / tắt app giữa chừng thì hộp chưa kịp ghi và lần
    // đăng nhập sau lại hiện. Mở lại bằng nút "Hướng dẫn" trên thanh đầu.
    if (store.role === 'member' && !guideSeen()) {
      markGuideSeen();
      setGuideOpen(true);
    }
  }, [store.role]);

  // Main workspace tab: ORG_CHART vs ADMIN_BRANCH_EDITOR (Admin only!)
  const [activeTab, setActiveTab] = useState<'ORG_CHART' | 'ADMIN_EDITOR'>('ORG_CHART');

  // Header starts collapsed so the tree gets the screen (esp. on phones);
  // tap the down arrow to expand when needed. Choice persists (key v2).
  const [headerCollapsed, setHeaderCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('gia_pha_header_collapsed_v2');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const toggleHeaderCollapsed = () => {
    setHeaderCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('gia_pha_header_collapsed_v2', next ? '1' : '0');
      } catch {
        /* ignore storage errors */
      }
      return next;
    });
  };

  // If user logs out of admin while inside ADMIN_EDITOR, return to ORG_CHART
  useEffect(() => {
    if (store.role !== 'admin' && activeTab === 'ADMIN_EDITOR') {
      setActiveTab('ORG_CHART');
    }
  }, [activeTab, store.role]);

  // Search & Filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);

  const [filterDoi, setFilterDoi] = useState<number | 'all'>('all');
  const [filterChi, setFilterChi] = useState<'all' | 'Chi I' | 'Chi II' | 'Chi III' | 'Chi 1 - Tân Liêu' | 'Chi 2 - Tân Liêu' | 'chua'>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'con_song' | 'da_mat'>('all');
  const [filterAcademic, setFilterAcademic] = useState<'all' | 'liet_sy'>('all');
  const [filterNeedsCheck, setFilterNeedsCheck] = useState<boolean>(false);
  const [showFilterBar, setShowFilterBar] = useState<boolean>(false);
  const [showFilteredResultsDrawer, setShowFilteredResultsDrawer] = useState<boolean>(false);

  // Selected / Focused states on Org Chart
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [gioQuanTrongOpen, setGioQuanTrongOpen] = useState(false);
  const [highlightedMemberId, setHighlightedMemberId] = useState<string | null>(null);
  const [focusedRootId, setFocusedRootId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ memberId: string; nonce: number } | null>(
    null
  );

  const {
    loginModalOpen, setLoginModalOpen, backupModalOpen, setBackupModalOpen,
    confirmationProgressOpen, setConfirmationProgressOpen, lunarModalOpen, setLunarModalOpen,
    statsModalOpen, setStatsModalOpen, printModalOpen, setPrintModalOpen,
    kinshipModalOpen, setKinshipModalOpen, kinshipInitialMember, setKinshipInitialMember,
    approvalModalOpen, setApprovalModalOpen, approvalInitialTab, setApprovalInitialTab,
    confirmationListOpen, setConfirmationListOpen, confirmationRootId,
    changeHistoryModalOpen, setChangeHistoryModalOpen, proposalState, setProposalState,
    directEditState, setDirectEditState, deferredInstallPrompt, setDeferredInstallPrompt,
    pwaModalOpen, setPwaModalOpen, guideOpen, setGuideOpen,
  } = useAppModals();
  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);
  const [runningAsApp, setRunningAsApp] = useState<boolean>(
    () =>
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true),
  );
  useEffect(() => {
    const onInstalled = () => {
      setRunningAsApp(true);
      setDeferredInstallPrompt(null);
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => window.removeEventListener('appinstalled', onInstalled);
  }, [setDeferredInstallPrompt]);

  // Close search dropdown on outside click
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('[data-search-wrap]')) {
        setSearchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const selectedMember = useMemo(
    () => (selectedMemberId ? store.members.find((m) => m.id === selectedMemberId) ?? null : null),
    [selectedMemberId, store.members]
  );

  // Real-time warnings
  // Bỏ tích hiển thị: ẩn cả cây online + file in; tìm kiếm/thống kê/Tiến độ vẫn dùng store.members.
  const treeMembers = useMemo(() => membersForTree(store.members), [store.members]);
  const warnings = useMemo(() => detectDataWarnings(store.members), [store.members]);
  const warningMemberIds = useMemo(() => new Set(warnings.map((w) => w.memberId)), [warnings]);

  const pendingTargetIds = useMemo(
    () => new Set(store.pendingOnly.map((r) => r.target_id)),
    [store.pendingOnly]
  );

  // Live search matches
  const searchResults = useMemo(
    // Tìm không dấu ("mau van an" ra "MẪU VĂN AN"), cả biệt danh; xếp hạng:
    // khớp nguyên cụm/đúng dấu lên đầu, rồi theo đời.
    () => rankMemberSearch(store.members, searchQuery, 50),
    [searchQuery, store.members],
  );

  // Multi-criteria Filter calculation
  const isAnyFilterActive =
    filterDoi !== 'all' ||
    filterChi !== 'all' ||
    filterStatus !== 'all' ||
    filterAcademic !== 'all' ||
    filterNeedsCheck;

  const filteredMembers = useMemo(() => {
    if (!isAnyFilterActive) return [];
    return store.members.filter((m) => {
      if (filterDoi !== 'all' && m.doi !== filterDoi) return false;
      if (filterChi !== 'all') {
        const c = chiCua(m, store.members);
        if (filterChi === 'chua' ? c !== null : c?.chi !== filterChi) return false;
      }
      if (filterStatus !== 'all' && m.trang_thai !== filterStatus) return false;
      if (filterAcademic === 'liet_sy') {
        const txt = `${m.giai_thuong} ${m.ghi_chu}`.toLocaleUpperCase('vi-VN');
        if (!txt.includes('LIỆT SỸ') && !txt.includes('LIỆT SĨ')) return false;
      }
      if (filterNeedsCheck && !warningMemberIds.has(m.id) && !hasOcrWarningText(m.ghi_chu)) {
        return false;
      }
      return true;
    });
  }, [
    filterAcademic,
    filterChi,
    filterDoi,
    filterNeedsCheck,
    filterStatus,
    isAnyFilterActive,
    store.members,
    warningMemberIds,
  ]);

  const matchingFilterIds = useMemo(
    () => (isAnyFilterActive ? new Set(filteredMembers.map((m) => m.id)) : null),
    [filteredMembers, isAnyFilterActive]
  );

  const jumpAndFocusMember = (member: Member, openDrawer = true) => {
    setActiveTab('ORG_CHART');
    // Đang xem riêng nhánh mà người đích nằm ngoài nhánh mới bỏ gốc nhánh;
    // nằm trong nhánh thì giữ nguyên để không văng về đầu cây.
    if (focusedRootId) {
      const byId = new Map(store.members.map((m) => [m.id, m]));
      let cur: Member | undefined = member;
      let inside = false;
      const seen = new Set<string>();
      while (cur && !seen.has(cur.id)) {
        seen.add(cur.id);
        if (cur.id === focusedRootId) {
          inside = true;
          break;
        }
        cur = byId.get(cur.id_chong || cur.id_bo || '');
      }
      if (!inside) setFocusedRootId(null);
    }
    setHighlightedMemberId(member.id);
    setFocusRequest({ memberId: member.id, nonce: Date.now() });
    if (openDrawer) {
      setSelectedMemberId(member.id);
    }
    setTimeout(() => {
      setHighlightedMemberId((cur) => (cur === member.id ? null : cur));
    }, 3500);
  };

  const resetFilters = () => {
    setFilterDoi('all');
    setFilterChi('all');
    setFilterStatus('all');
    setFilterAcademic('all');
    setFilterNeedsCheck(false);
    setShowFilteredResultsDrawer(false);
  };

  // Bản Nâng cấp: nhắc giỗ trong app — giỗ (âm lịch) trong 30 ngày tới.
  const upcomingGio = useMemo(() => {
    if (store.role === 'guest') return [];
    // Nhắc giỗ cá nhân: đã chọn danh sách thì banner chỉ hiện giỗ đã chọn;
    // chưa chọn ai thì hiện tất cả như cũ.
    const pool =
      store.gioSelectedIds.length > 0
        ? store.members.filter((m) => store.gioSelectedIds.includes(m.id))
        : store.members;
    return upcomingAnniversaries(pool, 30);
  }, [store.gioSelectedIds, store.members, store.role]);
  const [gioBannerDismissed, setGioBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('gia_pha_gio_banner_dismissed') === new Date().toDateString();
    } catch {
      return false;
    }
  });
  const dismissGioBanner = () => {
    setGioBannerDismissed(true);
    try {
      localStorage.setItem('gia_pha_gio_banner_dismissed', new Date().toDateString());
    } catch {
      /* ignore */
    }
  };
  // Điện thoại: danh sách giỗ xổ xuống + panel "Hướng dẫn hiển thị" xổ xuống.
  const [gioListOpen, setGioListOpen] = useState(false);
  // Thanh nút to cho Thành viên: ô tìm người chữ lớn xổ xuống khi bấm "Tìm người".
  const [simpleSearchOpen, setSimpleSearchOpen] = useState(false);
  const [displayGuideOpen, setDisplayGuideOpen] = useState(false);
  // 3 thao tác mở/thu cây do OrgChartCanvas đăng ký (một nguồn trạng thái).
  const [treeActions, setTreeActions] = useState<TreeControlActions | null>(null);
  const registerTreeControls = React.useCallback((actions: TreeControlActions | null) => {
    setTreeActions(actions);
  }, []);


  // Ô tìm kiếm dùng chung: màn rộng nằm trong header, điện thoại nằm ngoài
  // header bên phải nút "Hướng dẫn hiển thị" — một trạng thái duy nhất.
  const renderSearchBox = (variant: 'header' | 'mobile' | 'simple', wrapClassName: string) => (
    <div data-search-wrap className={wrapClassName}>
      <Search
        className={`absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
          variant === 'simple' ? 'w-6 h-6 text-amber-900/60' : 'w-4 h-4'
        } ${variant === 'header' ? 'text-amber-200/70' : 'text-amber-900/50'}`}
      />
      <input
        type="text"
        value={searchQuery}
        onFocus={() => {
          setSearchDropdownOpen(true);
          setDisplayGuideOpen(false);
        }}
        onChange={(e) => {
          setSearchQuery(e.target.value);
          setSearchDropdownOpen(true);
        }}
        autoFocus={variant === 'simple'}
        placeholder={
          variant === 'simple'
            ? 'Gõ tên người cần tìm (không cần dấu)…'
            : 'Tìm họ tên, năm sinh, ngày giỗ...'
        }
        className={
          variant === 'header'
            ? 'w-full pl-9 pr-8 py-1.5 rounded-xl bg-red-950/70 border border-amber-300/35 text-xs sm:text-sm text-white placeholder:text-amber-200/55 focus:outline-none focus:ring-2 focus:ring-amber-400'
            : variant === 'simple'
              ? 'w-full pl-11 pr-10 py-3.5 rounded-2xl bg-white border-2 border-amber-400 text-lg text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-400'
              : 'w-full pl-9 pr-8 py-1.5 rounded-xl bg-white border border-amber-300 text-xs text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-amber-400'
        }
      />
      {searchQuery && (
        <button
          type="button"
          onClick={() => setSearchQuery('')}
          className={`absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer ${
            variant === 'header'
              ? 'text-amber-200/70 hover:text-white'
              : 'text-stone-400 hover:text-stone-700'
          }`}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
      {searchDropdownOpen && searchQuery.trim() && (
        <div
          className={`absolute mt-1.5 bg-white text-stone-900 rounded-xl shadow-2xl border border-stone-200 max-h-96 overflow-y-auto overscroll-contain z-50 divide-y divide-stone-100 ${
            variant === 'mobile'
              ? 'right-0 w-[min(22rem,calc(100vw-1.5rem))]'
              : 'left-0 right-0'
          }`}
        >
          {searchResults.length === 0 ? (
            <div className={`p-3 text-stone-500 text-center ${variant === 'simple' ? 'text-base py-4' : 'text-xs'}`}>
              Không tìm thấy thành viên khớp với "{searchQuery}"
            </div>
          ) : (
            searchResults.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => {
                  setSearchDropdownOpen(false);
                  setSimpleSearchOpen(false);
                  jumpAndFocusMember(m, true);
                }}
                className={`w-full text-left hover:bg-amber-50 flex items-center justify-between gap-2 cursor-pointer ${
                  variant === 'simple' ? 'px-4 py-3.5' : 'px-3.5 py-2'
                }`}
              >
                <div className="min-w-0">
                  <div className={`font-bold text-stone-900 truncate-vn ${variant === 'simple' ? 'text-lg' : 'text-xs'}`}>{m.ho_ten}</div>
                  <div className={`text-stone-500 truncate ${variant === 'simple' ? 'text-base' : 'text-[11px]'}`}>
                    Đời {m.doi} • {chiCua(m, store.members)?.chi ?? 'Chưa phân chi'}
                    {m.nam_sinh ? `• Sinh: ${m.nam_sinh}` : ''}
                    {m.ngay_gio_am ? `• Giỗ: ${m.ngay_gio_am} ÂL` : ''}
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                    m.vai_tro === 'xuat_dinh'
                      ? 'bg-red-100 text-red-800'
                      : m.vai_tro === 'vo_dau'
                        ? 'bg-stone-200 text-stone-800'
                        : 'bg-sky-100 text-sky-800'
                  }`}
                >
                  {m.vai_tro === 'xuat_dinh'
                    ? 'Suất đinh'
                    : m.vai_tro === 'vo_dau'
                      ? 'Vợ/Dâu'
                      : 'Con gái'}
                </span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );

  const generationsList = useMemo(() => {
    const set = new Set(store.members.map((m) => m.doi));
    return Array.from(set).sort((a, b) => a - b);
  }, [store.members]);

  // Summary counts shown in the header
  const summaryCounts = useMemo(() => {
    let alive = 0;
    let deceased = 0;
    let martyrs = 0;
    for (const m of store.members) {
      if (m.trang_thai === 'da_mat') deceased += 1;
      else alive += 1;
      if ((m.ghi_chu || '').includes('LIỆT SỸ')) martyrs += 1;
    }
    return { alive, deceased, martyrs };
  }, [store.members]);

  // Mục 4 xuất bản cuối (PNG/CSV): ghi lý do vào nhật ký + bảng exports.
  const logFinalExport = async (reasons: FinalExportReason[], fileName: string) => {
    await store.logFinalExportReasons(reasons, store.editorName);
    await store.recordExport({
      fileName,
      peopleCount: store.members.length,
      changesCount: 0,
      exportedBy: store.editorName.trim(),
      note:
        reasons.length === 0
          ? 'Xuất bản cuối: toàn họ đã xác nhận đủ.'
          : `Xuất bản cuối, người chưa xác nhận kèm lý do: ${reasons
              .map((r) => `${r.hoTen}: ${r.reason}`)
              .join(' | ')}`,
    });
  };

  // Password gate: guests must enter the member/admin password before seeing
  // any genealogy data (tree, stats, search, calendars). Passwords are checked
  // client-side by the store (serverless auth is a later step).
  if (store.role === 'guest') {
    return (
      <div
        className="h-dvh w-screen flex flex-col items-center justify-center overflow-hidden text-stone-900 px-4 bg-cover bg-center"
        style={{ backgroundImage: "url('/images/nha-tho-ho.jpg')" }}
      >
        <div className="max-w-md w-full bg-white/88 backdrop-blur border border-amber-900/25 rounded-2xl shadow-xl p-6 text-center">
          <h1 className="font-display font-bold text-xl text-red-900 leading-snug">
            GIA PHẢ HỌ TỘC NGUYỄN HỮU - NGUYỄN XUÂN NAM ĐỊNH
          </h1>
          <p className="mt-2 text-sm text-stone-600 leading-relaxed">
            Phả đồ chỉ dành cho người trong họ. Vui lòng nhập mật khẩu Thành viên
            hoặc Quản trị để xem thông tin gia phả và chỉnh sửa.
          </p>
          <button
            type="button"
            onClick={() => setLoginModalOpen(true)}
            className="mt-4 w-full py-2.5 rounded-xl bg-red-800 hover:bg-red-900 text-white font-bold text-sm shadow cursor-pointer transition"
          >
            Nhập mật khẩu để xem gia phả
          </button>
          <p className="mt-3 text-[11px] text-stone-500">
            Mật khẩu do trưởng họ giữ. Đăng xuất sẽ khóa lại phả đồ.
          </p>
        </div>
        <LoginModal
          open={loginModalOpen}
          currentRole={store.role}
          onLogin={store.loginWithPassword}
          onLogout={store.logout}
          onClose={() => setLoginModalOpen(false)}
        />
      </div>
    );
  }

  // Đang tải dữ liệu thật / tải lỗi: hiện màn hình rõ ràng, chữ to, nút
  // Tải lại to — không hiện cây trống và không bao giờ hiện họ Mẫu.
  if (
    store.isSupabaseConfigured &&
    !confirmationRootId &&
    store.members.length === 0 &&
    (store.loading || store.loadError)
  ) {
    return (
      <div className="h-dvh w-screen flex flex-col items-center justify-center overflow-hidden bg-[#fdf8ef] text-stone-900 px-4">
        <div className="max-w-md w-full bg-white border border-amber-900/25 rounded-2xl shadow-xl p-6 text-center">
          <h1 className="font-display font-bold text-xl text-red-900 leading-snug">
            GIA PHẢ HỌ NGUYỄN HỮU - NGUYỄN XUÂN
          </h1>
          {store.loading ? (
            <>
              <div
                className="mx-auto mt-6 h-12 w-12 rounded-full border-4 border-amber-200 border-t-red-800 animate-spin"
                aria-hidden="true"
              />
              <p className="mt-4 text-2xl font-bold text-stone-800">Đang tải gia phả…</p>
              <p className="mt-2 text-base text-stone-600">Bác chờ một chút ạ.</p>
            </>
          ) : (
            <>
              <p className="mt-4 text-lg leading-relaxed text-stone-800">{store.loadError}</p>
              <button
                type="button"
                onClick={() => void store.reloadData()}
                className="mt-5 w-full min-h-14 py-3.5 rounded-2xl bg-red-800 hover:bg-red-900 text-white font-bold text-xl shadow cursor-pointer transition"
              >
                Tải lại
              </button>
              {store.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => setBackupModalOpen(true)}
                  className="mt-3 w-full min-h-12 py-3 rounded-2xl bg-white border-2 border-amber-400 text-red-900 font-bold text-base cursor-pointer transition"
                >
                  Mở sao lưu / nạp dữ liệu (Admin)
                </button>
              )}
            </>
          )}
        </div>
        {store.role === 'admin' && (
          <AdminBackupModal
            open={backupModalOpen}
            members={store.members}
            requests={store.requests}
            supabaseNeedsSeed={store.supabaseNeedsSeed}
            isSupabaseConfigured={store.isSupabaseConfigured}
            editorName={store.editorName}
            onEditorNameChange={store.setEditorName}
            onSeedBundledToSupabase={store.seedBundledCsvToSupabase}
            onCommitImport={(plan, label, ctx) =>
              store.commitComparedChanges({
                plan,
                label,
                source: 'import_csv',
                confirmedBy: ctx.confirmedBy,
                changedBy: ctx.changedBy,
              })
            }
            fetchAllMemberChanges={store.fetchAllMemberChanges}
            fetchChangesForMembers={store.fetchChangesForMembers}
            fetchChangesSince={store.fetchChangesSince}
            fetchFreshMembers={store.fetchFreshMembers}
            getLastExportAt={store.getLastExportAt}
            recordExport={store.recordExport}
            prepareProposed={store.prepareProposedWithSpouseSync}
            onCheckAdminPassword={store.checkAdminPassword}
            onLogFinalExportReasons={(reasons) =>
              store.logFinalExportReasons(reasons, store.editorName).then(() => undefined)
            }
            onClose={() => setBackupModalOpen(false)}
          />
        )}
        <LoginModal
          open={loginModalOpen}
          currentRole={store.role}
          onLogin={store.loginWithPassword}
          onLogout={store.logout}
          onClose={() => setLoginModalOpen(false)}
        />
      </div>
    );
  }

  // Trang xác nhận theo chi (đã qua cổng mật khẩu ở trên).
  if (confirmationRootId) {
    return (
      <div className="min-h-dvh bg-[#fdf8ef]">
        <ConfirmationPage
          rootId={confirmationRootId}
          members={store.members}
          pendingRequests={store.pendingOnly}
          available={store.confirmationAvailable}
          loading={store.loading}
          onSubmitDung={(member, byName) => store.confirmMember(member, byName)}
          onOpenProposal={(member, senderName, relation) =>
            setProposalState({
              open: true,
              member,
              mode: 'edit',
              fromConfirmation: true,
              senderName,
              senderRelation: relation,
            })
          }
        />
        <ProposalModal
          open={proposalState.open}
          targetMember={proposalState.member}
          initialMode="edit"
          allMembers={store.members}
          pendingRequests={store.pendingOnly}
          role={store.role}
          onLoginPassword={store.loginWithPassword}
          generateNextMemberId={store.generateNextMemberId}
          onSubmitProposal={store.submitPendingRequest}
          onClose={() => setProposalState({ open: false, member: null, mode: 'edit' })}
          requestTypeOverride="xac_nhan"
          hidePrivateFields
          editOnly
          initialSenderName={proposalState.senderName}
          initialNote={
            proposalState.senderRelation
              ? `Xác nhận cả họ — quan hệ của người gửi với người được xác nhận: ${proposalState.senderRelation}. `
              : undefined
          }
        />
        {store.toast && (
          <div
            className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] px-4 py-2.5 rounded-xl shadow-xl border text-xs sm:text-sm font-bold max-w-[92vw] ${
              store.toast.tone === 'error'
                ? 'bg-rose-900 text-white border-rose-400'
                : store.toast.tone === 'info'
                  ? 'bg-stone-900 text-amber-100 border-amber-400/50'
                  : 'bg-emerald-900 text-white border-emerald-400'
            }`}
          >
            <span>{store.toast.message}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="h-dvh w-screen flex flex-col overflow-hidden bg-[#fdf8ef] text-stone-900">
      {/* Top Heritage Header */}
      <header
        className={`sticky top-0 bg-gradient-to-r from-red-950 via-red-900 to-red-950 text-amber-50 border-b-2 border-amber-500/60 px-3 sm:px-5 shadow-md shrink-0 z-30 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Brand Title & Realtime Indicator */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-400/15 border border-amber-300/60 flex items-center justify-center font-serif font-extrabold text-amber-300 text-xl sm:text-2xl leading-none shrink-0 shadow-inner"
            >
              {/* Huy hiệu chữ N hoa (họ Nguyễn Hữu - Nguyễn Xuân). */}
              {((import.meta.env.VITE_CHU_HUY_HIEU as string | undefined) ?? '').trim() || 'N'}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-extrabold text-sm sm:text-lg tracking-tight text-amber-100 truncate-vn">
                  {/* Anh Hùng chốt 18/12/2026: đầu trang hiện đúng "GIA PHẢ HỌ <TÊN HỌ>".
                      Điền ô Tên họ = "Nguyễn Nam Định" trong Cài đặt. */}
                  {store.settings.ten_ho?.trim()
                    ? `GIA PHẢ HỌ ${store.settings.ten_ho.trim().toLocaleUpperCase('vi-VN')}`
                    : 'GIA PHẢ HỌ NGUYỄN HỮU - NGUYỄN XUÂN'}
                </h1>
                {/* Realtime Connection Pill */}
                <span
                  className={`hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                    store.realtimeStatus === 'connected'
                      ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/40'
                      : store.realtimeStatus === 'local'
                        ? 'bg-amber-950/70 text-amber-200 border-amber-400/40'
                        : 'bg-stone-800 text-stone-300 border-stone-600'
                  }`}
                  title={
                    store.realtimeStatus === 'connected'
                      ? 'Đã kết nối đồng bộ tức thì Supabase Real-time'
                      : 'Chế độ Offline/Local (Điền VITE_SUPABASE_URL & KEY vào .env để đồng bộ đám mây)'
                  }
                >
                  {store.realtimeStatus === 'connected' ? (
                    <>
                      <Wifi className="w-3 h-3 text-emerald-400" /> Real-time
                    </>
                  ) : (
                    <>
                      <WifiOff className="w-3 h-3 text-amber-300" /> Local ({store.members.length})
                    </>
                  )}
                </span>
              </div>
              {!headerCollapsed && (
                <p className="text-[11px] text-amber-200/80 truncate">
                  Tổng {store.members.length} người • {generationsList.length} đời • Còn sống{' '}
                  {summaryCounts.alive} • Đã mất {summaryCounts.deceased} • Liệt sỹ{' '}
                  {summaryCounts.martyrs}
                </p>
              )}
              {!headerCollapsed && <SymbolLegend />}
            </div>
            {/* Thu gọn / Mở rộng phần đầu (để xem cây rộng hơn trên điện thoại) */}
            <button
              type="button"
              onClick={toggleHeaderCollapsed}
              className="shrink-0 p-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-amber-100 border border-white/15 transition cursor-pointer"
              title={
                headerCollapsed
                  ? 'Mở rộng phần đầu'
                  : 'Thu gọn phần đầu để xem cây rộng hơn'
              }
            >
              {headerCollapsed ? (
                <ChevronDown className="w-4 h-4" />
              ) : (
                <ChevronUp className="w-4 h-4" />
              )}
            </button>
          </div>

          {/* Màn rộng (tablet ngang/PC): chú giải màu + Đời 1–4/Mở hết/Thu gọn
              nằm trên vùng đỏ trống của header, cạnh tiêu đề — không nổi che cây. */}
          {activeTab === 'ORG_CHART' && (
            <div className="hidden lg:flex items-center order-2 px-3 py-1.5 rounded-xl bg-black/25 border border-amber-300/25">
              <TreeDisplayControls actions={treeActions} variant="header" />
            </div>
          )}

          {/* Tab switcher gọn khi phần đầu đã thu gọn (chỉ Admin) */}
          {headerCollapsed && store.role === 'admin' && (
            <div className="flex items-center gap-1.5 text-xs order-2">
              <button
                type="button"
                onClick={() => setActiveTab('ORG_CHART')}
                className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                  activeTab === 'ORG_CHART'
                    ? 'bg-amber-400 text-amber-950'
                    : 'bg-white/10 text-amber-100 hover:bg-white/20'
                }`}
              >
                <FolderTree className="w-3.5 h-3.5" />
                Sơ đồ
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('ADMIN_EDITOR')}
                className={`px-2.5 py-1 rounded-lg font-bold inline-flex items-center gap-1 transition cursor-pointer ${
                  activeTab === 'ADMIN_EDITOR'
                    ? 'bg-amber-400 text-amber-950'
                    : 'bg-white/10 text-amber-100 hover:bg-white/20'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                Sửa &amp; Nối
              </button>
            </div>
          )}

          {/* Lệnh 016: "Xác nhận X / tổng" vẫn hiện khi phần đầu thu gọn */}
          {headerCollapsed && (
            <button
              type="button"
              onClick={() => setConfirmationListOpen(true)}
              className="order-2 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Danh sách đã xác nhận / chưa xác nhận"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Xác nhận: {store.members.filter((m) => m.xac_nhan === 'da_xac_nhan').length} / {store.members.length}
            </button>
          )}

          {/* Lệnh 024: nút "Thêm người" cho Thành viên ngay trên màn chính,
              kể cả khi phần đầu thu gọn (mặc định trên điện thoại). */}
          {headerCollapsed && store.role === 'member' && (
            <button
              type="button"
              data-testid="nut-them-nguoi"
              onClick={() =>
                setProposalState({ open: true, member: null, mode: 'edit', startWithAdd: true })
              }
              className="order-2 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Thêm con, vợ / con dâu vào gia phả (gửi Admin duyệt)"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Thêm người
            </button>
          )}

          {/* Lệnh 024: nút Hướng dẫn cũng hiện khi phần đầu thu gọn (mặc định
              trên điện thoại), trước đây chỉ có khi mở rộng nên không thấy. */}
          {headerCollapsed && (
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="order-2 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Hướng dẫn dùng app"
            >
              <HelpCircle className="w-3.5 h-3.5 text-amber-200" />
              Hướng dẫn
            </button>
          )}

          {/* Search: màn rộng trong header; điện thoại chuyển ra ngoài
              header, cạnh nút "Hướng dẫn hiển thị" (không trùng hai ô). */}
          {renderSearchBox(
            'header',
            `relative flex-1 max-w-md min-w-[180px] order-3 w-full lg:w-auto ${
              headerCollapsed ? 'hidden' : 'hidden lg:block'
            }`,
          )}

          {/* Action Buttons & 3-Tier Role Controls */}
          <div
            className={`flex flex-wrap items-center gap-1.5 order-2 lg:order-4 ${
              headerCollapsed ? 'hidden' : ''
            }`}
          >
            {/* Filter Toggle */}
            <button
              type="button"
              onClick={() => setShowFilterBar((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold inline-flex items-center gap-1 border transition cursor-pointer ${
                isAnyFilterActive || showFilterBar
                  ? 'bg-amber-400 text-amber-950 border-amber-300 font-bold'
                  : 'bg-white/10 hover:bg-white/20 text-amber-50 border-white/15'
              }`}
              title="Bộ lọc theo Đời, Sống/Mất, Liệt sỹ, Cần kiểm tra"
            >
              <Filter className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Lọc</span>
              {isAnyFilterActive && (
                <span className="px-1.5 rounded-full bg-red-900 text-white text-[10px]">
                  {filteredMembers.length}
                </span>
              )}
            </button>

            {/* Lunar Death Anniversary Calendar */}
            <button
              type="button"
              onClick={() => setLunarModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="Lịch giỗ Âm lịch 12 tháng"
            >
              <Calendar className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">Lịch giỗ</span>
            </button>

            {/* Clan Statistics */}
            <button
              type="button"
              onClick={() => setStatsModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="Thống kê dòng họ"
            >
              <BarChart3 className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">Thống kê</span>
            </button>

            {/* Print family tree as image (nhóm B) */}
            <button
              type="button"
              onClick={() => setPrintModalOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="In ấn gia phả — xuất ảnh JPEG, lịch sử ấn bản, tra cứu phạm húy"
            >
              <Printer className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">In ấn</span>
            </button>

            {/* Automatic Kinship Calculator */}
            <button
              type="button"
              onClick={() => {
                setKinshipInitialMember(selectedMember);
                setKinshipModalOpen(true);
              }}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              title="Tra cứu danh xưng tự động giữa 2 thành viên"
            >
              <Users className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden xl:inline">Xưng hô</span>
            </button>

            {/* Lệnh 016: Xác nhận X / tổng — mọi người đã đăng nhập */}
            <button
              type="button"
              onClick={() => setConfirmationListOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Danh sách đã xác nhận / chưa xác nhận"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                Xác nhận: {store.members.filter((m) => m.xac_nhan === 'da_xac_nhan').length} / {store.members.length}
              </span>
            </button>

            {/* Member Quick Proposal Button (visible when role === 'member') */}
            {store.role === 'member' && (
              <button
                type="button"
                onClick={() => {
                  // Mở chung: vào bước chọn/tìm tên hoặc thêm mới người,
                  // không mặc định Cụ Tổ (members[0]).
                  setProposalState({ open: true, member: null, mode: 'edit' });
                }}
                className="px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Đề xuất</span>
              </button>
            )}
            {store.role === 'member' && (
              <button
                type="button"
                data-testid="nut-them-nguoi"
                onClick={() =>
                  setProposalState({ open: true, member: null, mode: 'edit', startWithAdd: true })
                }
                className="px-2.5 py-1.5 rounded-xl bg-amber-300 hover:bg-amber-200 text-amber-950 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                title="Thêm con, vợ / con dâu vào gia phả (gửi Admin duyệt)"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Thêm người</span>
              </button>
            )}

            {/* ADMIN EXCLUSIVE CONTROLS (Strictly hidden from Guest & Member!) */}
            {store.role === 'admin' && (
              <>
                {/* FIFO Approval Queue & Password Config */}
                <button
                  type="button"
                  onClick={() => { setApprovalInitialTab('PENDING'); setApprovalModalOpen(true); }}
                  className="relative px-2.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Phê duyệt hàng chờ FIFO & Đổi mật khẩu"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Duyệt</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-red-900 text-white text-[10px]">
                    {store.pendingOnly.length + anhChoXoa(store.media).length}
                  </span>
                </button>

                {/* 16/12/2026 anh Hán: nút riêng mở thẳng Đổi mật khẩu cả hai */}
                <button
                  type="button"
                  onClick={() => { setApprovalInitialTab('PASSWORDS'); setApprovalModalOpen(true); }}
                  className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Đổi mật khẩu Admin hoặc Thành viên (xác nhận mật khẩu Admin hiện tại)"
                >
                  <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                  <span>Đổi mật khẩu</span>
                </button>

                {/* Nhật ký sửa tổng (kể cả Admin) */}
                <button
                  type="button"
                  onClick={() => setChangeHistoryModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Lịch sử thay đổi — nhật ký sửa kể cả Admin"
                >
                  <History className="w-3.5 h-3.5 text-amber-300" />
                  <span className="hidden md:inline">Lịch sử thay đổi</span>
                </button>

                {/* Lệnh 037: bỏ nút khiên Tiến độ ở đây (anh Hán chọn); Admin mở
                    Tiến độ xác nhận từ nút trong hộp Xác nhận. */}

                {/* Exclusive CSV / JSON Export & Import */}
                <button
                  type="button"
                  onClick={() => setBackupModalOpen(true)}
                  className="px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                  title="Độc quyền Admin: Xuất/Nhập CSV (26 cột UTF-8 BOM) & JSON"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">CSV / JSON</span>
                </button>
              </>
            )}

            {/* 25/12/2026: Ngày giỗ quan trọng hiện mọi vai trò ở đầu trang,
                ngoài nút trong thanh 4 nút của Thành viên. */}
            <button
              type="button"
              onClick={() => setGioQuanTrongOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Ngày giỗ quan trọng của họ"
            >
              <Calendar className="w-4 h-4 text-amber-200" />
              <span>Ngày giỗ quan trọng</span>
            </button>

            {/* Lệnh 013: nút Hướng dẫn (mọi vai trò) */}
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-50 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
              title="Hướng dẫn dùng app"
            >
              <HelpCircle className="w-4 h-4 text-amber-200" />
              <span>Hướng dẫn</span>
            </button>

            {/* Cài như app ra màn hình chính (ẩn khi đã cài và đang mở như app) */}
            {!runningAsApp && (
              <button
                type="button"
                onClick={() => setPwaModalOpen(true)}
                className="min-h-9 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-100 border border-white/15 text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                title="Cài như app ra màn hình chính, xem được cả khi không có mạng"
              >
                <Smartphone className="w-4 h-4 text-amber-200" />
                <span>Cài như app</span>
              </button>
            )}

            {/* Role Badge / Login Switcher */}
            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1 border transition cursor-pointer ${
                store.role === 'admin'
                  ? 'bg-emerald-400 text-emerald-950 border-emerald-200'
                  : store.role === 'member'
                    ? 'bg-sky-300 text-sky-950 border-sky-200'
                    : 'bg-black/30 hover:bg-black/45 text-amber-100 border-amber-300/30'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" />
              <span>
                {store.role === 'admin'
                  ? 'Admin'
                  : store.role === 'member'
                    ? 'Thành viên'
                    : 'Khách'}
              </span>
              <ChevronDown className="w-3 h-3" />
            </button>

            {/* 25/12/2026 anh Hùng: 2 nút tab Admin đưa lên cạnh nút Admin cho gọn. */}
            {store.role === 'admin' && (
              <>
                <button
                  type="button"
                  onClick={() => setActiveTab('ORG_CHART')}
                  className={`px-3 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'ORG_CHART'
                      ? 'bg-amber-400 text-amber-950 shadow-2xs'
                      : 'bg-white/10 text-amber-100 hover:bg-white/20'
                  }`}
                >
                  <FolderTree className="w-3.5 h-3.5" /> Sơ đồ Gia phả chính
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('ADMIN_EDITOR')}
                  className={`px-3 py-1 rounded-lg font-bold inline-flex items-center gap-1.5 transition cursor-pointer ${
                    activeTab === 'ADMIN_EDITOR'
                      ? 'bg-amber-400 text-amber-950 shadow-2xs'
                      : 'bg-white/10 text-amber-100 hover:bg-white/20'
                  }`}
                >
                  <Wrench className="w-3.5 h-3.5" /> 🛠️ Sửa thông tin & Nối nhánh
                  {warnings.length > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-red-800 text-amber-200 text-[10px]">
                      {warnings.length}
                    </span>
                  )}
                </button>
              </>
            )}
          </div>
        </div>

      </header>

      {/* Đang xem bản lưu trên máy (mất mạng): báo rõ + nút tải lại */}
      {store.offlineData && store.members.length > 0 && (
        <div className="px-3 py-2 bg-sky-100 border-b border-sky-300 text-sky-950 shrink-0 z-20 flex flex-wrap items-center justify-center gap-x-3 gap-y-1.5 text-center">
          <p className="text-base font-semibold">
            Đang xem bản lưu trên máy (chưa có mạng)
            {store.offlineSavedAt
              ? ` — lưu lúc ${new Date(store.offlineSavedAt).toLocaleString('vi-VN')}`
              : ''}
            .
          </p>
          <button
            type="button"
            onClick={() => void store.reloadData()}
            className="min-h-9 px-3 py-1.5 rounded-xl bg-red-800 hover:bg-red-900 text-white text-sm font-bold cursor-pointer shadow-sm transition"
          >
            Tải lại
          </button>
        </div>
      )}

      {/* Thanh nút to, chữ lớn cho Thành viên (người cao tuổi dễ dùng):
          4 việc chính, dùng lại đúng tính năng cây / tìm / giỗ / hướng dẫn. */}
      {store.role === 'member' && (
        <nav
          aria-label="Việc chính"
          className="px-3 py-1.5 bg-amber-50 border-b border-amber-200 shrink-0 z-20"
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 max-w-3xl mx-auto">
            <button
              type="button"
              onClick={() => {
                setActiveTab('ORG_CHART');
                setSimpleSearchOpen(false);
                treeActions?.expandAll();
              }}
              className="min-h-9 px-2 py-1.5 rounded-xl bg-red-800 hover:bg-red-900 text-white text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 shadow cursor-pointer transition"
            >
              <FolderTree className="w-4 h-4 shrink-0" />
              Xem cây phả đồ
            </button>
            <button
              type="button"
              aria-expanded={simpleSearchOpen}
              onClick={() => setSimpleSearchOpen((v) => !v)}
              className="min-h-9 px-2 py-1.5 rounded-xl bg-white hover:bg-amber-100 border-2 border-amber-400 text-red-900 text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition"
            >
              <Search className="w-4 h-4 shrink-0" />
              Tìm người
            </button>
            <button
              type="button"
              onClick={() => setLunarModalOpen(true)}
              className="min-h-9 px-2 py-1.5 rounded-xl bg-white hover:bg-amber-100 border-2 border-amber-400 text-red-900 text-sm sm:text-base font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer transition"
            >
              <Calendar className="w-4 h-4 shrink-0" />
              Ngày giỗ sắp tới
            </button>
            <button
              type="button"
              onClick={() => setGioQuanTrongOpen(true)}
              className="min-h-9 px-2 py-1.5 rounded-xl bg-white hover:bg-amber-100 border-2 border-amber-400 text-red-900 text-sm sm:text-base font-bold inline-flex items-center gap-2 justify-center shadow-sm cursor-pointer transition"
            >
              <Calendar className="w-4 h-4 shrink-0" />
              Ngày giỗ quan trọng
            </button>
          </div>
          {simpleSearchOpen && (
            <div className="max-w-3xl mx-auto mt-2">
              {renderSearchBox('simple', 'relative w-full')}
              <p className="mt-1.5 text-base text-stone-600">
                Gõ tên rồi bấm vào tên hiện ra để xem thẻ của người đó.
              </p>
            </div>
          )}
        </nav>
      )}

      {/* Collapsible Filter Bar (for Guest, Member, Admin on Org Chart) */}
      {showFilterBar && activeTab === 'ORG_CHART' && (
        <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 z-20">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-red-900">Bộ lọc phả đồ:</span>

            <select
              value={filterDoi}
              onChange={(e) =>
                setFilterDoi(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Tất cả Đời (1–{generationsList[generationsList.length - 1] || 9})</option>
              {generationsList.map((d) => (
                <option key={d} value={d}>
                  Đời thứ {d}
                </option>
              ))}
            </select>

            <select
              value={filterChi}
              onChange={(e) => setFilterChi(e.target.value as any)}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Tất cả Chi</option>
              <option value="Chi I">Chi I (cụ Xuân Viêm)</option>
              <option value="Chi II">Chi II (cụ Hữu Bút)</option>
              <option value="Chi III">Chi III (cụ Hữu Quynh)</option>
              <option value="Chi 1 - Tân Liêu">Chi 1 - Tân Liêu (cụ Hữu Chí)</option>
              <option value="Chi 2 - Tân Liêu">Chi 2 - Tân Liêu (cụ Hữu Đản)</option>
              <option value="chua">Chưa phân chi</option>
            </select>

            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as any)}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Sống & Đã mất</option>
              <option value="con_song">Còn sống</option>
              <option value="da_mat">Đã mất</option>
            </select>

            <select
              value={filterAcademic}
              onChange={(e) => setFilterAcademic(e.target.value as any)}
              className="px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold"
            >
              <option value="all">Tất cả (cả Liệt sỹ)</option>
              <option value="liet_sy">Liệt sỹ</option>
            </select>

            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-amber-300 bg-white font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={filterNeedsCheck}
                onChange={(e) => setFilterNeedsCheck(e.target.checked)}
              />
              <span>⚠ Cần kiểm tra (OCR / Đứt nhánh)</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            {isAnyFilterActive && (
              <>
                <button
                  type="button"
                  onClick={() => setShowFilteredResultsDrawer((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-red-800 text-white font-bold cursor-pointer"
                >
                  Xem {filteredMembers.length} kết quả
                </button>
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-2.5 py-1 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-semibold cursor-pointer"
                >
                  Xóa lọc
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Filtered Results Quick Jump Bar */}
      {isAnyFilterActive && showFilteredResultsDrawer && activeTab === 'ORG_CHART' && (
        <div className="px-4 py-2 bg-white border-b border-stone-200 max-h-40 overflow-y-auto shrink-0 z-20">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <strong className="text-stone-800">
              Kết quả lọc ({filteredMembers.length} thành viên) — Bấm vào tên để tự trượt tới thẻ:
            </strong>
            <button
              type="button"
              onClick={() => setShowFilteredResultsDrawer(false)}
              className="text-stone-500 hover:text-stone-900 font-semibold cursor-pointer"
            >
              Đóng ✕
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {filteredMembers.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => jumpAndFocusMember(m, true)}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold cursor-pointer ${
                  m.vai_tro === 'xuat_dinh'
                    ? 'bg-red-50 border-red-200 text-red-900 hover:bg-red-100'
                    : m.vai_tro === 'vo_dau'
                      ? 'bg-stone-100 border-stone-300 text-stone-900 hover:bg-stone-200'
                      : 'bg-sky-50 border-sky-200 text-sky-900 hover:bg-sky-100'
                }`}
              >
                [Đ{m.doi}] {m.ho_ten}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Điện thoại (<lg): chú giải màu + Đời 1–4/Mở hết/Thu gọn gom vào
          nút xổ xuống "Hướng dẫn hiển thị" phía trên cây — cây rộng tối đa. */}
      <div className="lg:hidden relative px-3 py-1.5 bg-amber-50 border-b border-amber-200 shrink-0 z-20">
        <div className="flex items-center gap-2">
          {activeTab === 'ORG_CHART' && (
            <button
              type="button"
              onClick={() => setDisplayGuideOpen((v) => !v)}
              aria-expanded={displayGuideOpen}
              className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-xs font-bold text-red-900 cursor-pointer"
            >
              Hướng dẫn hiển thị
              {displayGuideOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          {renderSearchBox('mobile', 'relative flex-1 min-w-0')}
        </div>
        {activeTab === 'ORG_CHART' && displayGuideOpen && (
          <div className="absolute left-3 right-3 top-full mt-1 bg-white border border-amber-300 rounded-xl shadow-xl px-3 py-2.5 z-30">
            <TreeDisplayControls
              actions={treeActions}
              variant="panel"
              onAction={() => setDisplayGuideOpen(false)}
            />
            <div className="mt-2.5">
              <UpdateGuide />
            </div>
          </div>
        )}
      </div>

      {/* Nhắc giỗ sắp tới (30 ngày) — hiện sau đăng nhập, bấm tên để tới thẻ.
          Điện thoại: hàng gọn xổ xuống thành danh sách; màn rộng: chip ngang. */}
      {upcomingGio.length > 0 && !gioBannerDismissed && (
        <div className="px-3 sm:px-4 py-2 bg-amber-100 border-b border-amber-300 shrink-0 z-20">
          {/* Điện thoại */}
          <div className="sm:hidden">
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setGioListOpen((v) => !v)}
                aria-expanded={gioListOpen}
                className="flex-1 min-w-0 inline-flex items-center gap-1.5 font-bold text-amber-950 cursor-pointer text-left"
              >
                <Bell className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate-vn">
                  Giỗ sắp tới ({upcomingGio.length}) • {upcomingGio[0].member.ho_ten} •{' '}
                  {daysLeftLabel(upcomingGio[0].daysLeft)}
                </span>
                {gioListOpen ? (
                  <ChevronUp className="w-4 h-4 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 shrink-0" />
                )}
              </button>
              <button
                type="button"
                aria-label="Ẩn nhắc giỗ hôm nay"
                onClick={dismissGioBanner}
                className="shrink-0 p-1 rounded-lg hover:bg-amber-200 text-amber-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {gioListOpen && (
              <div className="mt-2 space-y-1.5 max-h-64 overflow-y-auto">
                {upcomingGio.map((item) => (
                  <button
                    key={item.member.id}
                    type="button"
                    onClick={() => {
                      setGioListOpen(false);
                      jumpAndFocusMember(item.member, true);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg bg-white border border-amber-300 hover:bg-amber-50 text-left cursor-pointer"
                  >
                    <span className="block text-xs font-bold text-amber-950">
                      {item.member.ho_ten}
                    </span>
                    <span className="block text-[11px] text-amber-900">
                      Giỗ {item.lunarText} ÂL ({item.solarDate.getDate()}/
                      {item.solarDate.getMonth() + 1}/{item.solarDate.getFullYear()} DL) •{' '}
                      {daysLeftLabel(item.daysLeft)}
                    </span>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setGioListOpen(false)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-amber-200/70 hover:bg-amber-200 text-xs font-bold text-amber-950 cursor-pointer"
                >
                  Thu lại
                </button>
              </div>
            )}
          </div>
          {/* Màn rộng: chip xuống hàng, hiện trọn vẹn, không cuộn ngang/cắt chữ */}
          <div className="hidden sm:flex items-start gap-2 text-xs min-w-0">
            <span className="font-bold text-amber-950 flex items-center gap-1 shrink-0 pt-1">
              <Bell className="w-3.5 h-3.5" /> Giỗ sắp tới{store.gioSelectedIds.length > 0 ? ' (đã chọn)' : ''}:
            </span>
            <div className="flex flex-1 min-w-0 flex-wrap gap-1.5 py-0.5">
              {upcomingGio.map((item) => (
                <button
                  key={item.member.id}
                  type="button"
                  onClick={() => jumpAndFocusMember(item.member, true)}
                  className="shrink-0 px-2 py-0.5 lg:text-[11px] rounded-lg bg-white border border-amber-300 hover:bg-amber-50 font-semibold text-amber-950 whitespace-nowrap cursor-pointer"
                  title={`Giỗ ${item.lunarText} Âm lịch (${item.solarDate.getDate()}/${item.solarDate.getMonth() + 1}/${item.solarDate.getFullYear()} Dương lịch)`}
                >
                  {item.member.ho_ten} • Giỗ {item.lunarText} ÂL (
                  {item.solarDate.getDate()}/{item.solarDate.getMonth() + 1} DL) •{' '}
                  {daysLeftLabel(item.daysLeft)}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label="Ẩn nhắc giỗ hôm nay"
              onClick={dismissGioBanner}
              className="shrink-0 p-1 rounded-lg hover:bg-amber-200 text-amber-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {/* Main workspace: error boundary so a crash in one tab never blanks the whole app */}
      <ErrorBoundary resetKeys={[activeTab]} onReset={() => setActiveTab('ORG_CHART')}>
      {activeTab === 'ORG_CHART' ? (
        <OrgChartCanvas
          members={treeMembers}
          selectedMemberId={selectedMemberId}
          highlightedMemberId={highlightedMemberId}
          focusedRootId={focusedRootId}
          onSetFocusedRootId={setFocusedRootId}
          onSelectMember={(m) => setSelectedMemberId(m.id)}
          matchingFilterIds={matchingFilterIds}
          pendingTargetIds={pendingTargetIds}
          warningMemberIds={warningMemberIds}
          focusRequest={focusRequest}
          avatarUrls={store.avatarUrls}
          hideLegendBar
          onRegisterTreeControls={registerTreeControls}
        />
      ) : (
        <AdminBranchEditorTab
          members={store.members}
          unlocked={store.editTabUnlocked}
          onVerifyPassword={store.verifyAdminForEditTab}
          undoStack={store.undoStack}
          editorName={store.editorName}
          onEditorNameChange={store.setEditorName}
          onCommitCompared={(plan, label, ctx, consumeUndo) =>
            store.commitComparedChanges({
              plan,
              label,
              source: ctx.source,
              confirmedBy: ctx.confirmedBy,
              changedBy: ctx.changedBy,
              consumeUndo,
            })
          }
          fetchChangesForMembers={store.fetchChangesForMembers}
          fetchFreshMembers={store.fetchFreshMembers}
          prepareProposed={store.prepareProposedWithSpouseSync}
          onOpenDirectEditModal={(member, isNew = false) =>
            setDirectEditState({ open: true, member, isNew })
          }
          generateNextMemberId={store.generateNextMemberId}
          avatarUrls={store.avatarUrls}
        />
      )}
      </ErrorBoundary>

      {/* Side Drawer / Bottom Sheet for Member Details */}
      <MemberDetailDrawer
        key={selectedMember?.id ?? 'none'}
        member={selectedMember}
        allMembers={store.members}
        pendingRequests={store.pendingOnly}
        role={store.role}
        media={selectedMember ? store.media.filter((x) => x.member_id === selectedMember.id) : []}
        stories={selectedMember ? store.stories.filter((x) => x.member_id === selectedMember.id) : []}
        mediaAvailable={store.mediaAvailable}
        storiesAvailable={store.storiesAvailable}
        avatarUrl={selectedMember ? store.avatarUrls.get(selectedMember.id) : undefined}
        onUploadAvatar={store.uploadAvatar}
        onRemoveAvatar={store.removeAvatar}
        onAddPhotos={store.addPhotos}
        onUpdateCaption={store.updateMediaCaption}
        onDeleteMedia={store.deleteMedia}
        onXoaAnh={store.xoaAnh}
        onAddGravePhoto={store.addGravePhoto}
        onSaveStory={store.saveStory}
        onDeleteStory={store.deleteStory}
        onAssignChildMother={(child, motherId) => {
          const motherName = motherId
            ? (store.members.find((m) => m.id === motherId)?.ho_ten ?? motherId)
            : '';
          return store.adminUpdateMembers(
            [{ ...child, id_me: motherId }],
            motherId
              ? `Gán mẹ cho ${child.ho_ten}: ${motherName}`
              : `Gỡ gán mẹ của ${child.ho_ten}`,
          );
        }}
        confirmationAvailable={store.confirmationAvailable}
        editorName={store.editorName}
        onConfirmMember={(member, byName) => store.confirmMember(member, byName)}
        onRevokeConfirmation={
          store.role === 'admin'
            ? (member, adminName) => store.adminRevokeConfirmation(member, adminName)
            : undefined
        }
        onConfirmChildMother={async (mother, changes, byName) => {
          // Lệnh 021 lần 3: Thành viên ghi qua RPC set_child_mother (chỉ đổi
          // id_me); đường lưu của Admin (save_members) không nhận Thành viên.
          await store.memberSetChildMother(mother, changes, byName, motherConfirmNote(mother, changes, byName));
        }}
        gioSelected={
          selectedMember ? store.gioSelectedIds.includes(selectedMember.id) : false
        }
        onToggleGioSelected={store.toggleGioSelected}
        onReorderWife={async (wife, newOrder) => {
          await store.adminUpdateMembers([{ ...wife, thu_tu: newOrder }], `Sắp xếp thứ tự vợ ${wife.ho_ten} thành vợ thứ ${newOrder}`);
        }}
        onProposeWifeOrder={async (husband, orderedWives, byName) => {
          const current = wivesOfHusband(store.members, husband.id);
          await store.submitPendingRequest({
            targetId: husband.id,
            baseVersion: husband.version || 1,
            type: WIFE_ORDER_REQUEST_TYPE,
            note: `Đề xuất thứ tự vợ của ${husband.ho_ten}: ${orderedWives.map((w, i) => `Vợ thứ ${i + 1}: ${w.ho_ten}`).join('; ')}`,
            by: byName,
            changes: {
              [WIFE_ORDER_CHANGE_FIELD]: {
                old: encodeWifeOrder(current.map((w) => w.id)),
                new: encodeWifeOrder(orderedWives.map((w) => w.id)),
              },
            },
          });
        }}
        onTogglePrintVisible={async (m, visible) => {
          await store.adminUpdateMembers([{ ...m, hien_thi_in: visible }], `${visible ? 'Hiển thị' : 'Ẩn'} ${m.ho_ten} trên phả đồ và file in`);
        }}
        fetchMemberChanges={store.fetchMemberChanges}
        onRestoreChange={async (member, change: MemberChange) => {
          // Khôi phục old_value qua đường sửa trực tiếp (ghi dòng nhật ký
          // mới, không xóa dòng cũ). Chưa điền "Bạn là ai" thì nhắc điền
          // trong form sửa Admin trước.
          if (!store.editorName.trim()) {
            store.showToast(
              'Chưa khôi phục được: cần điền "Bạn là ai" trong form Sửa trực tiếp (Admin) trước để ghi nhật ký.',
              'error',
            );
            throw new Error('Thiếu tên người sửa');
          }
          const field = change.field as CsvColumnKey;
          const raw = change.old_value ?? '';
          const restored: Member = {
            ...member,
            [field]:
              field === 'doi' || field === 'thu_tu'
                ? Math.max(1, parseInt(raw, 10) || 1)
                : field === 'chua_xac_minh' || field === 'hien_thi_in'
                  ? raw === '1' || raw === 'true'
                  : raw,
          } as Member;
          await store.adminUpdateMembers(
            [restored],
            `Khôi phục ${field} của ${member.ho_ten} từ lịch sử`,
            false,
            {
              source: 'admin_direct',
              confirmedBy: `Khôi phục từ lịch sử ngày ${formatChangeTime(change.created_at)}`,
              changedBy: store.editorName.trim(),
            },
          );
        }}
        showToast={store.showToast}
        onClose={() => setSelectedMemberId(null)}
        onNavigateToMember={(m) => jumpAndFocusMember(m, true)}
        onFocusSubtree={(id) => setFocusedRootId(id)}
        onOpenProposalModal={(member, mode = 'edit') =>
          setProposalState({ open: true, member, mode })
        }
        onOpenDirectAdminEdit={(member) =>
          setDirectEditState({ open: true, member, isNew: false })
        }
        onOpenKinshipFromMember={(member) => {
          setKinshipInitialMember(member);
          setKinshipModalOpen(true);
        }}
      />

      {/* Modals */}
      <NgayGioQuanTrongModal open={gioQuanTrongOpen} onClose={() => setGioQuanTrongOpen(false)} />
      <LunarCalendarModal
        open={lunarModalOpen}
        members={store.members}
        onClose={() => setLunarModalOpen(false)}
        onSelectMember={(m) => jumpAndFocusMember(m, true)}
        gioSelectedIds={store.gioSelectedIds}
        gioRemindDays={store.gioRemindDays}
        editorName={store.editorName}
        onToggleGioSelected={store.toggleGioSelected}
        onClearGioSelected={store.clearGioSelected}
        onGioRemindDaysChange={store.setGioRemindDays}
        showToast={store.showToast}
      />

      <StatisticsModal
        open={statsModalOpen}
        members={store.members}
        onClose={() => setStatsModalOpen(false)}
      />

      <PrintModal
        open={printModalOpen}
        members={store.members}
        settings={store.settings}
        avatarUrls={store.avatarUrls}
        onClose={() => setPrintModalOpen(false)}
        isAdmin={store.role === 'admin'}
        editorName={store.editorName}
        onEditorNameChange={store.setEditorName}
        onLogFinalExport={logFinalExport}
        onOpenMember={(member) => {
          setPrintModalOpen(false);
          jumpAndFocusMember(member, true);
        }}
      />

      <ConfirmationListModal
        open={confirmationListOpen}
        members={store.members}
        onOpenMember={(member) => {
          setConfirmationListOpen(false);
          jumpAndFocusMember(member, true);
        }}
        onClose={() => setConfirmationListOpen(false)}
        onOpenProgress={
          store.role === 'admin' || store.role === 'member'
            ? () => {
                setConfirmationListOpen(false);
                setConfirmationProgressOpen(true);
              }
            : undefined
        }
      />

      {/* Lệnh 037 + anh Hán 16/12: Tiến độ mở cho cả Thành viên, xem danh sách từng chi;
          phần duyệt/chờ duyệt/tranh chấp chỉ hiện khi isAdmin. */}
      {(store.role === 'admin' || store.role === 'member') && (
        <ConfirmationProgressModal
          open={confirmationProgressOpen}
          isAdmin={store.role === 'admin'}
          members={store.members}
          confirmations={store.confirmations}
          pendingRequests={store.pendingOnly}
          available={store.confirmationAvailable}
          editorName={store.editorName}
          onEditorNameChange={store.setEditorName}
          onApproveConfirmation={store.adminApproveConfirmation}
          onConfirmMember={(member, byName) => store.confirmMember(member, byName)}
          onOpenMember={(member) => {
            setConfirmationProgressOpen(false);
            jumpAndFocusMember(member, true);
          }}
          onClose={() => setConfirmationProgressOpen(false)}
        />
      )}

      <KinshipModal
        open={kinshipModalOpen}
        members={store.members}
        initialMemberA={kinshipInitialMember}
        onClose={() => setKinshipModalOpen(false)}
      />

      <ProposalModal
        open={proposalState.open}
        targetMember={proposalState.member}
        initialMode={proposalState.mode}
        allMembers={store.members}
        pendingRequests={store.pendingOnly}
        role={store.role}
        onLoginPassword={store.loginWithPassword}
        generateNextMemberId={store.generateNextMemberId}
        onSubmitProposal={store.submitPendingRequest}
        onClose={() => setProposalState({ open: false, member: null, mode: 'edit' })}
        startWithAdd={proposalState.startWithAdd === true}
        onSubmitted={(member) => {
          const fresh = store.members.find((m) => m.id === member.id) ?? member;
          jumpAndFocusMember(fresh, true);
        }}
      />

      {store.role === 'admin' && (
        <>
          <ApprovalQueueModal
            open={approvalModalOpen}
            members={store.members}
            requests={store.requests}
            settings={store.settings}
            anhChoXoa={anhChoXoa(store.media)}
            onDuyetXoaAnh={store.duyetXoaAnh}
            onGiuAnh={store.giuAnh}
            onApprove={store.approvePendingRequest}
            onReject={store.rejectPendingRequest}
            onChangePassword={store.changePassword}
            onUpdateReminderSettings={store.updateReminderSettings}
            initialTab={approvalInitialTab}
            onClose={() => setApprovalModalOpen(false)}
          />

          <AdminBackupModal
            open={backupModalOpen}
            members={store.members}
            requests={store.requests}
            supabaseNeedsSeed={store.supabaseNeedsSeed}
            isSupabaseConfigured={store.isSupabaseConfigured}
            editorName={store.editorName}
            onEditorNameChange={store.setEditorName}
            onSeedBundledToSupabase={store.seedBundledCsvToSupabase}
            onCommitImport={(plan, label, ctx) =>
              store.commitComparedChanges({
                plan,
                label,
                source: 'import_csv',
                confirmedBy: ctx.confirmedBy,
                changedBy: ctx.changedBy,
              })
            }
            fetchAllMemberChanges={store.fetchAllMemberChanges}
            fetchChangesForMembers={store.fetchChangesForMembers}
            fetchChangesSince={store.fetchChangesSince}
            fetchFreshMembers={store.fetchFreshMembers}
            getLastExportAt={store.getLastExportAt}
            recordExport={store.recordExport}
            prepareProposed={store.prepareProposedWithSpouseSync}
            onCheckAdminPassword={store.checkAdminPassword}
            onLogFinalExportReasons={(reasons) =>
              store.logFinalExportReasons(reasons, store.editorName).then(() => undefined)
            }
            onClose={() => setBackupModalOpen(false)}
          />

          <ChangeHistoryModal
            open={changeHistoryModalOpen}
            members={store.members}
            fetchChangeHistory={store.fetchChangeHistory}
            onClose={() => setChangeHistoryModalOpen(false)}
          />

          <AdminDirectEditModal
            open={directEditState.open}
            member={directEditState.member}
            allMembers={store.members}
            isNew={directEditState.isNew}
            editorName={store.editorName}
            onEditorNameChange={store.setEditorName}
            onSave={(updated, label, ctx) =>
              store.adminUpdateMembers([updated], label, false, ctx)
            }
            onDelete={store.adminDeleteMember}
            onClose={() => setDirectEditState({ open: false, member: null, isNew: false })}
            onSaved={(updated) => {
              const fresh = store.members.find((m) => m.id === updated.id) ?? updated;
              jumpAndFocusMember(fresh, true);
            }}
          />
        </>
      )}
      <LoginModal
        open={loginModalOpen}
        currentRole={store.role}
        onLogin={store.loginWithPassword}
        onLogout={store.logout}
        onClose={() => setLoginModalOpen(false)}
      />

      {guideOpen ? <GuideModal onClose={() => setGuideOpen(false)} showProcess={store.role === 'admin'} /> : null}
      <PwaInstallModal
        open={pwaModalOpen}
        canNativeInstall={Boolean(deferredInstallPrompt)}
        onTriggerNativeInstall={async () => {
          if (!deferredInstallPrompt) return;
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
          setDeferredInstallPrompt(null);
        }}
        onClose={() => setPwaModalOpen(false)}
      />

      {/* Toast Notification */}
      {store.toast && (
        <div
          className={`fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl shadow-xl border text-xs sm:text-sm font-bold flex items-center gap-2 max-w-[92vw] ${
            store.toast.tone === 'error'
              ? 'bg-rose-900 text-white border-rose-400'
              : store.toast.tone === 'info'
                ? 'bg-stone-900 text-amber-100 border-amber-400/50'
                : 'bg-emerald-900 text-white border-emerald-400'
          }`}
        >
          <span>{store.toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
