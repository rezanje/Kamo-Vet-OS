import type { SupabaseClient } from "@supabase/supabase-js";
import { bolehBukaPath } from "./akses";
import { bolehLihatHppDiJalur } from "./hpp-akses";
import { aturanEfektif, bacaTambahanAkses } from "./akses-akun";
import { batasTanggalWIB } from "./laporan-transaksi";
import { hariIniWIB } from "./tanggal";
import { petaBerbatas } from "./konkuren-batas";
import { compoundSales, compoundSummary, rollbackInventory, validReportDate, valueInventory, type Numeric, type InventoryMethod } from "./hpp-reports";

export type ReportKind = "inventory" | "compound";
export const REPORT_PATHS = { inventory: "/laporan/nilai-persediaan", compound: "/laporan/margin-racikan" } as const;
export type ReportParams = { cabang?: string; gudang?: string; dokter?: string; dari?: string; sampai?: string; q?: string; masalah?: string; halaman?: string; rincian?: string;
  /** Nilai persediaan per tanggal (akhir hari WIB); kosong = hari ini. */
  tanggal?: string };
export type ReportFilters = Required<Omit<ReportParams,"halaman" | "rincian">>;
export class ReportAccessError extends Error {
  constructor(message: string, public status: number) { super(message); }
}
export class ReportInputError extends Error {}

type QueryError = { message: string } | null;
const PAGE_SIZE = 500;
export async function readReportRows<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: QueryError; count: number | null }>,
  identity: (row: T) => string = row => typeof (row as Record<string,unknown>).id === "string" ? (row as Record<string,string>).id : "",
  opsi: { paralel?: number } = {},
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  const tambah = (data: T[]) => {
    for (const row of data) {
      const key = identity(row);
      if (typeof key !== "string" || !key || seen.has(key)) throw new ReportInputError("Identitas baris laporan berubah atau tidak lengkap. Muat ulang laporan.");
      seen.add(key);
      rows.push(row);
    }
  };
  // Satu halaman: error/hitungan pasti/panjang halaman diperiksa sama persis untuk jalur berurutan maupun bersamaan.
  const periksa = (hasil: { data: T[] | null; error: QueryError; count: number | null }, from: number): T[] => {
    const { data, error, count } = hasil;
    if (error) throw new Error(`Data laporan gagal dibaca: ${error.message}`);
    if (!Array.isArray(data) || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
      throw new Error("Data laporan gagal dibaca: hasil atau jumlah pasti baris tidak tersedia");
    }
    if (total === undefined) total = count;
    if (count !== total || data.length !== Math.min(PAGE_SIZE,total-from)) {
      throw new ReportInputError("Data laporan berubah atau terpotong selama pembacaan. Muat ulang atau persempit cakupan.");
    }
    return data;
  };
  if ((opsi.paralel ?? 1) > 1) {
    // Halaman pertama menetapkan jumlah pasti; halaman sisanya dibaca bersamaan (batas kecil), tiap halaman memakai query baru.
    tambah(periksa(await read(0, PAGE_SIZE - 1), 0));
    const awal: number[] = [];
    const jumlah = (): number => total ?? 0;
    for (let from = PAGE_SIZE; from < jumlah(); from += PAGE_SIZE) awal.push(from);
    const halaman = await petaBerbatas(awal, opsi.paralel!, async from => periksa(await read(from, from + PAGE_SIZE - 1), from));
    for (const data of halaman) tambah(data);
    return rows;
  }
  for (let from = 0; total === undefined || from < total; from += PAGE_SIZE) {
    tambah(periksa(await read(from, from + PAGE_SIZE - 1), from));
  }
  return rows;
}

