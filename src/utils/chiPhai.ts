import type { Member } from '../types/genealogy';

/**
 * Phân chi họ Nguyễn Hữu - Nguyễn Xuân (anh Hùng chốt 25/12/2026):
 * - Chi I: con cháu cụ Nguyễn Xuân Viêm (D6_003)
 * - Chi II: con cháu cụ Nguyễn Hữu Bút (D6_004)
 * - Chi III: con cháu cụ Nguyễn Hữu Quynh (D6_005)
 * Cành Tân Liêu (từ cụ Hữu Sự, Xuân Khôi trở xuống): Chi 1 từ cụ
 * Hữu Chí (D7_002, trưởng chi Hữu Bội), Chi 2 từ cụ Hữu Đản (D7_004).
 * Vợ theo chồng, con theo bố. Ngoài các nhánh này là "Chưa phân chi".
 */
export const CHI_GOC: Record<string, { chi: string; cu: string }> = {
  D6_003: { chi: 'Chi I', cu: 'Nguyễn Xuân Viêm' },
  D6_004: { chi: 'Chi II', cu: 'Nguyễn Hữu Bút' },
  D6_005: { chi: 'Chi III', cu: 'Nguyễn Hữu Quynh' },
  D7_002: { chi: 'Chi 1 - Tân Liêu', cu: 'Nguyễn Hữu Chí' },
  D7_004: { chi: 'Chi 2 - Tân Liêu', cu: 'Nguyễn Hữu Đản' },
};

export type ChiPhai = { chi: string; cu: string } | null;

export function chiCua(member: Member, members: Member[]): ChiPhai {
  const byId = new Map(members.map((m) => [m.id, m]));
  let cur: Member | undefined = member;
  const seen = new Set<string>();
  while (cur && !seen.has(cur.id)) {
    const goc = CHI_GOC[cur.id];
    if (goc) return goc;
    seen.add(cur.id);
    cur = byId.get(cur.id_chong || cur.id_bo || '');
  }
  return null;
}

export function nhanChi(member: Member, members: Member[]): string {
  const c = chiCua(member, members);
  return c ? `${c.chi} (con cháu cụ ${c.cu})` : 'Chưa phân chi';
}
