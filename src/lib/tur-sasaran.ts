// Mencari tombol/kolom di layar dari TULISANNYA, supaya admin bisa membuat walkthrough tanpa menyentuh kode.
const BISA_DITEKAN = "button, a[href], summary, label, [role=button], [role=tab], [role=menuitem], input[type=submit], input[type=button], input[type=checkbox], input[type=radio]";
const SEMUA = `${BISA_DITEKAN}, input, select, textarea, [aria-label]`;
/** Bagian layar milik walkthrough/banner sendiri; tidak pernah jadi sasaran. */
export const PANEL_TUR = "data-tur-panel";

const rapi = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();
export const pilihanSasaran = (sasaran: string) => sasaran.split("|").map(rapi).filter(Boolean);

function nama(el: Element): string[] {
  const isian = el instanceof HTMLInputElement && ["submit", "button"].includes(el.type) ? el.value : "";
  const teks = el.matches("select, textarea, input") || !el.matches(BISA_DITEKAN) ? "" : el.textContent;
  return [el.getAttribute("aria-label"), teks, el.getAttribute("placeholder"), isian].map(rapi).filter(Boolean);
}

const kelihatan = (el: Element) => el.getClientRects().length > 0;

/** Tulisan kolom (<label>) menunjuk kolomnya; tulisan di tombol unggah menunjuk dirinya sendiri karena input-nya tersembunyi. */
function tujuan(el: Element): Element {
  const kolom = el instanceof HTMLLabelElement ? el.control : null;
  return kolom && kelihatan(kolom) ? kolom : el;
}

/** Semua elemen yang cocok. Tulisan persis sama menang; "mengandung" hanya dipakai bila tidak ada yang persis. */
export function cocokSasaran(sasaran: string): Element[] {
  const calon = [...document.querySelectorAll(SEMUA)].filter((el) => !el.closest(`[${PANEL_TUR}]`));
  const pilihan = pilihanSasaran(sasaran);
  const saring = (uji: (nama: string, cari: string) => boolean, daftar: Element[]) =>
    pilihan.flatMap((cari) => daftar.filter((el) => nama(el).some((n) => uji(n, cari)))).map(tujuan).filter(kelihatan);
  const persis = saring((n, cari) => n === cari, calon);
  const hasil = persis.length ? persis : saring((n, cari) => n.includes(cari), calon.filter((el) => el.matches(BISA_DITEKAN)));
  return [...new Set(hasil)];
}

/** Yang disorot: utamakan formulir yang sedang dikerjakan (banyak baris punya tombol "Simpan" sendiri-sendiri). */
export const pilihSasaran = (cocok: Element[], formulir: Element | null): Element | null =>
  (formulir ? cocok.find((el) => formulir.contains(el)) : undefined) ?? cocok[0] ?? null;

export const bisaDitekan = (el: Element) => el.matches(BISA_DITEKAN);
