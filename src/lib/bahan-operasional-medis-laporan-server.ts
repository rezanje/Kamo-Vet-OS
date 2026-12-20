import { readCompleteList } from "@/lib/checked-list";
import {
  BOM_AKUN_DEFAULT, type BomBranch, type BomSetelan,
} from "@/lib/bahan-operasional-medis";
import {
  LAPORAN_BOM_PATH, bomBolehBaca, bomBolehLihatNilai, type BarisJurnalBom, type BomLapBarisSumber, type BomLapDokumen, type FilterLaporanBom,
} from "@/lib/bahan-operasional-medis-laporan";
import { loadBomContext, loadBomSetelan } from "@/lib/bahan-operasional-medis-server";
import { readReportRows } from "@/lib/hpp-reports-server";
import { periksaAksesStok } from "@/lib/stok-analisis-server";

// Murni BACA lewat klien yang sama dengan layar Bahan Operasional Medis (RLS: bahan_ops_medis_boleh_baca + user_can_access_branch). Tanpa tulis, tanpa RPC, tanpa migrasi.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export type AksesLaporanBom =
  | { ok: true; supabase: Client; role: string; lihatNilai: boolean; branches: BomBranch[]; setelan: BomSetelan | null }
  | { ok: false; alasan: "login" | "akses" | "peran" };

/**
 * Gerbang halaman dan unduhan: (1) login, (2) hak buka halaman (Akses Grup, gagal tertutup), (3) hak baca data seperti database
 * (Owner/Finance atau peran yang dicentang di Pengaturan Bahan Operasional). HPP/nilai hanya untuk peran nilai.
 */
export async function siapkanLaporanBom(): Promise<AksesLaporanBom> {
  const ctx = await loadBomContext(undefined);
  if (!ctx.user || !ctx.role) return { ok: false, alasan: "login" };
  const akses = await periksaAksesStok(ctx.supabase, LAPORAN_BOM_PATH);
  if (!akses.ok) return { ok: false, alasan: "akses" };
  let setelan: BomSetelan | null = null;
  try { setelan = await loadBomSetelan(ctx.supabase); } catch { setelan = null; }
  if (!bomBolehBaca(ctx.role, setelan)) return { ok: false, alasan: "peran" };
  return { ok: true, supabase: ctx.supabase, role: ctx.role, lihatNilai: bomBolehLihatNilai(ctx.role), branches: ctx.branches, setelan };
}

type Rel<T> = T | T[] | null;
const satu = <T,>(v: Rel<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);
type BarisDb = { item_id: string; nama: string; satuan: string; qty: number | string; qty_dasar: number | string; nilai: number | string; items: Rel<{ code: string | null; unit: string | null }> };
type DokDb = Omit<BomLapDokumen, "lines" | "total_nilai"> & { total_nilai: number | string; bahan_ops_medis_line: BarisDb[] | null };

const SELECT_DOK = "id,no_dok,branch_id,warehouse_id,tanggal,catatan,total_nilai,beban_code,dibuat_oleh,dibuat_nama,created_at,status,batal_nama,batal_at,batal_alasan,"
  + "bahan_ops_medis_line(item_id,nama,satuan,qty,qty_dasar,nilai,items(code,unit))";
const potong = <T,>(a: T[], n = 100): T[][] => { const h: T[][] = []; for (let i = 0; i < a.length; i += n) h.push(a.slice(i, i + n)); return h; };

export type HasilLaporanBom = {
  dokumen: BomLapDokumen[]; gudang: Map<string, string>;
  /** null = tidak diminta (Staf/Dokter) atau gagal dibaca (lihat galatJurnal). */
  jurnal: BarisJurnalBom[] | null; galatJurnal: string;
};

/**
 * Dokumen (aktif + batal) pada periode dan cabang, LENGKAP (hitungan pasti per halaman 500; gagal = galat, tidak pernah terpotong).
 * Filter gudang/barang/pembuat/status diterapkan di sisi aplikasi supaya cek jurnal memakai himpunan periode+cabang yang sama dengan jurnal.
 */
