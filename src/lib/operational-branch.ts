import { allowedBranchIds, canUseBranch } from "./branch-access";
import { ALL_BRANCHES, branchTypeMatches } from "./operational-context";
import type { ShiftType } from "./shift";
import { mulai } from "./u07-waktu";
// Supabase clients and the existing lightweight test clients share this surface.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Client = any;
export type OperationalBranch = { id: string; name: string; code: string; type: string; is_active: boolean };
const SEMUA_CABANG: OperationalBranch = { id: ALL_BRANCHES, name: "Semua cabang", code: "ALL", type: "KLINIK", is_active: true };

export async function availableOperationalBranches(client: Client, userId: string, mode: ShiftType): Promise<OperationalBranch[]> {
  const allowed = await allowedBranchIds(client, userId);
  if (allowed !== null && !allowed.length) return [];
  let query = client.from("branches").select("id, name, code, type, is_active")
    .eq("is_active", true).in("type", mode === "klinik" ? ["KLINIK", "BOTH"] : ["PETSHOP", "BOTH"]);
  if (allowed !== null) query = query.in("id", allowed);
  const { data, error } = await query.order("name");
  if (error) throw new Error("Cabang gagal dimuat. Coba lagi.");
  return data ?? [];
}

export async function resolveOperationalBranch(client: Client, userId: string, mode: ShiftType, branchId: string): Promise<OperationalBranch | null> {
  // Klinik-A: baris cabang (master yang boleh dibaca semua akun) dibaca bersamaan dengan
  // hak cabang akun; hasilnya baru dipakai SETELAH hak cabang lolos, seperti dulu.
  const branchRead = branchId && branchId !== ALL_BRANCHES
    ? mulai<{ data: OperationalBranch | null; error: unknown }>(client.from("branches").select("id, name, code, type, is_active").eq("id", branchId).maybeSingle())
    : null;
  const allowed = await allowedBranchIds(client, userId);
  if (branchId === ALL_BRANCHES) {
    // "Semua cabang" = semua cabang yang memang boleh dilihat akun ini; RLS tetap membatasi per akun.
    return mode === "klinik" && (allowed === null || allowed.length > 0)
      ? SEMUA_CABANG : null;
  }
  if (!branchId || !branchRead || !canUseBranch(allowed, branchId)) return null;
  const { data, error } = await branchRead;
  if (error || !data?.is_active || !branchTypeMatches(data.type, mode)) return null;
  return data;
}

/**
 * Cabang bawaan saat pengguna belum memilih: satu cabang akses = cabang itu; lebih dari satu = semua cabang aksesnya
 * (klinik saja). null = memang harus memilih (kasir petshop banyak cabang) atau akun tanpa cabang.
 */
export async function defaultOperationalBranch(client: Client, userId: string, mode: ShiftType): Promise<OperationalBranch | null> {
  let branches: OperationalBranch[];
  try { branches = await availableOperationalBranches(client, userId, mode); } catch { return null; }
  if (branches.length === 1) return branches[0];
  return branches.length > 1 && mode === "klinik" ? SEMUA_CABANG : null;
}