type Query = ReturnType<ReturnType<SupabaseClient["from"]>["select"]>;
async function tableRows<T>(client: SupabaseClient, table: string, columns: string, filter: (query: Query) => Query = query => query, order = "id", identityKeys = [order]): Promise<T[]> {
  return readReportRows<T>(async (from, to) => {
    const result = await filter(client.from(table).select(columns,{ count: "exact" })).order(order).range(from, to);
    return { data: result.data as T[] | null, error: result.error, count: result.count };
  }, row => {
    const values = identityKeys.map(key => (row as Record<string,unknown>)[key]);
    return values.every(value => typeof value === "string" && value.length > 0) ? JSON.stringify(values) : "";
  });
}
async function byIds<T>(client: SupabaseClient, table: string, columns: string, key: string, ids: string[], order = "id"): Promise<T[]> {
  const rows: T[] = [];
  const unique = [...new Set(ids)];
  for (let start = 0; start < unique.length; start += 100) {
    rows.push(...await tableRows<T>(client, table, columns, query => query.in(key, unique.slice(start,start+100)), order));
  }
  return rows;
}
type Branch = { id: string; name: string };
export type ReportScope = { role: string; branches: Branch[]; branchIds: string[] };
export async function reportScope(client: SupabaseClient, path: string, branch: string): Promise<ReportScope> {
  const { data: { user }, error } = await client.auth.getUser();
  if (error || !user) throw new ReportAccessError("Sesi tidak ditemukan", 401);
  // E3 (meeting 12 Nov 2026): akses khusus akun + sub-menu ikut dibaca bersamaan; hak buka = akses efektif akun.
  const tambahanP = bacaTambahanAkses(client);
  const { data: profile, error: profileError } = await client.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (profileError || !profile || profile.is_active !== true) throw new ReportAccessError("Laporan HPP hanya tersedia untuk akun OWNER dan FINANCE yang aktif", 403);
  // OWNER/FINANCE: aturan lama persis (tanpa panggilan database tambahan). Peran lain: hanya jalur yang punya izin khusus Akses Grup (nilai persediaan)
  // DAN izin itu dicentang Owner (saklar bawaan MATI, dijawab database). Galat/fungsi belum ada = tidak (gagal tertutup). Batas modul/sub-menu peran tetap berlaku di bawah.
  if (!await bolehLihatHppDiJalur(client, profile.role, path)) throw new ReportAccessError("Laporan HPP hanya tersedia untuk OWNER dan FINANCE, atau peran yang dibuka Owner di Pengaturan › Akses Grup", 403);
  const rules = await tableRows<{ role: string; module_id: string }>(client, "role_modules", "role,module_id", query => query.order("module_id"), "role",["role","module_id"]);
  if (!bolehBukaPath(profile.role, path, aturanEfektif(profile.role, { rules, ...(await tambahanP) }))) throw new ReportAccessError("Akses modul laporan tidak diizinkan", 403);
  const branches = await tableRows<Branch>(client, "branches", "id,name");
  if (branch && !branches.some(row => row.id === branch)) throw new ReportAccessError("Akses cabang ditolak", 403);
  const branchIds = (branch ? branches.filter(row => row.id === branch) : branches).map(row => row.id);
  for (const id of branchIds) {
    const { data: allowed, error: branchError } = await client.rpc("user_can_access_branch", { b: id });
    if (branchError || allowed !== true) throw new ReportAccessError("Akses cabang ditolak", 403);
  }
  return { role: profile.role, branches, branchIds };
}

export function normalizeReportFilters(params: ReportParams): ReportFilters {
  const today = hariIniWIB();
  return { cabang: params.cabang ?? "", gudang: params.gudang ?? "", dokter: params.dokter ?? "",
    dari: params.dari || `${today.slice(0,8)}01`, sampai: params.sampai || today,
    q: (params.q ?? "").trim().slice(0,120), masalah: params.masalah === "ya" ? "ya" : "",
    // Tanggal hari ini / masa depan / tidak sah = posisi hari ini (kosong).
    tanggal: params.tanggal && validReportDate(params.tanggal) && params.tanggal < today ? params.tanggal : "" };
}

