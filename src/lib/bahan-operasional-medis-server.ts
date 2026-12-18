import { allowedBranchIds, canUseBranch } from "@/lib/branch-access";
import { readCompleteList } from "@/lib/checked-list";
import { createClient, createClientLintasCabang } from "@/lib/supabase/server";
import {
  pilihCabang, statusDariBaris, type BomBarang, type BomBranch, type BomDokumen, type BomGudang, type BomItemDaftar, type BomSetelan, type BomStatus,
} from "@/lib/bahan-operasional-medis";

// Tampilan saja: akses, stok, FIFO, jurnal, dan batal ditegakkan database (RLS + fungsi bahan_ops_medis_*).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;

export async function loadBomContext(requested: string | undefined) {
  const supabase = await createClient();
  const { cabangAktif } = await createClientLintasCabang();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, role: null as string | null, branches: [] as BomBranch[], branch: null as BomBranch | null };
  const allowed = await allowedBranchIds(supabase, user.id);
  const { data, error } = await supabase.from("branches").select("id,name").eq("is_active", true).order("name");
  if (error) throw new Error("Daftar cabang gagal dimuat");
  const branches = ((data ?? []) as BomBranch[]).filter(b => canUseBranch(allowed, b.id) && (!cabangAktif || b.id === cabangAktif));
  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return { supabase, user, role: ((profile as { role?: string } | null)?.role ?? null), branches, branch: pilihCabang(branches, requested, cabangAktif) };
}

export async function loadBomSetelan(supabase: Client): Promise<BomSetelan | null> {
  const { data, error } = await supabase.from("bahan_ops_medis_setelan").select("aktif,beban_code,peran,mundur_hari").maybeSingle();
  if (error) throw new Error("Setelan Bahan Operasional Medis gagal dimuat");
  return data ? { aktif: !!data.aktif, beban_code: data.beban_code ?? null, peran: data.peran ?? [], mundur_hari: Number(data.mundur_hari) } : null;
}

/** Daftar putih lengkap (Pengaturan Owner dan pemilih layar). RLS: hanya pencatat/Owner/Finance yang membaca. */
export async function loadBomDaftar(supabase: Client): Promise<BomItemDaftar[]> {
  const { data, error } = await supabase.from("bahan_ops_medis_item").select("item_id,dual_bmhp,items!inner(code,name,unit,is_active,item_type)").limit(1001);
  if (error) throw new Error("Daftar Bahan Operasional Medis gagal dimuat");
  type Row = { item_id: string; dual_bmhp: boolean; items: { code: string | null; name: string; unit: string; is_active: boolean; item_type: string } | { code: string | null; name: string; unit: string; is_active: boolean; item_type: string }[] };
  const rows = (data ?? []) as Row[];
  if (rows.length > 1000) throw new Error("Daftar Bahan Operasional Medis melebihi 1000 barang; hubungi admin");
  return rows.map(r => ({ r, it: Array.isArray(r.items) ? r.items[0] : r.items })).filter(x => x.it)
    .map(({ r, it }): BomItemDaftar => ({ item_id: r.item_id, code: it.code, name: it.name, unit: it.unit, status: statusDariBaris(r), nonaktif: !(it.is_active && it.item_type === "Persediaan") }))
    .sort((x, y) => x.name.localeCompare(y.name, "id") || x.item_id.localeCompare(y.item_id));
}

/** Gudang klinik (tipe VET) cabang, barang di daftar putih (aktif, Persediaan), satuan, dan stok per gudang. */
export async function loadBomBarang(supabase: Client, branchId: string) {
  const { data: gd, error: ge } = await supabase.from("warehouses").select("id,name,branch_id").eq("branch_id", branchId).eq("type", "VET").eq("is_active", true).order("name");
  if (ge) throw new Error("Gudang klinik gagal dimuat");
  const gudang = (gd ?? []) as BomGudang[];
  const { data: dr, error: de } = await supabase.from("bahan_ops_medis_item").select("item_id,items!inner(id,code,name,unit,is_active,item_type)").limit(1001);
  if (de) throw new Error("Daftar Bahan Operasional Medis gagal dimuat");
  type It = { id: string; code: string | null; name: string; unit: string; is_active: boolean; item_type: string };
  const items = ((dr ?? []) as { items: It | It[] }[]).map(r => Array.isArray(r.items) ? r.items[0] : r.items)
    .filter((i): i is It => !!i && i.is_active && i.item_type === "Persediaan").sort((x, y) => x.name.localeCompare(y.name, "id") || x.id.localeCompare(y.id));
  if (items.length > 1000) throw new Error("Daftar Bahan Operasional Medis melebihi 1000 barang; hubungi admin");
  if (items.length === 0 || gudang.length === 0) return { gudang, barang: [] as BomBarang[], stok: {} as Record<string, Record<string, number>> };
  const ids = items.map(i => i.id);
  const unitMap = new Map<string, { unit: string; factor: number }[]>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from("item_units").select("item_id,unit,factor").in("item_id", ids.slice(i, i + 100));
    if (error) throw new Error("Satuan barang gagal dimuat");
    for (const u of (data ?? []) as { item_id: string; unit: string; factor: number }[]) {
      const list = unitMap.get(u.item_id) ?? []; list.push({ unit: u.unit, factor: Number(u.factor) }); unitMap.set(u.item_id, list);
    }
  }
  const stok: Record<string, Record<string, number>> = {};
  for (const g of gudang) {
    const rows = await readCompleteList<{ id: string; item_id: string; qty: number }>((from, to) => supabase.from("stock")
      .select("id,item_id,qty", { count: "exact" }).eq("warehouse_id", g.id).in("item_id", ids).order("id").range(from, to), "Stok gudang klinik");
    stok[g.id] = Object.fromEntries(rows.map(r => [r.item_id, Number(r.qty)]));
  }
  const barang: BomBarang[] = items.map(i => ({ id: i.id, code: i.code, nama: i.name, satuan: i.unit, stok: 0, units: unitMap.get(i.id) ?? [] }));
  return { gudang, barang, stok };
}

