// Lệnh 025: ẩn 5 mục nghề nghiệp/học vị trên mọi màn, nhà chồng chỉ với con gái,
// SĐT, địa chỉ chỉ cho người còn sống, banner rồng + cuốn thư hiện cả trên máy tính, tiêu đề theo Tên họ.
import { readFileSync } from 'node:fs';
import { HIDDEN_PROFILE_FIELDS, isHiddenProfileField, showsHusbandInfo, isContactField, showsContactInfo } from '../src/types/genealogy';

let failed = 0;
let passed = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) passed += 1;
  else {
    failed += 1;
    console.error(`KHÔNG ĐẠT: ${name} ${extra}`);
  }
}
const doc = (p: string) => readFileSync(p, 'utf8');

check('5 trường bị ẩn', HIDDEN_PROFILE_FIELDS.length === 5);
for (const f of ['nghe_nghiep', 'noi_cong_tac', 'hoc_vi', 'hoc_ham', 'giai_thuong']) check(`ẩn ${f}`, isHiddenProfileField(f));
check('không ẩn SĐT', !isHiddenProfileField('so_dien_thoai'));
check('nhà chồng: con gái có', showsHusbandInfo({ vai_tro: 'con_gai' }));
check('nhà chồng: con trai không', !showsHusbandInfo({ vai_tro: 'con_trai' }));
check('nhà chồng: suất đinh không', !showsHusbandInfo({ vai_tro: 'xuat_dinh' }));
check('nhà chồng: con dâu không', !showsHusbandInfo({ vai_tro: 'vo_dau' }));

const hien = [
  'src/components/common/MemberDetailDrawer.tsx',
  'src/components/common/ConfirmationPage.tsx',
  'src/components/tree/OrgChartCanvas.tsx',
  'src/components/modals/ProposalModal.tsx',
];
for (const f of hien) {
  const s = doc(f);
  for (const t of ['"Nghề nghiệp"', '"Nơi công tác"', '"Học vị"', '"Học hàm"', '"Giải thưởng"', 'Học vị/hàm', 'member.hoc_ham']) {
    check(`${f} không hiện ${t}`, !s.includes(t));
  }
}
const drawer = doc('src/components/common/MemberDetailDrawer.tsx');
check('chi tiết: nhà chồng có điều kiện con gái', /showsHusbandInfo\(member\) && \(\s*<InfoItem label="Thông tin nhà chồng"/.test(drawer));
const admin = doc('src/components/admin/AdminDirectEditModal.tsx');
check('Admin sửa: bỏ 5 ô', /!isHiddenProfileField\(c\)/.test(admin));
check('Admin sửa: nhà chồng chỉ con gái', /col === 'thong_tin_chong' && !showsHusbandInfo\(draft\)/.test(admin));
const excel = doc('src/components/admin/AdminBranchEditorTab.tsx');
const cot = excel.slice(excel.indexOf('const EXCEL_EDIT_COLUMNS'), excel.indexOf('];', excel.indexOf('const EXCEL_EDIT_COLUMNS')));
check('bảng Excel: bỏ 5 cột', !/'nghe_nghiep'|'noi_cong_tac'|'hoc_vi'|'hoc_ham'|'giai_thuong'/.test(cot));
check('bảng Excel: ô nhà chồng chỉ con gái', /col === 'thong_tin_chong' && !showsHusbandInfo\(row\)/.test(excel));
const app = doc('src/App.tsx');
check('bỏ lọc Học vị', !app.includes('value="hoc_vi"'));
check('tiêu đề theo Tên họ', /GIA PHẢ HỌ \$\{store\.settings\.ten_ho/.test(app));
const canvas = doc('src/components/tree/OrgChartCanvas.tsx');
const dau = canvas.slice(canvas.indexOf('Heritage header strip'), canvas.indexOf('Heritage header strip') + 700);
check('banner rồng hiện cả máy tính', dau.includes('ui-title-banner.png') && !dau.includes('sm:hidden'));
check('banner vẫn dưới lớp cây (z-[5])', dau.includes('z-[5]'));
// Dữ liệu cũ giữ: CSV vẫn có đủ 5 cột.
const types = doc('src/types/genealogy.ts');
const csv = types.slice(0, types.indexOf('] as const'));
check('CSV giữ 5 cột dữ liệu', ['nghe_nghiep', 'noi_cong_tac', 'hoc_vi', 'hoc_ham', 'giai_thuong'].every((f) => csv.includes(`'${f}'`)));


// SĐT, địa chỉ cư trú chỉ cho người còn sống.
check('SĐT là ô liên hệ', isContactField('so_dien_thoai'));
check('địa chỉ là ô liên hệ', isContactField('dia_chi'));
check('nơi an táng không phải ô liên hệ', !isContactField('noi_an_tang'));
check('người sống: hiện liên hệ', showsContactInfo({ trang_thai: 'con_song' }));
check('người đã mất: ẩn liên hệ', !showsContactInfo({ trang_thai: 'da_mat' }));
check('thiếu trạng thái: vẫn hiện', showsContactInfo({}));
check('chi tiết: SĐT/địa chỉ có điều kiện còn sống', /showsContactInfo\(member\) && \(\s*<>\s*<InfoItem label="Địa chỉ"[\s\S]*?label="Số điện thoại"/.test(drawer));
const de = doc('src/components/modals/ProposalModal.tsx');
check('đề xuất: ẩn ô liên hệ người đã mất', /if \(isContactField\(col\) && !showsContactInfo\(draft[^)]*\)\) return null;/.test(de));
check('đề xuất: không gửi thay đổi liên hệ người đã mất', (de.match(/isContactField\(col\) && !showsContactInfo\(draft[^)]*\)\) continue;/g) || []).length === 2);
check('Admin sửa: liên hệ chỉ người sống', /isContactField\(col\) && !showsContactInfo\(draft\)\) return null/.test(admin));
check('bảng Excel: liên hệ người đã mất là —', /isContactField\(col\) && !showsContactInfo\(row\)/.test(excel));
check('CSV giữ SĐT, địa chỉ', csv.includes("'so_dien_thoai'") && csv.includes("'dia_chi'"));

console.log(`test-an-truong-025: ${passed} đạt, ${failed} không đạt`);
if (failed) process.exit(1);
