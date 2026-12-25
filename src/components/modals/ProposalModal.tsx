import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, Search, Send, UserPlus, X } from 'lucide-react';
import { PasswordInput } from '../common/PasswordInput';
import { UpdateGuide } from './UpdateGuide';
import { HelpButton } from './Guide';
import { PersonRow } from '../common/PersonPicker';
import { TRO_GIUP_THEO_O } from '../../content/huongDan';
import { buildPersonIndex, lineageText, sameNameInDoi } from '../../utils/lineage';
import { OrderNumberInput } from '../common/OrderNumberInput';
import { identityChangeWarnings, kiemNam, normalizeHoTen, rankMemberSearch } from '../../utils/genealogyRules';
import {
  CSV_COLUMNS,
  CsvColumnKey,
  FIELD_LABELS,
  FieldDelta,
  Member,
  PendingRequest,
  REQUEST_TYPE_LABELS,
  RequestType,
  UserRole,
  VAI_TRO_LABELS,
  isContactField,
  showsContactInfo,
} from '../../types/genealogy';

interface ProposalModalProps {
  open: boolean;
  targetMember: Member | null;
  initialMode?: 'edit' | 'add_child' | 'add_spouse';
  allMembers: Member[];
  pendingRequests: PendingRequest[];
  role: UserRole;
  onLoginPassword: (password: string, asAdmin?: boolean) => Promise<UserRole | null>;
  generateNextMemberId: (doi: number, vaiTro: Member['vai_tro'], husbandId?: string) => string;
  onSubmitProposal: (params: {
    targetId: string;
    baseVersion: number;
    type: string;
    note: string;
    by: string;
    changes: Record<string, FieldDelta>;
  }) => Promise<unknown>;
  onClose: () => void;
  /** Gửi xong: quay về chi tiết người vừa sửa (thêm con/vợ: về bố/chồng). */
  onSubmitted?: (member: Member) => void;
  /** Nút "Thêm người" trên màn chính: mở thẳng phần chọn cách thêm người mới. */
  startWithAdd?: boolean;
  /** Mục 4: gửi từ trang xác nhận theo chi -> pending_requests type='xac_nhan'. */
  requestTypeOverride?: string;
  /** Trang xác nhận: không hiện số điện thoại/địa chỉ trong form sửa. */
  hidePrivateFields?: boolean;
  /** Chỉ sửa hồ sơ hiện tại (ẩn tab thêm con/vợ). */
  editOnly?: boolean;
  /** Điền sẵn tên người gửi (tên tự khai ở trang xác nhận). */
  initialSenderName?: string;
  /** Ghi chú điền sẵn (vd quan hệ tự khai ở trang xác nhận). */
  initialNote?: string;
}

const EDITABLE_PROFILE_FIELDS: CsvColumnKey[] = [
  'ho_ten',
  'biet_danh',
  'trang_thai',
  'nam_sinh',
  'ngay_mat',
  'ngay_gio_am',
  'thong_tin_chong',
  // Lệnh 024 (15/12): form đề xuất bỏ Nghề nghiệp, Nơi công tác, Học vị,
  // Học hàm, Giải thưởng — liên hệ chỉ còn SĐT và địa chỉ. Dữ liệu cũ của
  // các ô này vẫn giữ nguyên (không bị xoá khi gửi đề xuất); Admin vẫn sửa
  // được ở màn Sửa trực tiếp. Lệnh 025: Admin cũng không còn thấy/sửa 5 ô này.
  'so_dien_thoai',
  'dia_chi',
  'noi_an_tang',
  'link_ban_do',
  'ghi_chu',
  'thu_tu',
  'hien_thi_in',
];


type ProposalMode = 'edit' | 'add_child' | 'add_spouse';

