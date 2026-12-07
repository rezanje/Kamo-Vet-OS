import type { KeyboardEvent } from "react";

// Layar hitung SO: Enter di isian TIDAK PERNAH boleh mengirim form (di layar hitung itu berarti MEMPOSTING seluruh stok opname).
// Dipasang sebagai onKeyDownCapture di <form>, jadi berlaku untuk semua isian di dalamnya (jumlah, kotak cari, saringan, tanggal, dialog).
//
//  - Enter di isian/pilihan: dibatalkan (browser tidak melakukan pengiriman implisit).
//  - Enter di isian jumlah (atribut data-hitung-fisik): fokus pindah ke isian jumlah baris berikutnya, Shift+Enter ke sebelumnya (seperti Excel).
//    Hitungan TIDAK dikunci dan TIDAK disimpan oleh Enter; Kunci dan Simpan tetap hanya lewat tombolnya.
//  - Enter di tombol, tautan atau kotak teks banyak baris: dibiarkan (tombol = tindakan eksplisit; textarea = baris baru).
//  - Enter ditahan (repeat) atau saat IME menyusun teks: dibatalkan tanpa melompat.

export const ATRIBUT_HITUNG = "data-hitung-fisik";

const TIPE_TOMBOL = new Set(["button", "submit", "reset", "image", "file"]);

/**
 * Isian jumlah berikutnya menurut URUTAN DAFTAR (nilai atribut data-hitung-fisik = nomor urut baris dalam daftar yang tampil), bukan urutan DOM:
 * tabel langsung menaikkan baris "bermasalah" ke atas begitu angkanya diketik, dan Enter tidak boleh ikut melompat ke baris yang salah.
 */
export function pindahFokusHitung(form: HTMLElement, dari: HTMLElement, arah: 1 | -1): boolean {
  const kunci = (el: HTMLElement, i: number) => { const n = Number(el.getAttribute(ATRIBUT_HITUNG)); return Number.isFinite(n) && el.getAttribute(ATRIBUT_HITUNG) !== "" ? n : i; };
  const semua = [...form.querySelectorAll<HTMLInputElement>(`input[${ATRIBUT_HITUNG}]`)]
    .filter((el) => !el.disabled && !el.readOnly)
    .map((el, i) => ({ el, k: kunci(el, i), i }))
    .sort((a, b) => a.k - b.k || a.i - b.i);
  const sekarang = semua.findIndex((x) => x.el === dari);
  const tujuan = sekarang < 0 ? undefined : semua[sekarang + arah]?.el;
  if (!tujuan) return false;
  tujuan.focus();
  try { tujuan.select(); } catch { /* tipe yang tidak mendukung select() */ }
  tujuan.scrollIntoView?.({ block: "nearest" });
  return true;
}

export function jagaEnterForm(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== "Enter") return;
  const sasaran = e.target as HTMLElement | null;
  if (!sasaran || typeof sasaran.tagName !== "string") return;
  const tag = sasaran.tagName;
  if (tag === "TEXTAREA" || sasaran.isContentEditable) return;
  if (sasaran.closest("button, a[href], summary, [role=button]")) return;
  if (tag === "INPUT") {
    // Tombol sungguhan dibiarkan; kotak centang/radio juga mengirim form lewat Enter di Chrome, jadi dibatalkan seperti isian lain.
    if (TIPE_TOMBOL.has((sasaran as HTMLInputElement).type)) return;
  } else if (tag !== "SELECT") return;
  e.preventDefault();
  const asli = e.nativeEvent as unknown as { isComposing?: boolean; keyCode?: number; repeat?: boolean };
  if (asli.isComposing || asli.keyCode === 229 || e.repeat || asli.repeat) return;
  if (sasaran.hasAttribute(ATRIBUT_HITUNG)) pindahFokusHitung(e.currentTarget, sasaran, e.shiftKey ? -1 : 1);
}
