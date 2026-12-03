import type { BarisPeriksa } from "@/lib/transfer-impor";

/** Status baris pratinjau: ok = akan diposting; sudah = sudah terposting dari berkas yang sama; error = menolak seluruh impor. */
export type StatusBaris = "ok" | "error" | "sudah";
export type BarisPratinjau = BarisPeriksa & { status: StatusBaris; noTransferSebelumnya: string | null; kunci: string };

export type PratinjauImporTransfer =
  | {
    ok: true; namaBerkas: string; hash: string; rows: BarisPratinjau[];
    jumlahOk: number; totalOk: number; jumlahError: number; jumlahSudah: number; jumlahPeringatan: number; bisaPosting: boolean;
  }
  | { ok: false; error: string };

export type StatusPosting = "posted" | "sudah" | "gagal" | "belum";
export type BarisHasilPosting = { baris: number; status: StatusPosting; noTransfer: string | null; pesan: string };
export type HasilImporTransfer =
  | { ok: true; rows: BarisHasilPosting[]; jumlahPosted: number; totalPosted: number; lengkap: boolean; xlsxBase64: string; pesan: string }
  | { ok: false; error: string };
