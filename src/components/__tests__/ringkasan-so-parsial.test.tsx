// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { RingkasanSoParsial } from "@/components/RingkasanSoParsial";
import { parseRingkasanSoParsial, type RingkasanSoParsial as Data } from "@/lib/so-parsial-closing";

// Banner SO PARSIAL di layar TUTUP SHIFT kasir (Andri 7 Des 2026): MERAH tebal bila ada selisih kurang, abu-abu tenang bila tidak.
// Tetap informasi: stok & jurnal tidak berubah. Staf = hitungan tanpa Rupiah; Owner/Finance = ditambah nilai PERKIRAAN.
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const qty = (o: Partial<Record<string, number>> = {}) => ({ jumlah_barang: 5, jumlah_dihitung: 4, jumlah_belum_dihitung: 1, jumlah_minus: 2, jumlah_plus: 1, jumlah_sama: 1, qty_minus: 5, qty_plus: 2, jumlah_bendera: 2, jumlah_bergerak_sejak_kunci: 0, jumlah_berubah: null, ...o });
const nilai = { hpp_minus: -240_005, hpp_plus: 50_000, hpp_neto: -190_005, jual_minus: -300_000, jual_plus: 70_000, jual_neto: -230_000, jumlah_hpp_kosong: 0 };
const row = (n: number) => ({ laporan_id: U(n), order_id: U(n + 100), no_bukti: `LSP.${String(n).padStart(5, "0")}`, tanggal: "2026-12-07", gudang: `Gudang ${n}`, cabang: "Toko A", revisi_terakhir: 1, ringkasan: qty(), barang: [{ kode: `K${n}`, nama: `Barang ${n}`, satuan: "PCS", selisih: -3 }] });
const total = { jumlah_barang: 5, jumlah_dihitung: 4, jumlah_minus: 2, qty_minus: 5, jumlah_plus: 1, qty_plus: 2, jumlah_bendera: 2 };
const nol = { jumlah_barang: 3, jumlah_dihitung: 3, jumlah_minus: 0, qty_minus: 0, jumlah_plus: 0, qty_plus: 0, jumlah_bendera: 0 };
const hanyaLebih = { jumlah_barang: 3, jumlah_dihitung: 3, jumlah_minus: 0, qty_minus: 0, jumlah_plus: 2, qty_plus: 7, jumlah_bendera: 0 };
// `owner` = peran yang menerima total Rupiah dari database (Owner/Finance dan kasir sesuai keputusan pemilik); false = saklar peran dimatikan.
const bangun = (owner: boolean, n = 1, hppMinus = -240_005, t = total, nl = nilai): Data =>
  parseRingkasanSoParsial({ nilai_terlihat: owner, total_laporan: n, total: t, ...(owner ? { nilai: { ...nl, hpp_minus: hppMinus, hpp_neto: hppMinus + nl.hpp_plus } } : {}), baris: Array.from({ length: Math.min(n, 10) }, (_, i) => row(i + 1)) })!;
const kosong = (owner: boolean): Data => parseRingkasanSoParsial({ nilai_terlihat: owner, total_laporan: 0, total: { ...total, jumlah_barang: 0, jumlah_dihitung: 0, jumlah_minus: 0, qty_minus: 0, jumlah_plus: 0, qty_plus: 0, jumlah_bendera: 0 }, ...(owner ? { nilai: { ...nilai, hpp_minus: 0, hpp_plus: 0, hpp_neto: 0, jual_minus: 0, jual_plus: 0, jual_neto: 0 } } : {}), baris: [] })!;
const dom = (html: string) => new DOMParser().parseFromString(html, "text/html");
const teks = (html: string) => dom(html).body.textContent!.replace(/\s+/g, " ");
const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const MERAH = /background:\s*#b91c1c/i;

