import { createClient } from "@/lib/supabase/server";
import { readCompleteList, ListLoadError } from "@/lib/checked-list";
import { HitungForm, type BarisHitung } from "./HitungForm";
import { loadItemUnits } from "@/lib/satuan";
import { bacaHitungLangsung, type DataHitung } from "@/lib/opname-hitung-langsung";
import { muatHitungLangsung } from "./hitung-langsung-actions";
import { bacaPetugas, dikunciOleh } from "@/lib/opname-petugas";

// Penyedia data layar hitung. Keputusan pemilik 4 Des 2026 ("SO real time seperti Excel", berlaku untuk SEMUA SO): petugas yang BOLEH menghitung di SO itu
// (gerbang database `opname_selisih_gerbang`: sama dengan gerbang simpan/posting; sakelar wajib petugas ikut) menerima stok sistem, HPP dan harga jual lewat
// `opname_hitung_langsung` dan melihat selisih/nilai dihitung langsung. Yang tidak diizinkan database (42501), atau bila fungsinya belum terpasang / gagal
// dimuat, menerima layar lama: hanya identitas barang dan harga jual, TANPA stok sistem (layar buta seperti keputusan meeting 14 Agustus).
export async function DaftarHitung({ orderId, warehouseId, kembali = "kasir" }: { orderId: string; warehouseId: string; kembali?: "kasir" | "pos" }) {
  const supabase = await createClient();

  type CountItem = {
    code: string; name: string; unit: string | null; sell_price: number;
    item_categories: { name: string } | { name: string }[] | null;
  };
  type CountSource = { id: string; item_id: string; items: CountItem | CountItem[] | null };

  const lingkupRows = await readCompleteList<CountSource>((from, to) => supabase
    .from("opname_order_items")
    .select("id,item_id,items(code,name,unit,sell_price,item_categories(name))", { count: "exact" })
    .eq("order_id", orderId).order("id").range(from, to), "Lingkup opname");
  // A scoped zero-stock SKU may have no stock row yet; read its item from the
  // order itself. Only an unrestricted count uses the warehouse stock list.
  const sourceRows = lingkupRows.length ? lingkupRows : await readCompleteList<CountSource>((from, to) => supabase
    .from("stock")
    .select("id,item_id,items(code,name,unit,sell_price,item_categories(name))", { count: "exact" })
    .eq("warehouse_id", warehouseId).order("id").range(from, to), "Stok gudang opname");
  if (sourceRows.some((row) => !row.items || (Array.isArray(row.items) && row.items.length !== 1))) {
    throw new ListLoadError("Barang dalam lingkup opname belum dapat dimuat lengkap. Coba muat ulang.");
  }
  const kunciRows = await readCompleteList<{ id: string; item_id: string; qty_fisik: number }>((from, to) => supabase
    .from("opname_counts").select("id,item_id,qty_fisik", { count: "exact" })
    .eq("order_id", orderId).order("id").range(from, to), "Hitungan terkunci");

  const rows: BarisHitung[] = sourceRows
    .map((s) => {
      const item = Array.isArray(s.items) ? s.items[0] : s.items!;
      const kat = Array.isArray(item.item_categories) ? item.item_categories[0] : item.item_categories;
      return {
        item_id: s.item_id,
        code: item.code,
        name: item.name,
        unit: item.unit ?? "",
        kategori: kat?.name ?? "Tanpa kategori",
        sell_price: Number(item.sell_price) || 0,
      };
    });

  // Isi kemasan (item_units). Tambahan informasi saja: gagal baca = tidak ditampilkan, hitungan tetap jalan.
  let satuanLain = new Map<string, { unit: string; factor: number }[]>();
  try { satuanLain = await loadItemUnits(supabase, rows.map((r) => r.item_id)); } catch { /* tanpa isi kemasan */ }
  for (const r of rows) {
    const lain = satuanLain.get(r.item_id)?.filter((u) => u.unit !== r.unit.trim());
    if (lain?.length) r.turunan = lain.map((u) => ({ unit: u.unit, factor: u.factor }));
  }

  const terkunci = Object.fromEntries(
    kunciRows.map((r) => [r.item_id, Number(r.qty_fisik)]),
  );

  // SO sebagian (perintah dengan daftar barang) = LAPORAN SAJA: layar memakai tombol "Simpan laporan" (database: simpan_opname_laporan), bukan "Simpan semua & sesuaikan stok".
  // Pagar #660 di database tetap menolak posting SO sebagian; layar tidak perlu membaca sakelar darurat lagi.
  const modeLaporan = lingkupRows.length > 0;

  // Data hitung langsung: gagal/ditolak apa pun = null (tampilan lama). Database penentu hak; kegagalan tidak boleh menghalangi petugas menghitung.
  let langsungAwal: DataHitung | null = null;
  try {
    const { data, error } = await supabase.rpc("opname_hitung_langsung", { p_order_id: orderId });
    if (!error) langsungAwal = bacaHitungLangsung(data);
  } catch { /* tampilan lama */ }

  // Siapa mengunci tiap barang (dari jejak server) dan apakah SO ini mewajibkan petugas. Gagal baca = kosong/mati: layar tetap berjalan seperti dulu.
  const [pengunci, petugasInfo] = await Promise.all([dikunciOleh(supabase, orderId), bacaPetugas(supabase, orderId)]);

  return <HitungForm key={orderId} orderId={orderId} rows={rows} terkunci={terkunci} kembali={kembali} modeLaporan={modeLaporan} dikunciOleh={pengunci} wajibPetugas={petugasInfo?.wajib === true}
    langsungAwal={langsungAwal} muatLangsung={langsungAwal ? muatHitungLangsung.bind(null, orderId) : undefined} />;
}
