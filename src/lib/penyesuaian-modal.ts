// Penyesuaian Persediaan yang MENAMBAH stok wajib punya modal per unit (Rp per satuan barang).
// Aturan angkanya ada di database (inventory_adjustment_cost_hints / post_inventory_adjustment_atomic); berkas ini hanya
// mencerminkannya untuk layar (isian otomatis, validasi, pesan) dan tidak pernah menjadi satu-satunya penjaga.

export const MODAL_MIN = 0.01;
export const MODAL_MAX = 1_000_000_000;

/** Peran yang boleh mengisi modal barang yang belum punya modal sama sekali (aturan Owner 8 Des 2026). */
export const PERAN_ISI_MODAL = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"] as const;
export const PESAN_MODAL_BELUM_ADA_PERAN = "Modal barang ini belum ada. Minta Finance/Admin mengisi.";

export function bolehIsiModal(peran: string | null | undefined): boolean {
  return !!peran && (PERAN_ISI_MODAL as readonly string[]).includes(peran);
}

/** Pembulatan sama dengan database (4 desimal). */
export function bulatModal(n: number): number {
  return Math.round((n + Number.EPSILON) * 10_000) / 10_000;
}

/** Angka dari isian layar; kosong/bukan angka -> null. */
export function parseModal(teks: string | undefined | null): number | null {
  if (teks === undefined || teks === null) return null;
  const t = String(teks).trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/** Modal yang akan tersimpan (setelah pembulatan 4 desimal) harus Rp 0,01 s.d. Rp 1 miliar. */
export function modalValid(n: number | null | undefined): n is number {
  if (n === null || n === undefined || !Number.isFinite(n)) return false;
  const b = bulatModal(n);
  return b >= MODAL_MIN && b <= MODAL_MAX;
}

export type ModalHint = { unit_cost: number | null; sumber: string | null };
export type HintState = ModalHint | "memuat" | "gagal" | undefined;

export type StatusModal =
  | { kind: "tidak-perlu"; modal: null; pesan: null }
  | { kind: "memuat"; modal: null; pesan: string }
  | { kind: "otomatis"; modal: number; pesan: string }
  | { kind: "diisi"; modal: number; pesan: string | null }
  | { kind: "wajib"; modal: null; pesan: string }
  | { kind: "minta-finance"; modal: null; pesan: string }
  | { kind: "salah"; modal: null; pesan: string };

const rpId = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 4 });

/**
 * Status modal satu baris.
 * - selisih <= 0: tidak perlu modal (baris kurang memakai modal lapisan FIFO).
 * - teks === undefined: pengguna belum mengubah isian -> pakai isian otomatis dari database (hint).
 * - tanpa modal yang diketahui: wajib diisi (peran yang boleh) atau pesan "Minta Finance/Admin mengisi." (peran lain).
 */
export function statusModal(a: { selisih: number; teks: string | undefined; hint: HintState; boleh: boolean; satuan?: string }): StatusModal {
  if (!(a.selisih > 0)) return { kind: "tidak-perlu", modal: null, pesan: null };
  const belum: StatusModal = a.boleh
    ? { kind: "wajib", modal: null, pesan: "Modal belum ada: isi modal per unit (harga beli)." }
    : { kind: "minta-finance", modal: null, pesan: PESAN_MODAL_BELUM_ADA_PERAN };
  if (a.teks !== undefined) {
    if (!a.boleh) return { kind: "minta-finance", modal: null, pesan: PESAN_MODAL_BELUM_ADA_PERAN };
    const n = parseModal(a.teks);
    if (n === null) return belum;
    if (!modalValid(n)) return { kind: "salah", modal: null, pesan: `Modal harus antara Rp ${rpId(MODAL_MIN)} dan Rp ${rpId(MODAL_MAX)} per ${a.satuan || "satuan"}.` };
    return { kind: "diisi", modal: bulatModal(n), pesan: null };
  }
  if (a.hint === undefined || a.hint === "memuat") return { kind: "memuat", modal: null, pesan: "Mengambil modal terakhir…" };
  if (a.hint === "gagal") return belum;
  if (!modalValid(a.hint.unit_cost)) return belum;
  return { kind: "otomatis", modal: bulatModal(a.hint.unit_cost), pesan: a.hint.sumber ? `Otomatis dari ${a.hint.sumber}` : "Otomatis dari modal terakhir" };
}

export type BarisSimpan = { item_id: string; qty_baru: number; unit_cost?: number };

/** Baris yang dikirim ke server: baris tambah membawa modal yang tampil di layar (yang dilihat = yang diposting). */
export function barisUntukSimpan(baris: { item_id: string; qty_baru: number; status: StatusModal }[]): BarisSimpan[] {
  return baris.map((b) => (b.status.modal !== null ? { item_id: b.item_id, qty_baru: b.qty_baru, unit_cost: b.status.modal } : { item_id: b.item_id, qty_baru: b.qty_baru }));
}

export function bolehSimpan(statuses: StatusModal[]): { boleh: boolean; alasan: string | null } {
  const perlu = statuses.filter((s) => s.kind !== "tidak-perlu");
  if (perlu.some((s) => s.kind === "memuat")) return { boleh: false, alasan: "Menunggu modal terakhir dimuat…" };
  const salah = perlu.filter((s) => s.kind === "salah").length;
  if (salah) return { boleh: false, alasan: `${salah} barang: modal di luar batas (Rp 0,01 – Rp 1 miliar).` };
  const finance = perlu.filter((s) => s.kind === "minta-finance").length;
  if (finance) return { boleh: false, alasan: `${finance} barang belum punya modal. ${PESAN_MODAL_BELUM_ADA_PERAN}` };
  const wajib = perlu.filter((s) => s.kind === "wajib").length;
  if (wajib) return { boleh: false, alasan: `Isi modal per unit untuk ${wajib} barang yang belum punya modal.` };
  return { boleh: true, alasan: null };
}

export type PesanPenyesuaian = { jenis: "modal" | "lain"; pesan: string };

/**
 * Pesan galat dari database -> kalimat untuk layar. Galat modal (barang tanpa modal, modal nol/di luar batas, bukan angka)
 * dikenali dan diberi awalan yang menjelaskan tindakan; galat lain diteruskan apa adanya (sudah berbahasa Indonesia).
 */
export function pesanDariGalat(message: string | null | undefined): PesanPenyesuaian {
  const m = (message ?? "").trim();
  if (!m) return { jenis: "lain", pesan: "Penyesuaian belum terkonfirmasi. Periksa daftar penyesuaian sebelum menyimpan ulang." };
  if (/^Modal barang ".*" belum ada/.test(m)) return { jenis: "modal", pesan: m };
  if (/^Modal per unit /.test(m)) return { jenis: "modal", pesan: m };
  if (/^Nilai penyesuaian untuk ".*" terlalu besar/.test(m)) return { jenis: "modal", pesan: m };
  return { jenis: "lain", pesan: m };
}
