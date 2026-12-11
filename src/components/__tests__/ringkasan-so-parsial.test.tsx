// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RingkasanSoParsial } from "@/components/RingkasanSoParsial";
import { parseRingkasanSoParsial, type RingkasanSoParsial as Data } from "@/lib/so-parsial-closing";

// Banner SO PARSIAL di layar TUTUP SHIFT kasir (Andri 7 Des 2026). Aturan batas sejak 10 Des 2026 (pilihan Andri "neto"): MERAH + MELEWATI BATAS hanya bila SELISIH BERSIH
// (kurang dikurangi lebih, nilai jual, satu cabang satu hari) KURANG >= Rp300.000. Kurang bersih di bawah batas = ambar; lebih bersih / seimbang / tanpa selisih = abu-abu.
// Rupiah = NILAI JUAL untuk semua peran (modal/HPP tidak pernah tampil). Tetap informasi: stok & jurnal tidak berubah.
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const qty = (o: Partial<Record<string, number>> = {}) => ({ jumlah_barang: 5, jumlah_dihitung: 4, jumlah_belum_dihitung: 1, jumlah_minus: 2, jumlah_plus: 1, jumlah_sama: 1, qty_minus: 5, qty_plus: 2, jumlah_bendera: 2, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null, ...o });
const row = (n: number) => ({ laporan_id: U(n), order_id: U(n + 100), no_bukti: `LSP.${String(n).padStart(5, "0")}`, tanggal: "2026-12-07", gudang: `Gudang ${n}`, cabang: "Toko A", revisi_terakhir: 1, ringkasan: qty(), barang: [{ kode: `K${n}`, nama: `Barang ${n}`, satuan: "PCS", selisih: -3 }] });
const total = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_minus: 2, qty_minus: 5, jumlah_plus: 1, qty_plus: 2, jumlah_bendera: 2 };
const nol = { jumlah_barang: 3, jumlah_dihitung: 3, jumlah_minus: 0, qty_minus: 0, jumlah_plus: 0, qty_plus: 0, jumlah_bendera: 0 };
const hanyaLebih = { jumlah_barang: 3, jumlah_dihitung: 3, jumlah_minus: 0, qty_minus: 0, jumlah_plus: 2, qty_plus: 7, jumlah_bendera: 0 };
const jual = (kurang: number, lebih = 70_000) => ({ jual_minus: kurang, jual_plus: lebih, jual_neto: kurang + lebih });
const bangun = (n = 1, nilai = jual(-240_000), t = total): Data =>
  parseRingkasanSoParsial({ total_laporan: n, total: t, nilai, baris: Array.from({ length: Math.min(n, 10) }, (_, i) => row(i + 1)) })!;
const kosong = (): Data => parseRingkasanSoParsial({ total_laporan: 0, total: { ...nol, jumlah_barang: 0, jumlah_dihitung: 0 }, nilai: jual(0, 0), baris: [] })!;
const dom = (html: string) => new DOMParser().parseFromString(html, "text/html");
const teks = (html: string) => dom(html).body.textContent!.replace(/\s+/g, " ");
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const MERAH = /background:\s*#b91c1c/i;
const MODAL = /modal|hpp|HPP/;

