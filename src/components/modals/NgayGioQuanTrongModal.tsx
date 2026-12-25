import React from 'react';
import { CalendarDays, Flame, X } from 'lucide-react';

/**
 * 25/12/2026 anh Hùng: tab Ngày giỗ quan trọng, nội dung chép từ bảng
 * "Quy định việc cúng, lễ nhà thờ" + "Lịch ngày giỗ" treo tại nhà thờ họ
 * (Nhâm Ngọ 13/3 âm 2002, Trưởng tộc Nguyễn Xuân Chản).
 */
const LICH_GIO: { ngay: string; ten: string; lon?: boolean }[] = [
  { ngay: '25/1', ten: 'Cụ Nguyễn Hữu Dong' },
  { ngay: '10/3', ten: 'Cụ Nguyễn Thị Suối (vợ cụ Nguyễn Hữu Đản)' },
  { ngay: '13/3', ten: 'Tổ Đông Tài Trí Cẩn', lon: true },
  { ngay: '25/3', ten: 'Cụ Nguyễn Thị Nếp (vợ cụ Nguyễn Xuân Bàng)' },
  { ngay: '28/3', ten: 'Bà Thặng' },
  { ngay: '4/4', ten: 'Bà Thắm, bà Tơn' },
  { ngay: '6/5', ten: 'Cụ Mai Thị Ôn (vợ cụ Nguyễn Hữu Dong)' },
  { ngay: '13/5', ten: 'Cụ Nguyễn Xuân Viêm' },
  { ngay: '15/5', ten: 'Bà Cô Tổ', lon: true },
  { ngay: '24/5', ten: 'Cụ Nguyễn Xuân Hợp' },
  { ngay: '5/6', ten: 'Bà Chản' },
  { ngay: '20/6', ten: 'Cụ Phạm Thị Tiệp (vợ cụ Nguyễn Hữu Thổ)' },
  { ngay: '22/6', ten: 'Cụ Mai Thị Quang (vợ cụ Nguyễn Xuân Khôi)' },
  { ngay: '14/7', ten: 'Cụ Nguyễn Xuân Chản' },
  { ngay: '16/7', ten: 'Cụ Nguyễn Xuân Chiếu' },
  { ngay: '27/7', ten: 'Bà Hạ' },
  { ngay: '29/7', ten: 'Bà Bàn' },
  { ngay: '20/8', ten: 'Cụ Nguyễn Xuân Khôi' },
  { ngay: '12/9', ten: 'Cụ Nguyễn Thị Thuần' },
  { ngay: '18/9', ten: 'Cụ Nguyễn Hữu Thắng (đời số 2)' },
  { ngay: '18/10', ten: 'Cụ Phạm Thị Ân (đời số 1)' },
  { ngay: '8/11', ten: 'Cụ Nguyễn Hữu Thổ', lon: true },
  { ngay: '18/11', ten: 'Cụ Nguyễn Xuân Bàn' },
  { ngay: '27/11', ten: 'Cụ Nguyễn Xuân Cải' },
  { ngay: '28/11', ten: 'Cụ Tổ Nguyễn Hữu Đắc (đời số 1)' },
  { ngay: '1/12', ten: 'Bà Phạm Thị Lương' },
  { ngay: '20/12', ten: 'Cụ Nguyễn Xuân Bàng', lon: true },
];

export const NgayGioQuanTrongModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-3 sm:p-6 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="bg-[#fdfaf3] w-full max-w-2xl max-h-[92dvh] rounded-2xl shadow-2xl border border-amber-900/20 overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-gradient-to-r from-red-900 via-red-800 to-amber-900 text-white flex items-center justify-between shrink-0">
          <h2 className="flex items-center gap-2 text-base sm:text-lg font-bold">
            <Flame className="w-5 h-5 text-amber-300" /> Ngày giỗ quan trọng
          </h2>
          <button type="button" onClick={onClose} aria-label="Đóng" className="w-10 h-10 flex items-center justify-center rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-4 space-y-4 text-stone-800">
          <section className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3">
            <h3 className="font-bold text-red-900">Ngày kỵ lớn, họ tập trung</h3>
            <p className="mt-1 text-lg font-extrabold text-stone-900">13/3 • 15/5 • 8/11 • 20/12 <span className="text-sm font-semibold text-stone-600">(âm lịch)</span></p>
            <p className="mt-1">Ngày 30 cúng tất niên, mùng 3 Tết hóa vàng.</p>
            <p>Giờ cúng tổ: <strong>10 giờ 30 đến 11 giờ 30</strong>; 11 giờ 30 đến 12 giờ hạ lễ thụ lộc.</p>
          </section>

          <section>
            <h3 className="flex items-center gap-1.5 font-bold text-red-900 mb-2">
              <CalendarDays className="w-4 h-4" /> Lịch ngày giỗ (âm lịch)
            </h3>
            <ul className="divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white overflow-hidden">
              {LICH_GIO.map((x) => (
                <li key={`${x.ngay}-${x.ten}`} className={`flex items-center gap-3 px-3 py-2 ${x.lon ? 'bg-yellow-200 font-bold' : ''}`}>
                  <span className="w-14 shrink-0 font-bold text-red-900">{x.ngay}</span>
                  <span className="min-w-0">{x.ten}</span>
                  {x.lon && <span className="ml-auto shrink-0 text-xs font-bold text-amber-800 bg-amber-200 rounded-full px-2 py-0.5">Kỵ lớn</span>}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-sm text-stone-600">Tháng 2 âm lịch không có ngày giỗ trong bảng.</p>
          </section>

          <section className="rounded-xl border border-stone-200 bg-white p-3">
            <h3 className="font-bold text-red-900">Quy định việc cúng, lễ nhà thờ</h3>
            <ul className="mt-1 list-disc pl-5 space-y-1">
              <li>Tất cả con cháu trong họ, hàng năm đóng góp đầy đủ để xây dựng từ đường; con cháu đằng ngoại tùy tâm, không bắt buộc.</li>
              <li>Những ngày kỵ giỗ, con cháu phải có mặt.</li>
              <li>Mong tất cả con cháu trong họ tộc đoàn kết thực hiện.</li>
            </ul>
            <p className="mt-2 text-sm text-stone-600">Theo bảng tại nhà thờ họ, Nhâm Ngọ 13/3 âm 2002, Trưởng tộc Nguyễn Xuân Chản.</p>
          </section>
        </div>
      </div>
    </div>
  );
};