/** Batas mundur nilai per tanggal: kartu stok setelah tanggal itu dibaca satu per satu, jadi rentangnya dijaga. */
export const MAKS_HARI_MUNDUR_PERSEDIAAN = 93;
function selisihHari(dari: string, sampai: string) {
  return Math.round((Date.parse(`${sampai}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / 86_400_000);
}
type MoveRow = { id: string; warehouse_id: string; item_id: string; qty: Numeric; unit_cost: Numeric };
/**
 * Mutasi kartu stok sesudah `tanggal` untuk gudang terpilih. Tanggal sebelum kartu stok mulai
 * dicatat ditolak — posisi lama tidak bisa direkonstruksi dan tidak boleh tampil seolah nol.
 */
async function movesAfter(client: SupabaseClient, tanggal: string, warehouseIds: string[], itemIds?: string[]): Promise<MoveRow[]> {
  const today = hariIniWIB();
  if (selisihHari(tanggal, today) > MAKS_HARI_MUNDUR_PERSEDIAAN) {
    throw new ReportInputError(`Nilai per tanggal bisa dilihat paling jauh ${MAKS_HARI_MUNDUR_PERSEDIAAN} hari ke belakang. Pilih tanggal yang lebih dekat.`);
  }
  const first = await client.from("stock_moves").select("tanggal").order("tanggal", { ascending: true }).limit(1);
  if (first.error) throw new Error(`Data laporan gagal dibaca: ${first.error.message}`);
  const start = (first.data as { tanggal: string }[] | null)?.[0]?.tanggal;
  if (start && tanggal < start) throw new ReportInputError(`Riwayat stok baru tercatat sejak ${start}. Pilih tanggal ${start} atau sesudahnya.`);
  if (!warehouseIds.length) return [];
  const rows: MoveRow[] = [];
  for (let i = 0; i < warehouseIds.length; i += 50) {
    const batch = warehouseIds.slice(i, i + 50);
    rows.push(...await readReportRows<MoveRow>(async (from, to) => {
      let query = client.from("stock_moves").select("id,warehouse_id,item_id,qty,unit_cost", { count: "exact" })
        .in("warehouse_id", batch).gt("tanggal", tanggal);
      if (itemIds) query = query.in("item_id", itemIds);
      const result = await query.order("id").range(from, to);
      return { data: result.data as MoveRow[] | null, error: result.error, count: result.count };
    }, undefined, { paralel: 4 }));
  }
  return rows;
}
type Warehouse = { id: string; branch_id: string; code: string; name: string; type: string; is_active: boolean };
type Item = { id: string; code: string; name: string; unit: string; is_active: boolean };
type Stock = { warehouse_id: string; item_id: string; qty: Numeric; average_cost?: Numeric };
type Layer = { warehouse_id: string; item_id: string; qty_left: Numeric; unit_cost: Numeric };
const matches = (q: string, values: string[]) => !q || values.some(value => value.toLocaleLowerCase("id-ID").includes(q.toLocaleLowerCase("id-ID")));

export async function inventoryMethod(client: SupabaseClient): Promise<InventoryMethod> {
  const { data, error } = await client.rpc("inventory_is_average");
  if (error?.code === "PGRST202") return "fifo";
  if (error) throw new Error(`Data laporan gagal dibaca: ${error.message}`);
  if (typeof data !== "boolean") throw new Error("Data laporan gagal dibaca: metode HPP tidak tersedia");
  return data ? "moving_average" : "fifo";
}

export async function loadInventoryReport(client: SupabaseClient, params: ReportParams, itemIds?: string[], path: string = REPORT_PATHS.inventory) {
  const filters = normalizeReportFilters(params);
  const scope = await reportScope(client, path, filters.cabang);
  const method = await inventoryMethod(client);
  const warehouses = scope.branchIds.length ? await tableRows<Warehouse>(client, "warehouses", "id,branch_id,code,name,type,is_active", query => query.in("branch_id",scope.branchIds)) : [];
  if (filters.gudang && !warehouses.some(row => row.id === filters.gudang)) throw new ReportAccessError("Akses gudang ditolak", 403);
  const warehouseIds = warehouses.filter(row => !filters.gudang || row.id === filters.gudang).map(row => row.id);
  const [stock, layers] = warehouseIds.length ? await Promise.all([
    tableRows<Stock>(client,"stock",`id,warehouse_id,item_id,qty${method === "moving_average" ? ",average_cost" : ""}`, query => itemIds ? query.in("warehouse_id",warehouseIds).in("item_id",itemIds) : query.in("warehouse_id",warehouseIds)),
    tableRows<Layer>(client,"stock_layers","id,warehouse_id,item_id,qty_left,unit_cost", query => itemIds ? query.in("warehouse_id",warehouseIds).gt("qty_left",0).in("item_id",itemIds) : query.in("warehouse_id",warehouseIds).gt("qty_left",0)),
  ]) : [[],[]] as [Stock[],Layer[]];
  const current = valueInventory(stock.map(row => ({ warehouseId: row.warehouse_id, itemId: row.item_id, qty: row.qty, averageCost: row.average_cost })),
    layers.map(row => ({ warehouseId: row.warehouse_id, itemId: row.item_id, qtyLeft: row.qty_left, unitCost: row.unit_cost })), method);
  // Per tanggal lampau: posisi hari ini dikurangi mutasi kartu stok sesudah tanggal itu.
  const values = filters.tanggal
    ? rollbackInventory(current, (await movesAfter(client, filters.tanggal, warehouseIds, itemIds))
      .map(row => ({ warehouseId: row.warehouse_id, itemId: row.item_id, qty: row.qty, unitCost: row.unit_cost })))
    : current;
  const items = await byIds<Item>(client,"items","id,code,name,unit,is_active","id",values.map(row => row.itemId));
  const itemMap = new Map(items.map(row => [row.id,row]));
  const warehouseMap = new Map(warehouses.map(row => [row.id,row]));
  const branchMap = new Map(scope.branches.map(row => [row.id,row.name]));
  const rows = values.map(row => {
    const item = itemMap.get(row.itemId), warehouse = warehouseMap.get(row.warehouseId);
    if (!item || !warehouse) throw new Error("Data laporan gagal dibaca: identitas barang atau gudang tidak tersedia");
    return { ...row, code: item.code, name: item.name, unit: item.unit, itemActive: item.is_active,
      warehouse: warehouse.name, warehouseCode: warehouse.code, warehouseType: warehouse.type, warehouseActive: warehouse.is_active,
      branchId: warehouse.branch_id, branch: branchMap.get(warehouse.branch_id) ?? warehouse.branch_id };
  }).filter(row => matches(filters.q,[row.code,row.name,row.warehouse,row.branch]) && (!filters.masalah || row.flags.length > 0))
    .sort((a,b) => a.branch.localeCompare(b.branch) || a.warehouse.localeCompare(b.warehouse) || a.name.localeCompare(b.name) || a.itemId.localeCompare(b.itemId));
  const incomplete = rows.filter(row => row.value === null).length;
  const reconciliationCount = rows.filter(row => row.flags.length > 0).length;
  const pricedValue = rows.reduce((sum,row) => sum+row.pricedValue,0);
  return { scope, filters, method, warehouses, rows, readAt: new Date().toISOString(), asOf: filters.tanggal || null,
    summary: { count: rows.length, incomplete, reconciliationCount, pricedValue, value: incomplete ? null : pricedValue } };
}

export async function loadSkuInventoryCosts(client: SupabaseClient, itemIds: string[]) {
  const report = await loadInventoryReport(client, {}, [...new Set(itemIds)], "/pos/sku");
  return [...new Set(itemIds)].map(itemId => {
    const values = report.rows.filter(row => row.itemId === itemId);
    const flags = [...new Set(values.flatMap(row => row.flags))];
    const qty = values.reduce((sum, row) => sum + (report.method === "moving_average" ? Math.max(row.stockQty ?? 0, 0) : row.layerQty), 0);
    const value = values.reduce((sum, row) => sum + (report.method === "moving_average" && (row.stockQty ?? 0) < 0 ? 0 : row.pricedValue), 0);
    return { itemId, averageCost: flags.length === 0 && qty > 0 ? value / qty : null, flags };
  });
}

type IngredientSnapshot = { id: string; recipe_id: string; item_id: string | null; ingredient_name: string; quantity: Numeric; unit: string };
type IngredientIssue = { id: string; invoice_item_id: string; recipe_id: string; ingredient_id: string; item_id: string; ingredient_name: string; unit: string; qty: Numeric; unit_cost: Numeric };
export type CompoundIngredient = { id: string; itemId: string | null; name: string; unit: string; qty: number | null; averageCost: number | null; cost: number | null };
async function ingredientIssues(client: SupabaseClient, lineIds: string[]): Promise<IngredientIssue[] | null> {
  const rows: IngredientIssue[] = [];
  for (let start = 0; start < lineIds.length; start += 100) {
    const batch = lineIds.slice(start, start + 100);
    try {
      rows.push(...await readReportRows<IngredientIssue>(async (from, to) => {
        const result = await client.rpc("report_compound_ingredients", { p_invoice_item_ids: batch }, { count: "exact" })
          .select("*").order("id").range(from, to);
        // Older installations have no protected ledger reader. Other failures
        // must remain fatal, including auth, permissions and incomplete pages.
        if (result.error?.code === "PGRST202") throw new MissingIngredientReader();
        return { data: result.data, error: result.error, count: result.count };
      }));
    } catch (error) {
      if (error instanceof MissingIngredientReader) return null;
      throw error;
    }
  }
  return rows;
}
class MissingIngredientReader extends Error {}

type Rel<T> = T | T[] | null;
const one = <T,>(value: Rel<T>): T | null => Array.isArray(value) ? value[0] ?? null : value;
type InvoiceLine = {
  id: string; compound_recipe_id: string | null; deskripsi: string; qty: Numeric; harga: Numeric; diskon_persen: Numeric; hpp: Numeric;
  invoices: Rel<{ id: string; visit_id: string; invoice_no: string; created_at: string; paid_status: string;
    visits: Rel<{ branch_id: string; dokter: string | null; doctor_id: string | null }> }>;
};
type Recipe = { id: string; recipe_name: string; status: string };
type CompoundSaleBinding = {request_key:string;recipe_id:string;visit_id:string;sale_item_id:string;sale_name:string};
type OfficialUsage = { recipe_id: string; formula_version_id: string };
type Version = { id: string; name: string; version: number; formula_id: string };
export async function loadCompoundReport(client: SupabaseClient, params: ReportParams) {
  const filters = normalizeReportFilters(params);
  const scope = await reportScope(client,REPORT_PATHS.compound,filters.cabang);
  if (!validReportDate(filters.dari) || !validReportDate(filters.sampai) || filters.dari > filters.sampai) throw new ReportInputError("Rentang tanggal tidak valid. Periksa tanggal awal dan akhir.");
  const { mulai, akhir } = batasTanggalWIB(filters.dari,filters.sampai);
  const lines = scope.branchIds.length ? await tableRows<InvoiceLine>(client,"invoice_items",
    "id,compound_recipe_id,deskripsi,qty,harga,diskon_persen,hpp,invoices!inner(id,visit_id,invoice_no,created_at,paid_status,voided_at,visits!inner(branch_id,dokter,doctor_id))",
    query => query.not("compound_recipe_id","is",null).is("invoices.voided_at",null)
      .in("invoices.visits.branch_id",scope.branchIds).gte("invoices.created_at",mulai).lte("invoices.created_at",akhir)) : [];
  // Only an explicit racikan unit proves that an unlinked legacy invoice row is a compound.
  const legacy = scope.branchIds.length ? await tableRows<InvoiceLine>(client,"invoice_items",
    "id,compound_recipe_id,deskripsi,qty,harga,diskon_persen,hpp,invoices!inner(id,visit_id,invoice_no,created_at,paid_status,voided_at,visits!inner(branch_id,dokter,doctor_id))",
    query => query.is("compound_recipe_id",null).eq("satuan","racikan").is("invoices.voided_at",null)
      .in("invoices.visits.branch_id",scope.branchIds).gte("invoices.created_at",mulai).lte("invoices.created_at",akhir)) : [];
  // Some old invoices have neither a compound marker nor a product/prescription
  // link. A recipe on that visit is evidence to investigate, not a proven link.
  const unclassified = scope.branchIds.length ? await tableRows<InvoiceLine>(client,"invoice_items",
    "id,compound_recipe_id,deskripsi,qty,harga,diskon_persen,hpp,invoices!inner(id,visit_id,invoice_no,created_at,paid_status,voided_at,visits!inner(branch_id,dokter,doctor_id))",
    query => query.is("compound_recipe_id",null).is("satuan",null).eq("jenis","obat")
      .is("item_id",null).is("prescription_item_id",null).is("invoices.voided_at",null)
      .in("invoices.visits.branch_id",scope.branchIds).gte("invoices.created_at",mulai).lte("invoices.created_at",akhir)) : [];
  const visitRecipes = await byIds<{ id: string; medical_records: Rel<{ visit_id: string }> }>(client,"compounding_recipes",
    "id,medical_records!inner(visit_id)","medical_records.visit_id",unclassified.map(line => {
      const invoice = one(line.invoices);
      if (!invoice?.visit_id) throw new Error("Data laporan gagal dibaca: kunjungan invoice tidak tersedia");
      return invoice.visit_id;
    }));
  const compoundVisitIds = new Set(visitRecipes.map(recipe => {
    const record = one(recipe.medical_records);
    if (!record?.visit_id) throw new Error("Data laporan gagal dibaca: kunjungan resep tidak tersedia");
    return record.visit_id;
  }));
  const recipeIds = lines.flatMap(row => row.compound_recipe_id ? [row.compound_recipe_id] : []);
  const [recipes, usage, snapshots, issues, saleBindings] = await Promise.all([
    byIds<Recipe>(client,"compounding_recipes","id,recipe_name,status","id",recipeIds),
    byIds<OfficialUsage>(client,"compound_official_usage","recipe_id,formula_version_id","recipe_id",recipeIds,"recipe_id"),
    byIds<IngredientSnapshot>(client,"compounding_ingredients","id,recipe_id,item_id,ingredient_name,quantity,unit","recipe_id",recipeIds),
    ingredientIssues(client, lines.map(row => row.id)),
    byIds<CompoundSaleBinding>(client,"clinic_compound_sales","request_key,recipe_id,visit_id,sale_item_id,sale_name","recipe_id",recipeIds,"request_key"),
  ]);
  const versions = await byIds<Version>(client,"compound_formula_versions","id,name,version,formula_id","id",usage.map(row => row.formula_version_id));
  const recipeMap = new Map(recipes.map(row => [row.id,row]));
  const usageMap = new Map(usage.map(row => [row.recipe_id,row.formula_version_id]));
  const versionMap = new Map(versions.map(row => [row.id,row]));
  const saleMap = new Map<string,CompoundSaleBinding>();
  for(const binding of saleBindings){
    if(!recipeIds.includes(binding.recipe_id)||!binding.sale_item_id||!binding.visit_id||saleMap.has(binding.recipe_id))throw new Error("Data laporan gagal dibaca: tautan induk racikan tidak valid");
    saleMap.set(binding.recipe_id,binding);
  }
  const branchMap = new Map(scope.branches.map(row => [row.id,row.name]));
  const values = compoundSales(lines.map(line => {
    const invoice = one(line.invoices), visit = one(invoice?.visits ?? null);
    if (!invoice || !visit || !scope.branchIds.includes(visit.branch_id)) throw new Error("Data laporan gagal dibaca: cabang invoice tidak tersedia");
    const recipe = line.compound_recipe_id ? recipeMap.get(line.compound_recipe_id) : undefined;
    const saleBinding=line.compound_recipe_id?saleMap.get(line.compound_recipe_id):undefined;
    if(saleBinding&&saleBinding.visit_id!==invoice.visit_id)throw new Error("Data laporan gagal dibaca: kunjungan induk racikan tidak cocok");
    const formulaVersionId = line.compound_recipe_id ? usageMap.get(line.compound_recipe_id) ?? null : null;
    const version = formulaVersionId ? versionMap.get(formulaVersionId) : undefined;
    const doctor = visit.dokter?.trim() || "Belum tercatat";
    return { id: line.id, recipeId: line.compound_recipe_id, saleItemId:saleBinding?.sale_item_id??null, saleItemName:saleBinding?.sale_name??null, qty: line.qty, price: line.harga,
      discountPercent: line.diskon_persen ?? 0, hpp: line.hpp, name: line.deskripsi, recipeName: recipe?.recipe_name ?? line.deskripsi,
      formulaVersionId, version: version?.version ?? null, formulaName: version?.name ?? null,
      branchId: visit.branch_id, branch: branchMap.get(visit.branch_id) ?? visit.branch_id, doctor,
      doctorKey: visit.doctor_id || `nama:${doctor}`, createdAt: invoice.created_at,
      invoiceNo: invoice.invoice_no || "—", invoiceId: invoice.id, visitId: invoice.visit_id, paymentStatus: invoice.paid_status };
  }));
  const enriched = values.map(line => {
    const grouped = new Map<string, CompoundIngredient>();
    for (const issue of (issues ?? []).filter(row => row.invoice_item_id === line.id)) {
      const qty = Number(issue.qty), unitCost = Number(issue.unit_cost);
      if (issue.recipe_id !== line.recipeId || !issue.ingredient_id || !issue.item_id || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitCost) || unitCost <= 0)
        throw new Error("Data laporan gagal dibaca: histori bahan racikan tidak valid");
      const ingredient = grouped.get(issue.ingredient_id) ?? { id: issue.ingredient_id, itemId: issue.item_id, name: issue.ingredient_name, unit: issue.unit, qty: 0, averageCost: null, cost: 0 };
      if (ingredient.itemId !== issue.item_id || ingredient.unit !== issue.unit) throw new Error("Data laporan gagal dibaca: identitas bahan berubah");
      ingredient.qty = (ingredient.qty ?? 0) + qty;
      ingredient.cost = ingredient.cost! + qty * unitCost;
      if (!Number.isFinite(ingredient.cost) || !Number.isFinite(ingredient.qty)) throw new Error("Data laporan gagal dibaca: HPP bahan tidak valid");
      ingredient.averageCost = ingredient.cost / ingredient.qty;
      grouped.set(issue.ingredient_id, ingredient);
    }
    const ingredients: CompoundIngredient[] = grouped.size ? [...grouped.values()] : snapshots.filter(row => row.recipe_id === line.recipeId).map(row => {
      const qty = Number(row.quantity);
      return { id: row.id, itemId: row.item_id, name: row.ingredient_name, unit: row.unit,
        qty: Number.isFinite(qty) && qty > 0 ? qty : null, averageCost: null, cost: null };
    });
    const cost = ingredients.reduce((sum, row) => sum + (row.cost ?? 0), 0);
    return { ...line, ingredients: ingredients.sort((a,b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      ingredientQtySource: grouped.size ? "Pemakaian historis" : "Resep tersimpan",
      ingredientCostComplete: grouped.size > 0 && line.cost !== null && Math.abs(cost - line.cost) < 0.005 };
  });
  if ((issues ?? []).some(issue => !values.some(line => line.id === issue.invoice_item_id && line.recipeId === issue.recipe_id)))
    throw new Error("Data laporan gagal dibaca: tautan histori bahan tidak valid");
  const legacyReconciliation = [
    ...legacy.map(line => ({ line, reason: "Baris racikan belum memiliki tautan ID resep" })),
    ...unclassified.filter(line => compoundVisitIds.has(one(line.invoices)!.visit_id)).map(line => ({ line,
      reason: "Baris obat tanpa tautan barang atau resep; kunjungan memiliki catatan racikan. Periksa dokumen asli." })),
  ].map(({ line, reason }) => {
    const invoice = one(line.invoices), visit = one(invoice?.visits ?? null);
    if (!invoice || !visit || !scope.branchIds.includes(visit.branch_id)) throw new Error("Data laporan gagal dibaca: cabang invoice tidak tersedia");
    const doctor = visit.dokter?.trim() || "Belum tercatat";
    return { id: line.id, invoiceId: invoice.id, invoiceNo: invoice.invoice_no || "—", visitId: invoice.visit_id,
      createdAt: invoice.created_at, branch: branchMap.get(visit.branch_id) ?? visit.branch_id,
      doctor, doctorKey: visit.doctor_id || `nama:${doctor}`, name: line.deskripsi, recipeId: null,
      cost: null, grossProfit: null, margin: null, reason };
  });
  const reconciliation = [...legacyReconciliation, ...enriched.filter(row => row.cost === null).map(row => ({
    id: row.id, invoiceId: row.invoiceId, invoiceNo: row.invoiceNo, visitId: row.visitId, createdAt: row.createdAt,
    branch: row.branch, doctor: row.doctor, doctorKey: row.doctorKey, name: row.name, recipeId: row.recipeId,
    cost: null, grossProfit: null, margin: null, reason: "HPP historis baris racikan belum tersedia",
  }))].filter(row => (!filters.dokter || row.doctorKey === filters.dokter) && matches(filters.q,
    [row.id,row.invoiceId,row.recipeId ?? "",row.name,row.invoiceNo,row.branch,row.doctor]))
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  const doctors = [...new Map([...enriched,...legacyReconciliation].map(row => [row.doctorKey,{ id: row.doctorKey, name: row.doctor }])).values()].sort((a,b) => a.name.localeCompare(b.name));
  const rows = enriched.filter(row => (!filters.dokter || row.doctorKey === filters.dokter) && matches(filters.q,
    [row.name,row.recipeName,row.invoiceNo,row.branch,row.doctor,row.formulaName ?? "",row.formulaVersionId ?? ""]))
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
  return { scope, filters, rows, reconciliation, doctors, summary: compoundSummary(rows), readAt: new Date().toISOString() };
}

export type InventoryReport = Awaited<ReturnType<typeof loadInventoryReport>>;
export type CompoundReport = Awaited<ReturnType<typeof loadCompoundReport>>;
