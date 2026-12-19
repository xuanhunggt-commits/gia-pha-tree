// Lệnh 032: các tùy chọn riêng cho bản họ Nguyễn Ô Cách khi port từ -three.
// - Khung in có sẵn chữ (VITE_KHUNG_IN_CO_SAN_CHU) thì không vẽ chữ đè.
// - Chữ huy hiệu riêng (VITE_CHU_HUY_HIEU).
// - Bảng "Tiến độ xác nhận" có nút cho Admin.
// Mặc định (không đặt biến) app chạy y như trước 032.
import { readFileSync } from 'node:fs';
import { drawPosterTitle } from '../src/utils/posterDraw';
import { genLabelCx, KHUNG_IN_CO_SAN_CHU, POSTER_KHUNG_GEMINI_CAM } from '../src/utils/posterLayout';
import type { Member } from '../src/types/genealogy';

let failed = 0;
let passed = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) passed += 1;
  else {
    failed += 1;
    console.error(`KHÔNG ĐẠT: ${name} ${extra}`);
  }
}

function fakeCtx() {
  const texts: string[] = [];
  const ctx = {
    font: '', textAlign: '', textBaseline: '', fillStyle: '',
    measureText: (t: string) => ({ width: t.length * 5 }),
    fillText: (t: string) => { texts.push(t); },
  };
  return { ctx, texts };
}
const members = [{ id: 'D1', ho_ten: 'Nguyễn Văn A', doi: 1 } as unknown as Member];

const a = fakeCtx();
drawPosterTitle(a.ctx, members, { ten_ho: 'Nguyễn' });
check('mặc định vẫn vẽ tiêu đề cuộn thư', a.texts.includes('GIA PHẢ HỌ TỘC'));
check('mặc định vẫn vẽ "NGUYỄN"', a.texts.includes('NGUYỄN'));
check('mặc định vẫn vẽ câu đối', a.texts.length > 10, `số chữ ${a.texts.length}`);

const b = fakeCtx();
drawPosterTitle(b.ctx, members, { ten_ho: 'Nguyễn', khungCoSanChu: true });
check('khung có sẵn chữ: không vẽ chữ nào đè', b.texts.length === 0, `số chữ ${b.texts.length}`);

// Khung Gemini: nhãn Đời ở tầm chữ câu đối in sẵn dời sang phải chữ (kiểm
// đầy đủ bằng VITE_KHUNG_IN_CO_SAN_CHU=1 node scripts/kiem-*.mjs).
check('biến khung có sẵn chữ đọc đúng boolean', typeof KHUNG_IN_CO_SAN_CHU === 'boolean');
check('nhãn Đời dời phải khi khung có sẵn chữ, ngoài vùng câu đối về x 120',
  KHUNG_IN_CO_SAN_CHU
    ? genLabelCx(280) === 138 && genLabelCx(900) === 120
    : genLabelCx(280) === 120 && genLabelCx(900) === 120);
check('vùng chữ in sẵn khung Gemini đủ 2 cột, đáy y 373',
  POSTER_KHUNG_GEMINI_CAM.length === 2 && POSTER_KHUNG_GEMINI_CAM.every((c) => c.y1 === 373 && c.x1 > c.x0));

const pe = readFileSync('src/utils/printExport.ts', 'utf8');
check('printExport đọc VITE_KHUNG_IN_CO_SAN_CHU', pe.includes('VITE_KHUNG_IN_CO_SAN_CHU'));
check('bản phả đồ truyền khungCoSanChu', /drawPoster\([^;]*khungCoSanChu/.test(pe));
check('bản in nhà thờ truyền khungCoSanChu', /drawRowPoster\([^;]*khungCoSanChu/.test(pe));

const app = readFileSync('src/App.tsx', 'utf8');
check('huy hiệu đọc VITE_CHU_HUY_HIEU', app.includes('VITE_CHU_HUY_HIEU'));
check('huy hiệu chữ N hoa khi trống', app.includes("'N'") && app.includes('font-serif font-extrabold'));
// Lệnh 037: nút khiên trên thanh trên cùng đã bỏ; nút Tiến độ nằm trong hộp
// Xác nhận, cho cả Admin và Thành viên (Thành viên chỉ xem; kiểm ở test 037).
check('có lối mở Tiến độ xác nhận', app.includes('setConfirmationProgressOpen(true)'));
check('có hộp ConfirmationProgressModal', app.includes('<ConfirmationProgressModal'));
check('phần duyệt trong bảng Tiến độ chỉ dành cho Admin', app.includes("isAdmin={store.role === 'admin'}"));

const env = readFileSync('.env.example', 'utf8');
check('.env.example có VITE_CHU_HUY_HIEU', env.includes('VITE_CHU_HUY_HIEU='));
check('.env.example có VITE_KHUNG_IN_CO_SAN_CHU', env.includes('VITE_KHUNG_IN_CO_SAN_CHU='));

console.log(`test-port-ocach-032: ${passed} đạt, ${failed} không đạt`);
if (failed > 0) process.exit(1);
