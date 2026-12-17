import { readCompleteList } from "./checked-list";

export type ClinicItemCategory = { id: string; name: string; parent_id?: string | null; bahan_operasional_medis?: boolean };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadClinicItemCategories(client: any): Promise<ClinicItemCategory[]> {
  // Dua bacaan berjalan bersamaan (bukan berurutan) agar tidak menambah putaran ke database di halaman rekam medis.
  const [categories, khususRows] = await Promise.all([
    readCompleteList<ClinicItemCategory>((from, to) => client.from("item_categories")
      .select("id,name,parent_id", { count: "exact" }).order("id").range(from, to), "Kategori barang klinik"),
    // Kategori khusus Bahan Operasional Medis (migrasi 20261226200000): barangnya dicatat lewat layar pemakaian, bukan BMHP
    // dan bukan barang jual klinik. Gagal baca = daftar lama tanpa penyaringan (database tetap menolak BMHP barunya).
    Promise.resolve(client.from("bahan_ops_medis_kategori").select("category_id")).then(
      (res: { data?: unknown; error?: unknown }) => (!res || res.error || !Array.isArray(res.data) ? null : res.data as { category_id?: string }[]),
      () => null),
  ]);
  if (!khususRows) return categories;
  const khusus = new Set(khususRows.map(row => row.category_id));
  return categories.map(category => khusus.has(category.id) ? { ...category, bahan_operasional_medis: true } : category);
}

/** Dedicated service/action categories keep their tabs. Obat requires inventory;
 * ingredient eligibility does not prevent an inventory SKU being sold directly. */
export function splitClinicItems<T extends { id: string; category_id?: string | null; item_type?: string | null; is_compound_material: boolean }>(
  items: T[], categories: ClinicItemCategory[], compoundIds: Set<string>,
) {
  const byId = new Map(categories.map(category => [category.id, category]));
  const khusus = new Set(categories.filter(category => category.bahan_operasional_medis).map(category => category.id));
  const bukanOperasional = (item: T) => !(item.category_id && khusus.has(item.category_id));
  const categoryOf = (item: T): "Jasa" | "Tindakan" | "Obat" => {
    let id = item.category_id;
    const visited = new Set<string>();
    while (id && !visited.has(id)) {
      visited.add(id);
      const category = byId.get(id);
      const name = category?.name.trim().toUpperCase();
      if (name === "JASA") return "Jasa";
      if (name === "TINDAKAN") return "Tindakan";
      id = category?.parent_id;
    }
    return item.item_type === "Jasa" ? "Jasa" : "Obat";
  };
  // Paket (Grup) tidak pernah jadi baris jasa/tindakan/obat biasa: dipilih utuh lalu dipecah jadi isinya.
  const classified = items.filter(item => !compoundIds.has(item.id) && item.item_type !== "Grup").map(item => ({ item, category: categoryOf(item) }));
  return {
    paket: items.filter(item => !compoundIds.has(item.id) && item.item_type === "Grup"),
    jasa: classified.filter(row => row.category === "Jasa").map(row => row.item),
    tindakan: classified.filter(row => row.category === "Tindakan").map(row => row.item),
    obat: classified.filter(row => row.category === "Obat" && row.item.item_type === "Persediaan" && bukanOperasional(row.item)).map(row => row.item),
    racikan: items.filter(item => compoundIds.has(item.id)),
    bahan: items.filter(item => item.is_compound_material && bukanOperasional(item)),
  };
}