export async function muatLaporanBom(client: Client, f: FilterLaporanBom, cabangIds: string[], lihatNilai: boolean, bebanTambahan: string[] = []): Promise<HasilLaporanBom> {
  const cabang = f.cabang ? [f.cabang] : cabangIds;
  if (cabang.length === 0) return { dokumen: [], gudang: new Map(), jurnal: lihatNilai ? [] : null, galatJurnal: "" };
  const rows = await readCompleteList<{ id: string } & DokDb>((dari, sampai) => client.from("bahan_ops_medis_doc")
    .select(SELECT_DOK, { count: "exact" }).gte("tanggal", f.dari).lte("tanggal", f.sampai).in("branch_id", cabang).order("id").range(dari, sampai), "Dokumen Bahan Operasional Medis");
  const dokumen: BomLapDokumen[] = rows.map(({ bahan_ops_medis_line, ...r }) => ({
    ...r, total_nilai: Number(r.total_nilai),
    lines: (bahan_ops_medis_line ?? []).map((l): BomLapBarisSumber => ({
      item_id: l.item_id, nama: l.nama, satuan: l.satuan, qty: Number(l.qty), qty_dasar: Number(l.qty_dasar), nilai: Number(l.nilai),
      kode: satu(l.items)?.code ?? null, unit_dasar: satu(l.items)?.unit ?? null,
    })),
  })).sort((a, b) => a.tanggal.localeCompare(b.tanggal) || a.no_dok.localeCompare(b.no_dok));

  const gudang = new Map<string, string>();
  const gudangIds = [...new Set(dokumen.map((x) => x.warehouse_id))];
  for (const batch of potong(gudangIds)) {
    const { data, error } = await client.from("warehouses").select("id,name").in("id", batch);
    if (error) throw new Error("Nama gudang gagal dimuat");
    for (const g of (data ?? []) as { id: string; name: string }[]) gudang.set(g.id, g.name);
  }

  let jurnal: BarisJurnalBom[] | null = null; let galatJurnal = "";
  if (lihatNilai) {
    try { jurnal = await muatJurnalBeban(client, f, cabang, [...new Set([BOM_AKUN_DEFAULT, ...dokumen.map((x) => x.beban_code), ...bebanTambahan])]); }
    catch { galatJurnal = "Cek jurnal belum dapat dimuat. Angka laporan di atas tetap lengkap; muat ulang untuk mencoba lagi."; }
  }
  return { dokumen, gudang, jurnal, galatJurnal };
}

type LineDb = { id: string; debit: number | string; credit: number | string; journal_entries: Rel<{ source: string | null; source_ref: string | null }> };
/** Semua baris jurnal akun beban pada periode (+cabang), apa pun sumbernya: sumber lain dilaporkan terpisah oleh rekonJurnalBom. */
async function muatJurnalBeban(client: Client, f: FilterLaporanBom, cabang: string[], kode: string[]): Promise<BarisJurnalBom[]> {
  const baris = await readReportRows<LineDb>(async (dari, sampai) => {
    const { data, error, count } = await client.from("journal_lines")
      .select("id,debit,credit,coa_accounts!inner(code),journal_entries!inner(tanggal,branch_id,source,source_ref)", { count: "exact" })
      .in("coa_accounts.code", kode).gte("journal_entries.tanggal", f.dari).lte("journal_entries.tanggal", f.sampai).in("journal_entries.branch_id", cabang)
      .order("id").range(dari, sampai);
    return { data: data as LineDb[] | null, error, count };
  });
  return baris.map((l) => {
    const je = satu(l.journal_entries);
    return { sumber: je?.source ?? "", ref: je?.source_ref ?? "", debit: Number(l.debit), kredit: Number(l.credit) };
  });
}

export type OpsiLaporanBom = { gudang: { id: string; name: string }[]; barang: { id: string; name: string }[]; pembuat: { id: string; name: string }[] };

/** Pilihan filter kecil (gudang klinik, daftar barang BO, pembuat 500 dokumen terakhir). Gagal = pilihan kosong, bukan galat halaman. */
export async function muatOpsiLaporanBom(client: Client, cabangIds: string[]): Promise<OpsiLaporanBom> {
  const kosong: OpsiLaporanBom = { gudang: [], barang: [], pembuat: [] };
  if (cabangIds.length === 0) return kosong;
  const [g, b, p] = await Promise.all([
    client.from("warehouses").select("id,name").in("branch_id", cabangIds).eq("type", "VET").order("name").limit(500),
    client.from("bahan_ops_medis_item").select("item_id,items!inner(name)").limit(1001),
    client.from("bahan_ops_medis_doc").select("dibuat_oleh,dibuat_nama").in("branch_id", cabangIds).order("created_at", { ascending: false }).limit(500),
  ]);
  const pembuat = new Map<string, string>();
  for (const r of ((p.error ? [] : p.data) ?? []) as { dibuat_oleh: string; dibuat_nama: string }[]) if (!pembuat.has(r.dibuat_oleh)) pembuat.set(r.dibuat_oleh, r.dibuat_nama);
  return {
    gudang: ((g.error ? [] : g.data) ?? []) as { id: string; name: string }[],
    barang: (((b.error ? [] : b.data) ?? []) as { item_id: string; items: Rel<{ name: string }> }[])
      .map((r) => ({ id: r.item_id, name: satu(r.items)?.name ?? "" })).filter((r) => r.name).sort((x, y) => x.name.localeCompare(y.name, "id")),
    pembuat: [...pembuat].map(([id, name]) => ({ id, name })).sort((x, y) => x.name.localeCompare(y.name, "id")),
  };
}