/** Status satu barang (layar edit barang, hanya Owner): tidak ada baris = "tidak". */
export async function loadBomStatusBarang(supabase: Client, itemId: string): Promise<BomStatus> {
  const { data, error } = await supabase.from("bahan_ops_medis_item").select("dual_bmhp").eq("item_id", itemId).maybeSingle();
  if (error) throw new Error("Status Bahan Operasional Medis gagal dimuat");
  return statusDariBaris(data as { dual_bmhp?: boolean } | null);
}

/** Cari barang Persediaan aktif untuk ditambahkan ke daftar (Owner): maksimal 20 hasil + statusnya saat ini. */
export async function cariBarangDaftar(supabase: Client, kata: string): Promise<BomItemDaftar[]> {
  const q = kata.trim().replace(/[%,()*\\]/g, " ").replace(/\s+/g, " ").slice(0, 60);
  if (q.length < 2) return [];
  const { data, error } = await supabase.from("items").select("id,code,name,unit").eq("is_active", true).eq("item_type", "Persediaan")
    .or(`name.ilike.%${q}%,code.ilike.%${q}%`).order("name").order("id").limit(20);
  if (error) throw new Error("Pencarian barang gagal");
  const found = (data ?? []) as { id: string; code: string | null; name: string; unit: string }[];
  if (found.length === 0) return [];
  const { data: st } = await supabase.from("bahan_ops_medis_item").select("item_id,dual_bmhp").in("item_id", found.map(f => f.id));
  const map = new Map(((st ?? []) as { item_id: string; dual_bmhp: boolean }[]).map(r => [r.item_id, statusDariBaris(r)]));
  return found.map(f => ({ item_id: f.id, code: f.code, name: f.name, unit: f.unit, status: map.get(f.id) ?? "tidak" }));
}

export async function loadBomRiwayat(supabase: Client, branchId: string, sejakTanggal: string): Promise<BomDokumen[]> {
  const { data, error } = await supabase.from("bahan_ops_medis_doc")
    .select("id,no_dok,tanggal,catatan,total_nilai,beban_code,dibuat_nama,created_at,status,batal_nama,batal_alasan,bahan_ops_medis_line(item_id,nama,satuan,qty,nilai)")
    .eq("branch_id", branchId).gte("tanggal", sejakTanggal).order("tanggal", { ascending: false }).order("created_at", { ascending: false }).limit(201);
  if (error) throw new Error("Riwayat Bahan Operasional Medis gagal dimuat");
  const rows = (data ?? []) as (Omit<BomDokumen, "lines"> & { bahan_ops_medis_line: BomDokumen["lines"] })[];
  if (rows.length > 200) throw new Error("Riwayat lebih dari 200 dokumen; persempit tanggal");
  return rows.map(({ bahan_ops_medis_line, ...r }) => ({
    ...r, total_nilai: Number(r.total_nilai),
    lines: (bahan_ops_medis_line ?? []).map(l => ({ ...l, qty: Number(l.qty), nilai: Number(l.nilai) })),
  }));
}

/** Akun BEBAN rincian aktif untuk pilihan Owner (bukan HPP). */
export async function loadAkunBeban(supabase: Client): Promise<{ code: string; name: string }[]> {
  const { data, error } = await supabase.from("coa_accounts").select("code,name").eq("type", "BEBAN").eq("is_active", true).eq("is_header", false)
    .neq("code", "600001").order("code").limit(500);
  if (error) throw new Error("Daftar akun beban gagal dimuat");
  return (data ?? []) as { code: string; name: string }[];
}