it("kasir (keputusan pemilik 7 Des 2026): banner MERAH pekat dengan hitungan DAN total Rupiah perkiraan", () => {
  const h = html(<RingkasanSoParsial data={bangun(true)} hariIni />);
  const banner = dom(h).querySelector("[data-so-parsial-merah]")!;
  expect(banner).toBeTruthy();
  expect(banner.getAttribute("style")).toMatch(MERAH);
  expect(banner.getAttribute("style")).toMatch(/color:\s*#fff/i);
  expect(banner.getAttribute("style")).toMatch(/border:\s*3px/i);
  expect(banner.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: KURANG 5 pcs • 2 barang");
  expect(banner.querySelector("[data-so-parsial-nilai]")!.textContent!.trim()).toBe("perkiraan modal kurang Rp240.005");
  expect(teks(h)).toContain("Stok & jurnal tidak berubah");
  expect(teks(h)).toMatch(/modal lebih Rp50\.000/i);
  expect(teks(h)).toMatch(/modal neto −Rp190\.005/i);
  expect(teks(h)).toMatch(/nilai jual neto −Rp230\.000/i);
  expect(teks(h)).toContain("PERKIRAAN");
  expect(teks(h)).not.toContain("MELEWATI BATAS");
});

it("saklar Rupiah mati (peran tanpa hak atau konstanta kasir dibalik): hanya hitungan, tanpa Rupiah/PERKIRAAN/batas", () => {
  for (const el of [<RingkasanSoParsial key="a" data={bangun(false)} hariIni />, <RingkasanSoParsial key="b" data={bangun(true, 1, -400_000)} hariIni tampilkanRupiah={false} />]) {
    const h = html(el);
    expect(dom(h).querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: KURANG 5 pcs • 2 barang");
    expect(teks(h)).not.toContain("Rp");
    expect(teks(h)).not.toContain("PERKIRAAN");
    expect(teks(h)).not.toContain("MELEWATI BATAS");
  }
});

it("melewati batas Rp300.000 (>=): kata MELEWATI BATAS ditebalkan di baris kedua, tetap 2 baris di banner", () => {
  const h = html(<RingkasanSoParsial data={bangun(true, 1, -300_000)} hariIni />);
  const b = dom(h).querySelector("[data-so-parsial-batas]")!;
  expect(b.tagName).toBe("STRONG");
  expect(b.textContent).toBe("MELEWATI BATAS");
  expect(b.closest("[data-so-parsial-nilai]")!.textContent!.replace(/\s+/g, " ").trim()).toBe("perkiraan modal kurang Rp300.000 · MELEWATI BATAS");
  expect(teks(h)).toContain("Informasi: selisih kurang SO parsial melewati batas Rp300.000 (tidak memengaruhi stok/jurnal)");
  expect(html(<RingkasanSoParsial data={bangun(true, 1, -299_999)} hariIni />)).not.toContain("MELEWATI BATAS");
});

it("merah bila ADA selisih kurang walau jauh di bawah Rp300.000", () => {
  const kecil = bangun(true, 1, -1_000, { ...total, jumlah_minus: 1, qty_minus: 1 });
  const h = html(<RingkasanSoParsial data={kecil} hariIni />);
  expect(dom(h).querySelector("[data-so-parsial-merah]")).toBeTruthy();
  expect(teks(h)).not.toContain("MELEWATI BATAS");
});

it("tiga angka besar KURANG • LEBIH • NETO dalam pcs dan jumlah barang (tanpa Rupiah bila saklar mati)", () => {
  const d = dom(html(<RingkasanSoParsial data={bangun(false)} hariIni />));
  const ambil = (k: string) => d.querySelector(`[data-so-parsial-angka=${k}]`)!.textContent!.replace(/\s+/g, " ");
  expect(ambil("kurang")).toBe("KURANG5 pcs2 barang");
  expect(ambil("lebih")).toBe("LEBIH2 pcs1 barang");
  expect(ambil("neto")).toBe("NETO−3 pcs3 barang selisih");
  expect(d.querySelector("[data-so-parsial-rp]")).toBeNull();
});

it("Rupiah perkiraan di bawah tiap angka (kurang, lebih, neto)", () => {
  const d = dom(html(<RingkasanSoParsial data={bangun(true, 1)} hariIni />));
  const rps = Array.from(d.querySelectorAll("[data-so-parsial-rp]")).map((e) => e.textContent);
  expect(rps).toEqual(["Rp240.005", "Rp50.000", "−Rp190.005"]);
});

it("neto 0: 'NETO 0 (seimbang)'", () => {
  const seimbang = { ...total, jumlah_minus: 1, qty_minus: 4, jumlah_plus: 1, qty_plus: 4 };
  const d = dom(html(<RingkasanSoParsial data={bangun(false, 1, 0, seimbang)} hariIni />));
  expect(d.querySelector("[data-so-parsial-angka=neto]")!.textContent).toContain("NETO0 (seimbang)");
});

it("hanya lebih (tidak ada kurang): AMBAR menonjol, BUKAN merah, tiga angka tetap tampil", () => {
  const h = html(<RingkasanSoParsial data={bangun(false, 1, 0, hanyaLebih)} hariIni />);
  const d = dom(h);
  expect(d.querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(d.querySelector("[data-so-parsial-ambar]")).toBeTruthy();
  expect(d.querySelector("[data-so-parsial-utama]")!.textContent).toBe("SO PARSIAL HARI INI: LEBIH 7 pcs • 2 barang");
  expect(d.querySelector("[data-so-parsial-angka=neto]")!.textContent).toContain("+7 pcs");
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2/i);
});

it("ada laporan tetapi semua cocok: abu-abu, NETO 0 (seimbang), bukan merah", () => {
  const h = html(<RingkasanSoParsial data={bangun(false, 2, 0, nol)} hariIni />);
  expect(dom(h).querySelector("[data-so-parsial-merah]")).toBeNull();
  expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2/i);
  expect(teks(h)).toContain("SO parsial hari ini: 2 laporan, tidak ada selisih");
  expect(teks(h)).toContain("NETO0 (seimbang)");
});

it("tidak ada laporan: satu baris abu-abu 'Tidak ada SO parsial hari ini', tanpa merah", () => {
  for (const owner of [false, true]) {
    const h = html(<RingkasanSoParsial data={kosong(owner)} hariIni />);
    expect(teks(h)).toContain("Tidak ada SO parsial hari ini");
    expect(h).not.toMatch(/#b91c1c|#dc2626|#fef2f2|MELEWATI/i);
    expect(dom(h).querySelector("details")).toBeNull();
  }
  expect(teks(html(<RingkasanSoParsial data={kosong(false)} hariIni={false} tanggalLabel="5 Des 2026" />))).toContain("Tidak ada SO parsial pada 5 Des 2026");
  expect(teks(html(<RingkasanSoParsial data={bangun(false)} hariIni={false} tanggalLabel="5 Des 2026" />))).toContain("SO PARSIAL 5 DES 2026: KURANG 5 pcs • 2 barang");
});

it("rincian dilipat: per laporan no bukti, gudang, barang dihitung, kurang, lebih, perlu dicek; 10 teratas + tautan hanya bila diberi", () => {
  const d = bangun(false, 14);
  const h = html(<RingkasanSoParsial data={d} hariIni linkDaftar="/pos/opname" />);
  const det = dom(h).querySelector("details")!;
  expect(det).toBeTruthy();
  expect(det.hasAttribute("open")).toBe(false);
  const t = teks(h);
  expect(t).toContain("LSP.00001"); expect(t).toContain("Gudang 1"); expect(t).toContain("4/5");
  expect(t).toContain("LSP.00010"); expect(t).not.toContain("LSP.00011");
  expect(t).toContain("Menampilkan 10 dari 14 laporan");
  expect(h).toContain('href="/pos/opname"');
  expect(t).toContain("Barang 1 · kurang 3 PCS");
  expect(html(<RingkasanSoParsial data={d} hariIni />)).not.toContain("/pos/opname");
});

it("tidak mengganggu penutupan shift: tanpa form, input, atau tombol submit; Enter tidak punya apa-apa untuk dikirim", () => {
  const d = dom(html(<RingkasanSoParsial data={bangun(true)} hariIni />));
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