export const ProposalModal: React.FC<ProposalModalProps> = ({
  open,
  targetMember,
  initialMode = 'edit',
  allMembers,
  pendingRequests,
  role,
  onLoginPassword,
  generateNextMemberId,
  onSubmitProposal,
  onClose,
  onSubmitted,
  startWithAdd = false,
  requestTypeOverride,
  hidePrivateFields = false,
  editOnly = false,
  initialSenderName,
  initialNote,
}) => {
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [mode, setMode] = useState<'edit' | 'add_child' | 'add_spouse'>(initialMode);
  const [reqType, setReqType] = useState<RequestType>('CAP_NHAT_MOI');
  const [senderName, setSenderName] = useState(() => {
    try {
      return localStorage.getItem('gia_pha_sender_name') || '';
    } catch {
      return '';
    }
  });
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState<Record<string, string | number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  // Bước chọn người: mở chung (không có targetMember) thì tìm/chọn tên
  // hoặc thêm mới trước, không mặc định Cụ Tổ. Mở từ chi tiết một người
  // cụ thể (có targetMember) thì vào thẳng form với người đó.
  const [step, setStep] = useState<'pick' | 'form'>('form');
  const [pickedMember, setPickedMember] = useState<Member | null>(null);
  const [pickIntent, setPickIntent] = useState<ProposalMode>('edit');
  const [presetChildRole, setPresetChildRole] = useState<Member['vai_tro'] | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [identityConfirmed, setIdentityConfirmed] = useState(false);
  // Nút "Thêm người": mở thẳng phần chọn cách thêm (thêm con / vợ / con dâu chưa rõ chồng).
  const [addChooser, setAddChooser] = useState(false);
  const initKeyRef = useRef('');

  const activeMember = pickedMember ?? targetMember;

  /** Dựng draft cho một đối tượng + chế độ (sửa / thêm con / thêm vợ). */
  const buildDraft = (
    member: Member,
    forMode: ProposalMode,
    childRole?: Member['vai_tro'] | null
  ): Record<string, string | number> => {
    if (forMode === 'add_child') {
      const existingKids = allMembers.filter(
        (m) => m.id_bo === member.id && (m.vai_tro !== 'vo_dau' || !m.id_chong)
      );
      const nextOrder =
        existingKids.length > 0 ? Math.max(...existingKids.map((k) => k.thu_tu)) + 1 : 1;
      const newDoi = member.doi + 1;
      const vaiTro = childRole ?? 'xuat_dinh';
      return {
        id: generateNextMemberId(newDoi, 'xuat_dinh'),
        ho_ten: '',
        vai_tro: vaiTro,
        gioi_tinh: vaiTro === 'xuat_dinh' ? 'Nam' : 'Nu',
        doi: newDoi,
        id_bo: member.id,
        id_chong: '',
        thu_tu: nextOrder,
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
        id_me: '',
        biet_danh: '',
        noi_an_tang: '',
        link_ban_do: '',
        hien_thi_in: '1',
      };
    }
    if (forMode === 'add_spouse') {
      const existingWives = allMembers.filter(
        (m) => m.vai_tro === 'vo_dau' && m.id_chong === member.id
      );
      const nextWifeOrder =
        existingWives.length > 0 ? Math.max(...existingWives.map((w) => w.thu_tu)) + 1 : 1;
      return {
        id: generateNextMemberId(member.doi, 'vo_dau', member.id),
        ho_ten: '',
        vai_tro: 'vo_dau',
        gioi_tinh: 'Nu',
        doi: member.doi,
        id_bo: '',
        id_chong: member.id,
        thu_tu: nextWifeOrder,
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
        ghi_chu: `Vợ của ${member.ho_ten}`,
        biet_danh: '',
        noi_an_tang: '',
        link_ban_do: '',
        hien_thi_in: '1',
      };
    }
    const init: Record<string, string | number> = {};
    for (const col of CSV_COLUMNS) {
      // "Chưa xác minh" + mẹ (id_me) là Admin-only, không đưa vào đề xuất Thành viên.
      if (col === 'chua_xac_minh' || col === 'id_me') continue;
      // Ghi chú nội bộ không nạp vào form Thành viên.
      if (col === 'ghi_chu' && role !== 'admin') { init[col] = ''; continue; }
      init[col] = col === 'hien_thi_in' ? (member.hien_thi_in === false ? '0' : '1') : member[col] as string | number;
    }
    return init;
  };

  useEffect(() => {
    if (!open) {
      initKeyRef.current = '';
      return;
    }
    const key = `${targetMember?.id ?? 'pick'}|${initialMode}|${editOnly ? 'editOnly' : ''}|${startWithAdd ? 'add' : ''}`;
    if (initKeyRef.current === key) return;
    initKeyRef.current = key;
    setErrorMsg('');
    setNote(initialNote?.trim() ?? '');
    if (initialSenderName?.trim()) setSenderName(initialSenderName.trim());
    setPickedMember(null);
    setSearchQuery('');
    setIdentityConfirmed(false);
    setPickIntent('edit');
    setPresetChildRole(null);
    setAddChooser(startWithAdd);
    if (!targetMember) {
      // Mở chung: bắt đầu từ chọn/tìm kiếm tên hoặc thêm mới người.
      setStep('pick');
      setMode('edit');
      setDraft({});
      return;
    }
    // Mở từ chi tiết một người cụ thể: điền sẵn người đó, vào thẳng form.
    const startMode = editOnly ? 'edit' : initialMode;
    setStep('form');
    setMode(startMode);
    setReqType(startMode === 'edit' ? 'CAP_NHAT_MOI' : 'THEM_NGUOI');
    setDraft(buildDraft(targetMember, startMode));
    // buildDraft đọc allMembers/generateNextMemberId tại thời điểm mở;
    // không chạy lại khi dữ liệu realtime đổi để tránh mất nội dung đang gõ.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, targetMember, initialMode, editOnly, startWithAdd]);

  const existingPendingForTarget = useMemo(() => {
    if (!activeMember) return [];
    return pendingRequests.filter(
      (r) => r.status === 'PENDING' && r.target_id === activeMember.id
    );
  }, [pendingRequests, activeMember]);

  // 25/12/2026 anh Hùng: ghi chú nội bộ, Thành viên không xem/sửa ô này;
  // thông tin bổ sung ghi ở ô Ghi chú mô tả khi gửi đề xuất, Admin duyệt.
  const editableFields = EDITABLE_PROFILE_FIELDS.filter(
    (c) =>
      (role === 'admin' || c !== 'ghi_chu') &&
      (!hidePrivateFields || (c !== 'so_dien_thoai' && c !== 'dia_chi')),
  );

  // Compute field-level delta in real-time
  const computedChanges = useMemo(() => {
    if (!activeMember) return {};
    const changes: Record<string, FieldDelta> = {};

    if (mode === 'add_child' || mode === 'add_spouse') {
      changes._action = { old: '', new: 'CREATE_MEMBER' };
      for (const col of CSV_COLUMNS) {
        if (col === 'chua_xac_minh' || col === 'id_me') continue;
        if (isContactField(col) && !showsContactInfo(draft as { trang_thai?: string })) continue;
        const val = draft[col];
        if (val !== undefined && String(val).trim() !== '') {
          changes[col] = {
            old: '',
            new:
              col === 'doi' || col === 'thu_tu'
                ? Number(val) || 1
                : col === 'ho_ten'
                  ? normalizeHoTen(val)
                  : String(val).trim(),
          };
        }
      }
      return changes;
    }

    for (const col of editableFields) {
      // Lệnh 025: ô đã ẩn với người đã mất thì không gửi thay đổi, dữ liệu cũ giữ nguyên.
      if (isContactField(col) && !showsContactInfo(draft as { trang_thai?: string })) continue;
      const oldVal =
        col === 'ho_ten'
          ? normalizeHoTen(activeMember[col])
          : col === 'hien_thi_in'
            ? activeMember.hien_thi_in === false ? '0' : '1'
            : String(activeMember[col] ?? '').trim();
      const newVal =
        col === 'ho_ten' ? normalizeHoTen(draft[col]) : String(draft[col] ?? '').trim();
      if (oldVal !== newVal) {
        changes[col] = { old: oldVal, new: newVal };
      }
    }
    return changes;
  }, [draft, editableFields, mode, activeMember]);

  const memberById = useMemo(
    () => new Map(allMembers.map((m) => [m.id, m])),
    [allMembers]
  );
  // Lệnh 013: dòng dõi "con ông X, cháu ông Y — chi" cho danh sách chọn người.
  const personIndex = useMemo(() => buildPersonIndex(allMembers), [allMembers]);
  // Lệnh 013: cảnh báo trùng tên cùng đời khi thêm người.
  const sameName = useMemo(
    () => sameNameInDoi(allMembers, String(draft.ho_ten ?? ''), Number(draft.doi) || 0, String(draft.id ?? '')),
    [allMembers, draft.ho_ten, draft.doi, draft.id],
  );

  // Tìm kiếm bước chọn người: không dấu, khớp tên/biệt danh.
  const pickResults = useMemo(() => {
    const pool = allMembers.filter((m) => {
      if (pickIntent === 'add_child') return m.vai_tro !== 'vo_dau';
      if (pickIntent === 'add_spouse') return m.vai_tro === 'xuat_dinh';
      return true;
    });
    // Cùng xếp hạng với tìm kiếm chính: nguyên cụm/đúng dấu trước.
    return rankMemberSearch(pool, searchQuery, 50);
  }, [allMembers, pickIntent, searchQuery]);

  if (!open) return null;

  const handleUnlockMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onLoginPassword(passwordInput);
    if (!res) {
      setAuthError('Mật khẩu chưa đúng. Vui lòng nhập mật khẩu Thành viên (hoặc Admin).');
    } else {
      setAuthError('');
      setPasswordInput('');
    }
  };

  const switchMode = (nextMode: ProposalMode) => {
    if (!activeMember) return;
    setMode(nextMode);
    setErrorMsg('');
    setReqType(nextMode === 'edit' ? 'CAP_NHAT_MOI' : 'THEM_NGUOI');
    setDraft(buildDraft(activeMember, nextMode));
  };

  /** Chọn một người ở bước tìm kiếm -> vào form theo ý định đã chọn. */
  const pickMember = (member: Member) => {
    setPickedMember(member);
    setMode(pickIntent);
    setReqType(pickIntent === 'edit' ? 'CAP_NHAT_MOI' : 'THEM_NGUOI');
    setDraft(buildDraft(member, pickIntent, presetChildRole));
    setErrorMsg('');
    setStep('form');
  };

  const backToPick = () => {
    setStep('pick');
    setPickedMember(null);
    setPickIntent('edit');
    setPresetChildRole(null);
    setSearchQuery('');
    setErrorMsg('');
    setAddChooser(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!activeMember) {
      setErrorMsg('Vui lòng chọn người cần đề xuất trước.');
      return;
    }

    if (!senderName.trim()) {
      setErrorMsg('Vui lòng nhập Họ tên người gửi đề xuất.');
      return;
    }
    if (!note.trim()) {
      setErrorMsg('Vui lòng nhập Ghi chú (Note) mô tả nội dung/nguồn thông tin.');
      return;
    }
    if ((mode === 'add_child' || mode === 'add_spouse') && !String(draft.ho_ten ?? '').trim()) {
      setErrorMsg('Vui lòng nhập Họ và tên thành viên mới.');
      return;
    }
    if (Object.keys(computedChanges).length === 0) {
      setErrorMsg('Bạn chưa thay đổi trường thông tin nào so với hồ sơ hiện tại.');
      return;
    }
    // Lệnh 028: ô Năm sinh / Năm mất chỉ nhận năm khi nhập mới hoặc sửa.
    // Dữ liệu cũ có ngày đủ mà không sửa ô đó thì vẫn gửi được.
    for (const col of ['nam_sinh', 'ngay_mat'] as const) {
      if (!(col in computedChanges)) continue;
      const loi = kiemNam(FIELD_LABELS[col], draft[col]);
      if (loi) {
        setErrorMsg(loi);
        return;
      }
    }
    if (identityWarnings.length > 0 && !identityConfirmed) {
      setErrorMsg(
        'Đây là thay đổi danh tính (tên + năm sinh/giỗ). Hãy tick xác nhận đúng người ở hộp cảnh báo vàng trước khi gửi.',
      );
      return;
    }

    setSubmitting(true);
    try {
      try {
        localStorage.setItem('gia_pha_sender_name', senderName.trim());
      } catch {
        // ignore
      }

      const finalTargetId =
        mode === 'add_child' || mode === 'add_spouse'
          ? String(draft.id)
          : activeMember.id;

      await onSubmitProposal({
        targetId: finalTargetId,
        baseVersion: mode === 'edit' ? activeMember.version : 0,
        type: requestTypeOverride ?? reqType,
        note: note.trim(),
        by: senderName.trim(),
        changes: computedChanges,
      });
      onClose();
      onSubmitted?.(activeMember);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể gửi đề xuất.');
    } finally {
      setSubmitting(false);
    }
  };

  const deltaFieldCount = Object.keys(computedChanges).filter((k) => k !== '_action').length;
  // Chốt chống nhầm danh tính: sửa hồ sơ mà đổi tên kèm năm sinh/giỗ.
  const identityWarnings =
    mode === 'edit' && activeMember ? identityChangeWarnings(activeMember, draft) : [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-2xl max-h-[92vh] rounded-2xl shadow-2xl border border-amber-900/20 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-red-900 to-red-800 text-white flex items-center justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-bold">
              Gửi Đề Xuất Cập Nhật Thông Tin Gia Phả
            </h2>
            <p className="text-xs text-red-100/90">
              {step === 'form' && activeMember ? (
                <>
                  Đối tượng gốc: <strong>{activeMember.ho_ten}</strong> (Đời {activeMember.doi})
                </>
              ) : (
                addChooser && pickIntent === 'edit'
                  ? 'Thêm người mới vào gia phả'
                  : 'Bước 1: Chọn người cần đề xuất, hoặc thêm mới người'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* If currently Guest -> Prompt for Member Password */}
        {role === 'guest' ? (
          <form onSubmit={handleUnlockMember} className="p-6 space-y-4">
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-sm flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Yêu cầu xác thực Thành viên dòng họ</div>
                <p className="text-xs mt-1 text-amber-900/90">
                  Để tránh người lạ gửi dữ liệu rác, vui lòng nhập mật khẩu <strong>Thành viên</strong>{' '}
                  (hoặc mật khẩu Admin) trước khi gửi đề xuất vào hàng chờ phê duyệt.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">
                Mật khẩu Thành viên
              </label>
              <PasswordInput
                value={passwordInput}
                onChange={setPasswordInput}
                placeholder="Nhập mật khẩu thành viên..."
                autoFocus
                className="py-2"
              />
              {authError && <p className="text-xs text-red-700 font-semibold mt-1.5">{authError}</p>}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-stone-300 text-xs font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 text-white text-xs font-bold cursor-pointer"
              >
                Xác nhận mật khẩu
              </button>
            </div>
          </form>
        ) : step === 'pick' || !activeMember ? (
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            <UpdateGuide />
            {addChooser && pickIntent === 'edit' ? (
              <>
                {/* Nút "Thêm người" trên màn chính: vào thẳng các cách thêm người mới. */}
              <div className="space-y-2.5">
                <div className="font-bold text-red-900 text-base flex items-center gap-2">
                  <UserPlus className="w-5 h-5" /> Thêm mới người
                </div>
                <p className="text-sm text-stone-600">
                  Người chưa có trong gia phả thì chọn một trong ba cách dưới đây. Đề xuất gửi
                  Admin duyệt rồi mới lên cây.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setPickIntent('add_child');
                    setPresetChildRole(null);
                    setSearchQuery('');
                  }}
                  className="w-full min-h-[52px] text-left px-4 py-3 rounded-xl bg-red-800 hover:bg-red-900 text-white cursor-pointer touch-manipulation"
                >
                  <span className="block text-base font-bold">
                    Thêm con mới (con trai / con gái)
                  </span>
                  <span className="block text-sm text-red-100">
                    Chọn bố/mẹ đời trước trước, rồi điền tên con
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickIntent('add_spouse');
                    setPresetChildRole(null);
                    setSearchQuery('');
                  }}
                  className="w-full min-h-[52px] text-left px-4 py-3 rounded-xl border-2 border-red-800 bg-white hover:bg-red-50 cursor-pointer touch-manipulation"
                >
                  <span className="block text-base font-bold text-red-900">
                    Thêm vợ
                  </span>
                  <span className="block text-sm text-stone-600">
                    Chọn chồng trước, rồi điền tên vợ
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickIntent('add_child');
                    setPresetChildRole('vo_dau');
                    setSearchQuery('');
                  }}
                  className="w-full min-h-[52px] text-left px-4 py-3 rounded-xl border border-stone-400 bg-stone-100 hover:bg-stone-200 cursor-pointer touch-manipulation"
                >
                  <span className="block text-base font-bold text-stone-900">
                    Thêm con dâu chưa rõ chồng
                  </span>
                  <span className="block text-sm text-stone-600">
                    Ô đỏ “- CHƯA RÕ CHỒNG”, con dâu chữ đen, xếp cuối; chọn
                    bố/mẹ đời trước trước
                  </span>
                </button>
              </div>
                <button
                  type="button"
                  onClick={() => setAddChooser(false)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-sm font-bold text-stone-700 hover:bg-stone-100 cursor-pointer"
                >
                  <Search className="w-4 h-4" /> Hoặc tìm người đã có để sửa thông tin
                </button>
              </>
            ) : (
              <>
            <div>
              <div className="font-bold text-red-900 text-base">
                {pickIntent === 'edit' &&
                  'Tìm người cần sửa / bổ sung thông tin'}
                {pickIntent === 'add_child' &&
                  presetChildRole !== 'vo_dau' &&
                  'Thêm con mới — chọn bố/mẹ đời trước'}
                {pickIntent === 'add_child' &&
                  presetChildRole === 'vo_dau' &&
                  'Thêm con dâu chưa rõ chồng — chọn bố/mẹ đời trước'}
                {pickIntent === 'add_spouse' &&
                  'Thêm vợ — chọn chồng'}
              </div>
              <p className="text-sm text-stone-600 mt-1">
                {pickIntent === 'edit'
                  ? 'Gõ tên (không cần dấu) hoặc biệt danh, rồi bấm chọn đúng người — xem dòng "con ông…, cháu ông…" để khỏi nhầm người trùng tên. Sau đó mới điền nội dung đề xuất.'
                  : 'Gõ tên (không cần dấu) của người đời trước, rồi bấm chọn đúng người theo dòng "con ông…, cháu ông…". Sau đó điền thông tin người mới.'}
              </p>
            </div>

            {pickIntent !== 'edit' && (
              <button
                type="button"
                onClick={() => {
                  setPickIntent('edit');
                  setPresetChildRole(null);
                  setSearchQuery('');
                }}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-sm font-bold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> {addChooser ? 'Quay lại chọn cách thêm' : 'Quay lại tìm người cần sửa'}
              </button>
            )}

            <div className="relative">
              <Search className="w-5 h-5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  pickIntent === 'add_spouse'
                    ? 'Tìm chồng: gõ tên, vd: van binh'
                    : pickIntent === 'add_child'
                      ? 'Tìm bố/mẹ: gõ tên, vd: van thu'
                      : 'Tìm họ tên hoặc biệt danh, vd: van an'
                }
                className="w-full min-h-[52px] pl-10 pr-3 py-3 border-2 border-amber-300 rounded-xl bg-white text-base focus:outline-none focus:border-red-800"
              />
            </div>

            {searchQuery.trim() ? (
              pickResults.length === 0 ? (
                <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-sm text-amber-950">
                  Không tìm thấy người khớp với “{searchQuery.trim()}”. Kiểm tra lại
                  tên, hoặc dùng nút <strong>Thêm mới người</strong> bên dưới
                  nếu người này chưa có trong gia phả.
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-stone-500">
                    {pickResults.length} kết quả — bấm để chọn
                  </div>
                  {pickResults.map((m) => {
                    const info = personIndex.infos.get(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => pickMember(m)}
                        className="w-full min-h-[56px] text-left px-4 py-3 rounded-xl border border-stone-300 bg-white hover:border-red-800 hover:bg-red-50 active:bg-red-100 cursor-pointer touch-manipulation"
                      >
                        {info ? (
                          <PersonRow info={info} />
                        ) : (
                          <span className="block text-base font-bold text-stone-900">{m.ho_ten}</span>
                        )}
                        <span className="block text-[13px] text-stone-500 mt-0.5">
                          {VAI_TRO_LABELS[m.vai_tro]}
                          {m.ngay_gio_am ? ` • Giỗ ${m.ngay_gio_am}` : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )
            ) : (
              <p className="text-sm text-stone-500">
                Chưa chọn người nào. Gõ ít nhất vài chữ trong tên để hiện danh sách.
              </p>
            )}

            {pickIntent === 'edit' && !editOnly && (
              <div className="pt-2 border-t border-stone-200 space-y-2.5">
                <div className="font-bold text-red-900 text-base flex items-center gap-2">
                  <UserPlus className="w-5 h-5" /> Thêm mới người
                </div>
                <p className="text-sm text-stone-600">
                  Người chưa có trong gia phả thì chọn một trong ba cách dưới đây. Đề xuất gửi
                  Admin duyệt rồi mới lên cây.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setPickIntent('add_child');
                    setPresetChildRole(null);
                    setSearchQuery('');
                  }}
                  className="w-full min-h-[52px] text-left px-4 py-3 rounded-xl bg-red-800 hover:bg-red-900 text-white cursor-pointer touch-manipulation"
                >
                  <span className="block text-base font-bold">
                    Thêm con mới (con trai / con gái)
                  </span>
                  <span className="block text-sm text-red-100">
                    Chọn bố/mẹ đời trước trước, rồi điền tên con
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickIntent('add_spouse');
                    setPresetChildRole(null);
                    setSearchQuery('');
                  }}
                  className="w-full min-h-[52px] text-left px-4 py-3 rounded-xl border-2 border-red-800 bg-white hover:bg-red-50 cursor-pointer touch-manipulation"
                >
                  <span className="block text-base font-bold text-red-900">
                    Thêm vợ
                  </span>
                  <span className="block text-sm text-stone-600">
                    Chọn chồng trước, rồi điền tên vợ
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPickIntent('add_child');
                    setPresetChildRole('vo_dau');
                    setSearchQuery('');
                  }}
                  className="w-full min-h-[52px] text-left px-4 py-3 rounded-xl border border-stone-400 bg-stone-100 hover:bg-stone-200 cursor-pointer touch-manipulation"
                >
                  <span className="block text-base font-bold text-stone-900">
                    Thêm con dâu chưa rõ chồng
                  </span>
                  <span className="block text-sm text-stone-600">
                    Ô đỏ “- CHƯA RÕ CHỒNG”, con dâu chữ đen, xếp cuối; chọn
                    bố/mẹ đời trước trước
                  </span>
                </button>
              </div>
            )}
              </>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
            {!editOnly && (
              <button
                type="button"
                onClick={backToPick}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-300 bg-white text-sm font-bold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" /> Chọn người khác / Thêm mới người
              </button>
            )}
            {/* Banner đối tượng: chống nhầm chồng/vợ trong cùng ô gia đình */}
            <div className="p-3.5 rounded-xl bg-red-900 text-white">
              <div className="text-[11px] font-bold uppercase tracking-wider text-red-200">
                {mode === 'edit'
                  ? 'Đang sửa hồ sơ của'
                  : mode === 'add_child'
                    ? 'Thêm con cho'
                    : 'Thêm vợ cho'}
              </div>
              <div className="text-lg font-extrabold leading-tight">{activeMember.ho_ten}</div>
              <div className="text-xs text-red-100">
                Đời {activeMember.doi} • {VAI_TRO_LABELS[activeMember.vai_tro]}
                {activeMember.nam_sinh ? ` • Sinh ${activeMember.nam_sinh}` : ''}
                {activeMember.ngay_gio_am ? ` • Giỗ ${activeMember.ngay_gio_am}` : ''}
              </div>
              <div className="text-[11px] text-red-200 mt-1">
                Kiểm tra đúng người này trước khi điền — chồng và vợ nằm chung một ô trên cây.
              </div>
            </div>
            {/* Notice if target already has pending requests in FIFO queue */}
            {mode === 'edit' && existingPendingForTarget.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-100 border border-amber-400 text-amber-950 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <strong>Lưu ý:</strong> Thành viên <strong>{activeMember.ho_ten}</strong> hiện đang
                  có <strong>{existingPendingForTarget.length} đề xuất chờ Admin duyệt</strong> (gửi
                  bởi: {existingPendingForTarget.map((r) => r.by).join(', ')}). Đề xuất mới của bạn
                  vẫn sẽ được xếp hàng FIFO và gộp trường (Delta Merge) an toàn không mất dữ liệu!
                </div>
              </div>
            )}

            {/* Mode Tabs (Edit current vs Add child vs Add spouse) */}
            {!editOnly && activeMember.vai_tro !== 'vo_dau' && (
              <div className="flex flex-wrap gap-1.5 p-1 bg-stone-200/70 rounded-xl">
                <button
                  type="button"
                  onClick={() => switchMode('edit')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    mode === 'edit'
                      ? 'bg-white text-red-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  ✏️ Sửa hồ sơ {activeMember.ho_ten}
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('add_child')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    mode === 'add_child'
                      ? 'bg-white text-red-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  👶 Thêm Con mới (Đời {activeMember.doi + 1})
                </button>
                {activeMember.vai_tro === 'xuat_dinh' && (
                <button
                  type="button"
                  onClick={() => switchMode('add_spouse')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    mode === 'add_spouse'
                      ? 'bg-white text-red-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  💍 Thêm vợ
                </button>
                )}
              </div>
            )}

            {/* Required Sender Metadata: Sender Name + Update Type + Mandatory Note */}
            <div className="bg-white rounded-xl border border-amber-300 p-3.5 space-y-3 shadow-2xs">
              <div className="font-bold text-red-900 uppercase tracking-wider text-[11px]">
                1. Thông tin người gửi đề xuất (Bắt buộc)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">
                    Họ tên người gửi <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="VD: Mẫu Văn An (chi 2, Đời 7)"
                    className="w-full px-3 py-1.5 border border-stone-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">
                    Loại cập nhật <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={requestTypeOverride ?? reqType}
                    onChange={(e) => setReqType(e.target.value as RequestType)}
                    disabled={mode !== 'edit' || Boolean(requestTypeOverride)}
                    className="w-full px-3 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                  >
                    {Object.entries(REQUEST_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Ghi chú / Lý do cập nhật (Note bắt buộc) <span className="text-red-600">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="VD: Bổ sung ngày giỗ âm lịch theo bia mộ tại nghĩa trang dòng họ / Thêm cháu mới sinh năm 2026..."
                  className="w-full px-3 py-1.5 border border-stone-300 rounded-lg bg-white"
                />
              </div>
            </div>

            {/* Profile Fields */}
            <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-red-900 uppercase tracking-wider text-[11px]">
                  2. Nội dung thông tin {mode === 'edit' ? 'chỉnh sửa' : 'thành viên mới'}
                </span>
                {mode === 'edit' && (
                  <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    Đã sửa {deltaFieldCount} trường
                  </span>
                )}
              </div>

              {mode === 'add_child' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-red-50/50 p-2.5 rounded-lg border border-red-200">
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Vai trò con</label>
                    <select
                      value={String(draft.vai_tro)}
                      onChange={(e) => {
                        const vt = e.target.value as Member['vai_tro'];
                        setDraft((prev) => ({
                          ...prev,
                          vai_tro: vt,
                          gioi_tinh: vt === 'xuat_dinh' ? 'Nam' : 'Nu',
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="xuat_dinh">Con trai (Suất đinh - Đỏ)</option>
                      <option value="con_gai">Con gái (Xanh)</option>
                      <option value="vo_dau">Con dâu chưa rõ chồng (Đen)</option>
                    </select>
                  </div>
                  {draft.vai_tro === 'vo_dau' && (
                    <p className="sm:col-span-3 text-[11px] text-stone-600">
                      Con dâu chưa rõ danh tính chồng: hiển thị ô riêng mực đen nối từ đời
                      trước, xếp cuối trong anh chị em. Khi rõ chồng, Admin chọn chồng để
                      chuyển vào ô của chồng.
                    </p>
                  )}
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">
                      Thứ tự con (trái → phải)
                    </label>
                    <OrderNumberInput
                      value={Number(draft.thu_tu) || 1}
                      ariaLabel="Thứ tự"
                      onCommit={(next) => setDraft((prev) => ({ ...prev, thu_tu: next }))}
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              {mode === 'add_spouse' && (
                <div className="grid grid-cols-2 gap-2.5 bg-stone-100 p-2.5 rounded-lg border border-stone-300">
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">
                      Thứ tự Vợ (1, 2, 3...)
                    </label>
                    <OrderNumberInput
                      value={Number(draft.thu_tu) || 1}
                      ariaLabel="Thứ tự"
                      onCommit={(next) => setDraft((prev) => ({ ...prev, thu_tu: next }))}
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Lệnh 029 (anh 15/12 "đổi 2 vị trí điền này cho nhau"): màn rộng 2 cột thì
                  Ngày giỗ ở cột trái, Năm mất cột phải thẳng dưới Năm sinh. Điện thoại 1 cột
                  giữ thứ tự Năm sinh, Năm mất, Ngày giỗ. Chỉ đổi chỗ hiện, không đổi dữ liệu. */}
              <div className="grid grid-cols-1 sm:grid-cols-2 sm:grid-flow-row-dense gap-3">
                {editableFields.map((col) => {
                  if (col === 'thong_tin_chong' && draft.vai_tro !== 'con_gai') return null;
                  // Lệnh 025: người đã mất không nhập SĐT, địa chỉ cư trú.
                  if (isContactField(col) && !showsContactInfo(draft as { trang_thai?: string })) return null;

                  const isChanged =
                    mode === 'edit' &&
                    String(activeMember[col] ?? '').trim() !== String(draft[col] ?? '').trim();

                  return (
                    <div
                      key={col}
                      className={
                        col === 'ghi_chu' || col === 'dia_chi' || col === 'noi_an_tang' || col === 'link_ban_do'
                          ? 'sm:col-span-2'
                          : col === 'ngay_mat' ? 'sm:col-start-2' : col === 'ngay_gio_am' ? 'sm:col-start-1' : ''
                      }
                    >
                      <label className="block font-semibold text-stone-700 mb-1">
                        {col === 'thu_tu' && draft.vai_tro === 'vo_dau' && draft.id_chong ? 'Thứ tự vợ' : FIELD_LABELS[col]}
                        {TRO_GIUP_THEO_O[col] ? <HelpButton topic={TRO_GIUP_THEO_O[col]!} className="ml-1" /> : null}
                        {isChanged && (
                          <span className="ml-1.5 text-[10px] text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded font-bold">
                            Đã thay đổi
                          </span>
                        )}
                      </label>
                      {col === 'hien_thi_in' ? (
                        <label className="flex items-center gap-3 min-h-[44px] cursor-pointer font-semibold text-stone-800">
                          <input type="checkbox" checked={String(draft.hien_thi_in ?? '1') !== '0'} onChange={(e) => setDraft((prev) => ({ ...prev, hien_thi_in: e.target.checked ? '1' : '0' }))} className="w-6 h-6 accent-red-800 cursor-pointer" />
                          <span>Hiển thị trên phả đồ và file in <span className="block text-xs font-normal text-stone-500">Bỏ tích: không hiện trên phả đồ online và file in, chỉ còn trong chi tiết quan hệ.</span></span>
                        </label>
                      ) : col === 'thu_tu' ? (
                        <OrderNumberInput value={Number(draft.thu_tu) || 1} ariaLabel={draft.vai_tro === 'vo_dau' ? 'Thứ tự vợ' : 'Thứ tự'} onCommit={(next) => setDraft((prev) => ({ ...prev, thu_tu: next }))} className="w-full px-3 py-2 border border-stone-300 rounded-lg bg-white" />
                      ) : col === 'trang_thai' ? (
                        <select
                          value={String(draft.trang_thai ?? 'con_song')}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              // Có ngày giỗ thì khóa Đã mất.
                              trang_thai: String(prev.ngay_gio_am ?? '').trim()
                                ? 'da_mat'
                                : e.target.value,
                            }))
                          }
                          className={`w-full px-3 py-1.5 border rounded-lg bg-white font-semibold ${
                            isChanged ? 'border-amber-500 bg-amber-50/40' : 'border-stone-300'
                          }`}
                        >
                          <option value="con_song">Còn sống</option>
                          <option value="da_mat">Đã mất</option>
                        </select>
                      ) : col === 'ghi_chu' ? (
                        <textarea
                          rows={2}
                          value={String(draft[col] ?? '')}
                          onChange={(e) => setDraft((prev) => ({ ...prev, [col]: e.target.value }))}
                          className={`w-full px-3 py-1.5 border rounded-lg bg-white ${
                            isChanged ? 'border-amber-500 bg-amber-50/40' : 'border-stone-300'
                          }`}
                        />
                      ) : (
                        <input
                          type="text"
                          value={String(draft[col] ?? '')}
                          onChange={(e) =>
                            setDraft((prev) => ({
                              ...prev,
                              [col]: e.target.value,
                              // Điền ngày giỗ → trạng thái tự chuyển Đã mất.
                              ...(col === 'ngay_gio_am' && e.target.value.trim()
                                ? { trang_thai: 'da_mat' }
                                : {}),
                            }))
                          }
                          placeholder={
                            col === 'ngay_gio_am'
                              ? 'VD: 24/01'
                              : col === 'nam_sinh'
                              ? 'VD: 1937'
                              : col === 'ngay_mat'
                              ? 'VD: 1903'
                              : col === 'ho_ten'
                              ? 'VD: MẪU VĂN AN'
                              : col === 'biet_danh'
                              ? 'VD: Cụ Cả, ông Tư, tên ở nhà'
                              : col === 'noi_an_tang'
                              ? 'VD: Nghĩa trang thôn, khu B, hàng 3'
                              : col === 'link_ban_do'
                              ? 'https://maps.app.goo.gl/... (link vị trí mộ)'
                              : ''
                          }
                          className={`w-full px-3 py-1.5 border rounded-lg bg-white ${
                            isChanged ? 'border-amber-500 bg-amber-50/40' : 'border-stone-300'
                          }`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {mode !== 'edit' && sameName.length > 0 ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-[13px]">
                <b>Đời {Number(draft.doi)} đã có người tên này.</b> Có phải người này đã có trong gia phả rồi không?
                <ul className="list-disc ml-5 mt-1">
                  {sameName.map((m) => (
                    <li key={m.id}>
                      {lineageText(m, memberById)}
                      {m.nam_sinh ? ` · s. ${m.nam_sinh}` : ''}
                    </li>
                  ))}
                </ul>
                Nếu đúng là người khác, điền thêm biệt danh hoặc năm sinh để dễ phân biệt.
              </div>
            ) : null}

            {identityWarnings.length > 0 && (
              <div className="p-3.5 rounded-xl bg-amber-50 border-2 border-amber-500 text-amber-950 space-y-2">
                <div className="font-extrabold text-sm">
                  ⚠️ Cảnh báo đổi danh tính — có chắc đang sửa đúng người?
                </div>
                <ul className="list-disc pl-5 text-sm font-semibold">
                  {identityWarnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
                <p className="text-xs">
                  Đổi tên kèm năm sinh/giỗ thường là dấu hiệu ghi thông tin của vợ/chồng vào
                  nhầm ô của người kia. Nếu đúng là sửa cho {activeMember.ho_ten} (Đời{' '}
                  {activeMember.doi}) thì tick xác nhận bên dưới.
                </p>
                <label className="flex items-start gap-2.5 min-h-[44px] cursor-pointer font-bold text-sm">
                  <input
                    type="checkbox"
                    checked={identityConfirmed}
                    onChange={(e) => setIdentityConfirmed(e.target.checked)}
                    className="w-6 h-6 mt-0.5 accent-red-800 cursor-pointer shrink-0"
                  />
                  Tôi xác nhận đây là thay đổi đúng cho {activeMember.ho_ten} (Đời {activeMember.doi})
                </label>
              </div>
            )}

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-red-800 font-semibold">
                ❌ {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-stone-200">
              <span className="text-[11px] text-stone-500 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Đề xuất sẽ vào hàng chờ FIFO để Admin xét duyệt, không ghi đè trực tiếp.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-stone-300 font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submitting ? 'Đang gửi...' : 'Gửi vào hàng chờ'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