it("kurang bersih di bawah batas (kurang 240.000, lebih 70.000, bersih 170.000): banner AMBAR (bukan merah), judul 'Selisih bersih KURANG', tiga angka + nilai jual tampil", () => {
  const h = html(<RingkasanSoParsial data={bangun()} hariIni />);
  const d = dom(h);
  expect(d.querySelector("[data-so-parsial-merah]")).toBeNull();
  const banner = d.querySelector("[data-so-parsial-ambar]")!;
  expect(banner).toBeTruthy();
  expect(banner.getAttribute("style")).not.toMatch(MERAH);
  expect(banner.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: Selisih bersih KURANG Rp170.000");
  expect(banner.querySelector("[data-so-parsial-nilai]")!.textContent!.replace(/\s+/g, " ").trim()).toBe("kurang Rp240.000 · lebih Rp70.000 · neto −Rp170.000");
  expect(teks(h)).toContain("Stok & jurnal tidak berubah");
  expect(teks(h)).toMatch(/NILAI JUAL .*kurang Rp240\.000 · lebih Rp70\.000/);
  expect(teks(h)).toMatch(/neto −Rp170\.000/);
  expect(teks(h)).not.toContain("MELEWATI BATAS");
  expect(teks(h)).not.toContain("melewati batas");
});

it("kurang bersih >= Rp300.000 (kurang 800.000, lebih 100.000): MERAH pekat + MELEWATI BATAS + kalimat informasi", () => {
  const h = html(<RingkasanSoParsial data={bangun(1, jual(-800_000, 100_000))} hariIni />);
  const banner = dom(h).querySelector("[data-so-parsial-merah]")!;
  expect(banner).toBeTruthy();
  expect(banner.getAttribute("style")).toMatch(MERAH);
  expect(banner.getAttribute("style")).toMatch(/color:\s*#fff/i);
  expect(banner.getAttribute("style")).toMatch(/border:\s*3px/i);
  expect(banner.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: Selisih bersih KURANG Rp700.000");
  expect(banner.querySelector("[data-so-parsial-nilai]")!.textContent!.replace(/\s+/g, " ").trim()).toBe("kurang Rp800.000 · lebih Rp100.000 · neto −Rp700.000 · MELEWATI BATAS");
  expect(teks(h)).toContain("Selisih bersih kurang SO parsial melewati batas Rp300.000 (tidak memengaruhi stok/jurnal)");
});

it("KASUS LSP.00030 (WH CMS): kurang Rp553.000, lebih Rp556.000 (neto −4 pcs, +Rp3.000): TIDAK merah, tanpa MELEWATI BATAS, angka tetap tampil", () => {
  const t = { ...total, jumlah_minus: 5, qty_minus: 37, jumlah_plus: 4, qty_plus: 33 };
  const h = html(<RingkasanSoParsial data={bangun(1, jual(-553_000, 556_000), t)} hariIni />);
  const d = dom(h);
  expect(d.querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(d.querySelector("[data-so-parsial-abu]")).toBeTruthy();
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2/i);
  expect(teks(h)).not.toContain("MELEWATI BATAS");
  expect(teks(h)).not.toContain("melewati batas");
  expect(d.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: Selisih bersih LEBIH Rp3.000");
  expect(d.querySelector("[data-so-parsial-nilai]")!.textContent!.replace(/\s+/g, " ").trim()).toBe("kurang Rp553.000 · lebih Rp556.000 · neto +Rp3.000");
  const ambil = (k: string) => d.querySelector(`[data-so-parsial-angka=${k}]`)!.textContent!.replace(/\s+/g, " ");
  expect(ambil("kurang")).toBe("KURANG37 pcs5 barangRp553.000");
  expect(ambil("lebih")).toBe("LEBIH33 pcs4 barangRp556.000");
  expect(ambil("neto")).toBe("NETO−4 pcs9 barang selisih+Rp3.000");
});

it("TIDAK ADA modal/HPP di mana pun pada banner dan rincian (semua keadaan)", () => {
  for (const el of [<RingkasanSoParsial key="a" data={bangun()} hariIni />, <RingkasanSoParsial key="b" data={bangun(14, jual(-900_000))} hariIni linkDaftar="/pos/opname" />,
    <RingkasanSoParsial key="c" data={bangun(2, jual(0, 50_000), hanyaLebih)} hariIni />, <RingkasanSoParsial key="d" data={bangun(2, jual(0, 0), nol)} hariIni />, <RingkasanSoParsial key="e" data={kosong()} hariIni />]) {
    const h = html(el);
    expect(teks(h)).not.toMatch(MODAL);
    expect(h).not.toMatch(/PERKIRAAN/);
  }
});

it("tiga angka besar KURANG • LEBIH • NETO dalam pcs, jumlah barang, dan nilai jual Rupiah", () => {
  const d = dom(html(<RingkasanSoParsial data={bangun()} hariIni />));
  const ambil = (k: string) => d.querySelector(`[data-so-parsial-angka=${k}]`)!.textContent!.replace(/\s+/g, " ");
  expect(ambil("kurang")).toBe("KURANG5 pcs2 barangRp240.000");
  expect(ambil("lebih")).toBe("LEBIH2 pcs1 barangRp70.000");
  expect(ambil("neto")).toBe("NETO−3 pcs3 barang selisih−Rp170.000"); // neto negatif: tanda minus, tanpa plus
  expect(teks(d.body.innerHTML)).toContain("Rp = nilai jual");
});

it("batas pada SELISIH BERSIH: tepat Rp300.000 melewati (>=), Rp299.999 belum; kurang besar yang ditutup lebih tidak melewati", () => {
  const h = html(<RingkasanSoParsial data={bangun(1, jual(-300_000, 0))} hariIni />);
  const bt = dom(h).querySelector("[data-so-parsial-batas]")!;
  expect(bt.tagName).toBe("STRONG");
  expect(bt.textContent).toBe("MELEWATI BATAS");
  expect(bt.closest("[data-so-parsial-nilai]")!.textContent!.replace(/\s+/g, " ").trim()).toBe("kurang Rp300.000 · lebih Rp0 · neto −Rp300.000 · MELEWATI BATAS");
  expect(dom(h).querySelector("[data-so-parsial-merah]")).toBeTruthy();
  const bawah = html(<RingkasanSoParsial data={bangun(1, jual(-299_999, 0))} hariIni />);
  expect(bawah).not.toContain("MELEWATI BATAS");
  expect(dom(bawah).querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(dom(bawah).querySelector("[data-so-parsial-ambar]")).toBeTruthy();
  // bersih tepat 300.000 walau kurang dan lebih sama-sama besar -> melewati; bersih 299.999 -> belum
  expect(html(<RingkasanSoParsial data={bangun(1, jual(-400_000, 100_000))} hariIni />)).toContain("MELEWATI BATAS");
  expect(html(<RingkasanSoParsial data={bangun(1, jual(-400_000, 100_001))} hariIni />)).not.toContain("MELEWATI BATAS");
  // kurang saja sudah > 300.000 tetapi lebih menutupi: TIDAK melewati (aturan lama akan merah)
  const tutup = html(<RingkasanSoParsial data={bangun(1, jual(-900_000, 1_000_000))} hariIni />);
  expect(tutup).not.toContain("MELEWATI BATAS");
  expect(dom(tutup).querySelector("[data-so-parsial-merah]")).toBeNull();
});

it("lebih bersih besar (>= Rp300.000): TIDAK merah dan tanpa MELEWATI BATAS; hanya catatan netral 'selisih lebih bersih' di rincian", () => {
  const h = html(<RingkasanSoParsial data={bangun(1, jual(0, 450_000), hanyaLebih)} hariIni />);
  const d = dom(h);
  expect(d.querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2/i);
  expect(teks(h)).not.toContain("MELEWATI BATAS");
  expect(teks(h)).not.toContain("melewati batas");
  expect(d.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: Selisih bersih LEBIH Rp450.000");
  expect(d.querySelector("details")!.textContent).toContain("Catatan: selisih lebih bersih Rp450.000 (netral, tidak memengaruhi stok/jurnal)");
  // batas catatan netral: tepat Rp300.000 ada, Rp299.999 tidak (tidak pernah merah)
  expect(dom(html(<RingkasanSoParsial data={bangun(1, jual(0, 300_000), hanyaLebih)} hariIni />)).querySelector("[data-so-parsial-catatan-lebih]")).toBeTruthy();
  expect(dom(html(<RingkasanSoParsial data={bangun(1, jual(0, 299_999), hanyaLebih)} hariIni />)).querySelector("[data-so-parsial-catatan-lebih]")).toBeNull();
  // di bawah Rp300.000: tanpa catatan itu
  expect(teks(html(<RingkasanSoParsial data={bangun(1, jual(-1_000, 100_000))} hariIni />))).not.toContain("selisih lebih bersih");
});

it("kurang kecil (Rp1.000) tanpa lebih: ambar, BUKAN merah (aturan lama: merah bila ada kurang berapa pun)", () => {
  const h = html(<RingkasanSoParsial data={bangun(1, jual(-1_000, 0), { ...total, jumlah_minus: 1, qty_minus: 1, jumlah_plus: 0, qty_plus: 0 })} hariIni />);
  expect(dom(h).querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(dom(h).querySelector("[data-so-parsial-ambar]")).toBeTruthy();
  expect(teks(h)).not.toContain("MELEWATI BATAS");
});

it("neto 0: 'NETO 0 (seimbang)'", () => {
  const seimbang = { ...total, jumlah_minus: 1, qty_minus: 4, jumlah_plus: 1, qty_plus: 4 };
  const d = dom(html(<RingkasanSoParsial data={bangun(1, jual(-4_000, 4_000), seimbang)} hariIni />));
  expect(d.querySelector("[data-so-parsial-angka=neto]")!.textContent).toContain("NETO0 (seimbang)");
  expect(d.querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(d.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: Selisih bersih Rp0 (seimbang)");
});

it("hanya lebih (tidak ada kurang): abu-abu netral, BUKAN merah dan bukan ambar, tiga angka tetap tampil", () => {
  const h = html(<RingkasanSoParsial data={bangun(1, jual(0, 7_000), hanyaLebih)} hariIni />);
  const d = dom(h);
  expect(d.querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(d.querySelector("[data-so-parsial-ambar]")).toBeNull();
  expect(d.querySelector("[data-so-parsial-abu]")).toBeTruthy();
  expect(d.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: Selisih bersih LEBIH Rp7.000");
  expect(d.querySelector("[data-so-parsial-angka=neto]")!.textContent).toContain("+7 pcs");
  expect(d.querySelector("[data-so-parsial-angka=lebih]")!.textContent).toContain("LEBIH7 pcs");
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2/i);
});

it("ada laporan tetapi semua cocok: abu-abu, NETO 0 (seimbang), bukan merah", () => {
  const h = html(<RingkasanSoParsial data={bangun(2, jual(0, 0), nol)} hariIni />);
  expect(dom(h).querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2/i);
  expect(teks(h)).toContain("SO parsial hari ini: 2 laporan, tidak ada selisih");
  expect(teks(h)).toContain("NETO0 (seimbang)");
});

it("tidak ada laporan: satu baris abu-abu 'Tidak ada SO parsial hari ini', tanpa merah", () => {
  const h = html(<RingkasanSoParsial data={kosong()} hariIni />);
  expect(teks(h)).toContain("Tidak ada SO parsial hari ini");
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2|MELEWATI/i);
  expect(dom(h).querySelector("details")).toBeNull();
  expect(teks(html(<RingkasanSoParsial data={kosong()} hariIni={false} tanggalLabel="5 Des 2026" />))).toContain("Tidak ada SO parsial pada 5 Des 2026");
  expect(teks(html(<RingkasanSoParsial data={bangun()} hariIni={false} tanggalLabel="5 Des 2026" />))).toContain("SO PARSIAL 5 DES 2026: Selisih bersih KURANG Rp170.000");
});

it("rincian dilipat: per laporan no bukti, gudang, hitung, kurang, lebih, cek (tanpa Rupiah per laporan); barang selisih; 10 teratas + tautan hanya bila diberi", () => {
  const d = bangun(14);
  const h = html(<RingkasanSoParsial data={d} hariIni linkDaftar="/pos/opname" />);
  const det = dom(h).querySelector("details")!;
  expect(det).toBeTruthy();
  expect(det.hasAttribute("open")).toBe(false);
  const t = teks(h);
  expect(t).toContain("LSP.00001"); expect(t).toContain("Gudang 1"); expect(t).toContain("4/5");
  expect(t).toContain("LSP.00010"); expect(t).not.toContain("LSP.00011");
  expect(t).toContain("Menampilkan 10 dari 14 laporan");
  expect(t).toContain("Barang 1 · kurang 3 PCS");
  expect(h).toContain('href="/pos/opname"');
  expect(html(<RingkasanSoParsial data={d} hariIni />)).not.toContain("/pos/opname");
  // tidak ada Rupiah per laporan / per barang di dalam rincian
  expect(det.querySelector("table")!.textContent).not.toContain("Rp");
  expect(det.querySelector("[data-so-parsial-barang]")!.textContent).not.toContain("Rp");
});

it("daftar barang terpotong (20 per laporan): 'Menampilkan x dari y barang' dari jumlah barang selisih laporan itu; tidak terpotong = tidak ada catatan", () => {
  const potong = (n: number, y: number) => ({ ...row(n), ringkasan: qty({ jumlah_minus: y - 2, jumlah_plus: 2 }), barang: Array.from({ length: 20 }, (_, i) => ({ kode: `K${n}-${i}`, nama: `Barang ${n}-${i}`, satuan: "PCS", selisih: -1 })) });
  const d = parseRingkasanSoParsial({ total_laporan: 2, total, nilai: jual(-240_000), baris: [potong(1, 27), { ...row(2), ringkasan: qty({ jumlah_minus: 1, jumlah_plus: 0 }) }] })!;
  const t = teks(html(<RingkasanSoParsial data={d} hariIni />));
  expect(t).toContain("LSP.00001 · Menampilkan 20 dari 27 barang");
  expect(t).not.toMatch(/LSP\.00002 · Menampilkan/);
  const penuh = parseRingkasanSoParsial({ total_laporan: 1, total, nilai: jual(-240_000), baris: [{ ...potong(1, 20) }] })!;
  expect(teks(html(<RingkasanSoParsial data={penuh} hariIni />))).not.toContain("Menampilkan 20 dari");
});

it("satuan: 'pcs' dijumlah mentah semua satuan; catatan kecil HANYA di dalam rincian yang dilipat, tidak di banner", () => {
  const h = html(<RingkasanSoParsial data={bangun()} hariIni />);
  const d = dom(h);
  expect(d.querySelector("details")!.textContent).toContain("jumlah mentah semua satuan");
  const luar = d.body.cloneNode(true) as HTMLElement;
  luar.querySelector("details")!.remove();
  expect(luar.textContent).not.toContain("jumlah mentah semua satuan");
  expect(teks(h)).toContain("5 pcs"); // label pcs tetap
});

it("tidak mengganggu penutupan shift: tanpa form, input, atau tombol submit; Enter tidak punya apa-apa untuk dikirim", () => {
  const d = dom(html(<RingkasanSoParsial data={bangun()} hariIni />));
  expect(d.querySelector("form,input,select,textarea")).toBeNull();
  for (const b of Array.from(d.querySelectorAll("button"))) expect(b.getAttribute("type")).toBe("button");
  expect(d.querySelector("[type=submit]")).toBeNull();
});

it("gagal dimuat: abu-abu terus terang, tidak menyatakan 'tidak ada'; fungsi belum terpasang: tidak tampil", () => {
  const h = html(<RingkasanSoParsial data="gagal" hariIni />);
  expect(teks(h)).toContain("Ringkasan SO parsial belum dapat dimuat");
  expect(teks(h)).not.toContain("Tidak ada SO parsial");
  expect(h).not.toMatch(/#b91c1c|#fef2f2/i);
  expect(html(<RingkasanSoParsial data={null} hariIni />)).toBe("");
});
