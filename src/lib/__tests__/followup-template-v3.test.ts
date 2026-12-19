import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DITAHAN_V3, DITUNDA_V3, PENSIUN_V3, SEGMEN_PILOT_V3, SKRIP_BALASAN, TEMPLATE_V3, VARIABEL_V3, bulanTahunPanjang, isiNaskahV3, jenisVaksinRapi, nHariTeks, tanggalPanjang, unitPengirim, variabelDalam,
  type DataNaskahV3,
} from "../followup-template-v3";

const MIGRASI = readFileSync(join(process.cwd(), "supabase/migrations/20261225700000_followup_pipeline.sql"), "utf8");
const seed = [...MIGRASI.matchAll(/^ \('([A-Za-z0-9]+)',\s+'[^']*', '(?:grooming|vaksin|petshop)', (\d+), (?:true|false), (?:true|false), '([A-Za-z0-9_]+)'/gm)].map((m) => ({ kode: m[1], prioritas: Number(m[2]), template: m[3] }));

const DATA: DataNaskahV3 = {
  sapaan: "Pak Heri", unit: "Kamo Klinik Hewan Ciawi", hewan: "Mochi", alamat: "Jl. Raya Ciawi No. 1", telepon: "0251-000111", tanggal: "2027-01-12", bulanTahun: "12/2025",
  jenisVaksin: "rabies", sisa: 2, nHari: 25,
};

describe("seed segmen yang dibaca tes (sumber kebenaran = migrasi yang sudah live)", () => {
  it("17 segmen terbaca", () => { expect(seed).toHaveLength(17); });
});

describe("TEMPLATE_V3: cakupan terhadap segmen SAAT INI (tanpa pemecahan V1a/V1b/V1c, tanpa renumber prioritas)", () => {
  const segmenDraf = TEMPLATE_V3.filter((t) => t.segmen !== "L_LAMA").map((t) => t.segmen);
  it("tepat 15 segmen aktif-draf: semua segmen saat ini kecuali C3 (mati) dan G8 (ditahan)", () => {
    expect(segmenDraf.slice().sort()).toEqual(seed.map((s) => s.kode).filter((k) => !["C3", "G8"].includes(k)).sort());
    expect(segmenDraf).toHaveLength(15);
  });
  it("tidak ada V1a / V1c, tidak ada kode baru di luar segmen saat ini", () => {
    for (const t of TEMPLATE_V3) { expect(["V1a", "V1c"]).not.toContain(t.segmen); expect(t.kodeDraf).not.toMatch(/V1[ac]/); }
  });
  it("kodeSaatIni = template_kode di tabel segmen saat ini (pemetaan benar)", () => {
    for (const t of TEMPLATE_V3.filter((x) => x.segmen !== "L_LAMA")) expect(t.kodeSaatIni, t.segmen).toBe(seed.find((s) => s.kode === t.segmen)!.template);
  });
  it("prioritas TIDAK dibawa (tabel prioritas saat ini tidak diubah)", () => {
    for (const t of TEMPLATE_V3) expect(Object.keys(t)).not.toContain("prioritas");
  });
  it("kode draf unik, awalan D3_, dan tidak bertabrakan dengan kode template saat ini", () => {
    const k = TEMPLATE_V3.map((t) => t.kodeDraf);
    expect(new Set(k).size).toBe(k.length);
    for (const x of k) { expect(x).toMatch(/^D3_[A-Za-z0-9_]+$/); expect(seed.map((s) => s.template)).not.toContain(x); }
  });
  it("semua draf = nonaktif (status draf) dan pilot = V1, V3, G1", () => {
    for (const t of TEMPLATE_V3) expect(t.aktif).toBe(false);
    expect(SEGMEN_PILOT_V3).toEqual(["V1", "V3", "G1"]);
  });
  it("V1 memakai kata lama 'sekitar {tanggal}' (bukan 'sudah lewat' milik V1a): V1 campur lewat dan 0-14 hari", () => {
    const v1 = TEMPLATE_V3.find((t) => t.segmen === "V1")!;
    expect(v1.teks).not.toMatch(/sudah lewat/i);
    expect(v1.teks).toContain("sekitar {tanggal}");
  });
  it("V1b memakai kata V1c v3 (jadwal 15-30 hari lagi)", () => {
    expect(TEMPLATE_V3.find((t) => t.segmen === "V1b")!.teks).toContain("dijadwalkan dokter pada {tanggal}");
  });
});

describe("aturan isi (keputusan Andri 11 dan 18 Des)", () => {
  it("TIDAK ada baris/penutup STOP di draf mana pun, juga tidak di skrip", () => {
    for (const t of [...TEMPLATE_V3, ...DITAHAN_V3.filter((d) => d.teks)]) expect(t.teks as string).not.toMatch(/stop/i);
    for (const t of TEMPLATE_V3) expect(t.catatan ?? "").not.toMatch(/penutup stop/i);
  });
  it("hanya variabel yang tersedia sekarang; tidak satu pun variabel yang ditunda", () => {
    const boleh = new Set(VARIABEL_V3.map((v) => v.v));
    const tunda = DITUNDA_V3.map((d) => d.v);
    for (const t of [...TEMPLATE_V3, ...DITAHAN_V3.filter((d) => d.teks)]) {
      for (const v of variabelDalam(t.teks as string)) { expect(boleh.has(v), `${"kodeDraf" in t ? t.kodeDraf : t.segmen} ${v}`).toBe(true); expect(tunda).not.toContain(v); }
    }
    expect(tunda.slice().sort()).toEqual(["{aturan_stempel}", "{masa_berlaku}", "{nama_cs}", "{opsi_antar}", "{produk_terakhir}", "{promo}"]);
  });
  it("sapaan pembuka 'Halo {sapaan}, kami dari {unit}' + emoji, tanpa 'saya {nama_cs}'", () => {
    for (const t of TEMPLATE_V3) expect(t.teks, t.segmen).toMatch(/^Halo \{sapaan\}, kami dari \{unit\} \p{Extended_Pictographic}/u);
  });
  it("panjang 30-1200 huruf (batas tabel template)", () => {
    for (const t of TEMPLATE_V3) { expect(t.teks.length).toBeGreaterThanOrEqual(30); expect(t.teks.length).toBeLessThanOrEqual(1200); }
  });
  it("G1 tanpa 'Berlaku sampai', G6 tanpa aturan stempel, C1 tanpa produk/antar", () => {
    expect(TEMPLATE_V3.find((t) => t.segmen === "G1")!.teks).not.toMatch(/berlaku sampai/i);
    expect(TEMPLATE_V3.find((t) => t.segmen === "G6")!.teks).not.toMatch(/\(\s*\)|kumpulkan/);
    const c1 = TEMPLATE_V3.find((t) => t.segmen === "C1")!.teks;
    expect(c1).not.toMatch(/antar|produk/i);
  });
  it("kata perkiraan tetap ada pada segmen perkiraan (V3, V2a/b/c)", () => {
    for (const s of ["V3", "V2a", "V2b", "V2c"]) expect(TEMPLATE_V3.find((t) => t.segmen === s)!.teks).toMatch(/Menurut catatan kami/);
  });
  it("C3 tetap mati (tanpa draf), G8 ditahan dengan syarat, L_BARU/L_GROOMING/L_KLINIK pensiun dengan pengganti", () => {
    expect(TEMPLATE_V3.map((t) => t.segmen)).not.toContain("C3");
    expect(TEMPLATE_V3.map((t) => t.segmen)).not.toContain("G8");
    expect(DITAHAN_V3.map((d) => d.segmen).sort()).toEqual(["C3", "G8"]);
    expect(DITAHAN_V3.find((d) => d.segmen === "G8")!.syarat.join(" ")).toMatch(/14 hari/);
    expect(DITAHAN_V3.find((d) => d.segmen === "C3")!.teks).toBeNull();
    expect(PENSIUN_V3).toEqual({ L_BARU: ["C4"], L_GROOMING: ["G5a", "G5b"], L_KLINIK: ["V1", "V1b"] });
  });
  it("tiap variabel yang ditunda punya klausa yang dibuang dan alasan", () => {
    for (const d of DITUNDA_V3) { expect(d.alasan.length).toBeGreaterThan(10); expect(d.klausaDibuang.length).toBeGreaterThan(0); }
  });
});

describe("isiNaskahV3: semua draf terisi bersih dengan data lengkap", () => {
  it.each(TEMPLATE_V3.map((t) => [t.segmen, t] as const))("%s", (_s, t) => {
    const r = isiNaskahV3(t.teks, { ...DATA, unit: t.unit === "klinik" ? "Kamo Klinik Hewan Ciawi" : "Kamo Petshop Ciawi" });
    expect(r.kurang).toEqual([]);
    expect(r.asing).toEqual([]);
    expect(r.teks).not.toMatch(/[{}]/);
    expect(r.teks).not.toMatch(/ {2,}| [.,?!]|\(\s*\)|\bundefined\b|\bnull\b/);
    expect(r.teks).toMatch(/^Halo Pak Heri, kami dari Kamo (Klinik Hewan|Petshop) Ciawi /);
  });
  it("contoh nyata: V1b", () => {
    const t = TEMPLATE_V3.find((x) => x.segmen === "V1b")!;
    expect(isiNaskahV3(t.teks, DATA).teks).toBe("Halo Pak Heri, kami dari Kamo Klinik Hewan Ciawi 💉 Vaksin rabies Mochi dijadwalkan dokter pada 12 Januari 2027. Kalau sudah tahu kapan bisa datang, balas saja, nanti kami atur jamnya. Telepon 0251-000111.");
  });
});

describe("isiNaskahV3: data kosong", () => {
  const v1 = TEMPLATE_V3.find((x) => x.segmen === "V1")!;
  it("hewan kosong -> anabulnya; jenis vaksin kosong -> kalimat tetap wajar", () => {
    const r = isiNaskahV3(v1.teks, { ...DATA, hewan: null, jenisVaksin: null });
    expect(r.teks).toContain("vaksin untuk anabulnya sekitar 12 Januari 2027");
    expect(r.kurang).toEqual([]);
  });
  it("telepon cabang kosong -> CS pusat 0811 1034 110", () => {
    expect(isiNaskahV3(v1.teks, { ...DATA, telepon: "  " }).teks).toContain("telepon 0811 1034 110");
    expect(isiNaskahV3(v1.teks, { ...DATA, telepon: null }).teks).toContain("0811 1034 110");
  });
  it("alamat atau tanggal kosong = DITANDAI kurang (pesan tidak boleh dikirim bolong)", () => {
    expect(isiNaskahV3(v1.teks, { ...DATA, alamat: null }).kurang).toEqual(["{alamat}"]);
    expect(isiNaskahV3(v1.teks, { ...DATA, tanggal: null }).kurang).toEqual(["{tanggal}"]);
    const g2 = TEMPLATE_V3.find((x) => x.segmen === "G2")!;
    expect(isiNaskahV3(g2.teks, { ...DATA, sisa: null }).kurang).toEqual(["{sisa}"]);
    const g5 = TEMPLATE_V3.find((x) => x.segmen === "G5a")!;
    expect(isiNaskahV3(g5.teks, { ...DATA, nHari: null }).kurang).toEqual(["{n_hari_teks}"]);
    const v2 = TEMPLATE_V3.find((x) => x.segmen === "V2a")!;
    expect(isiNaskahV3(v2.teks, { ...DATA, bulanTahun: null }).kurang).toEqual(["{bulan_tahun}"]);
  });
  it("variabel kosong di depan tanda baca tidak meninggalkan spasi sebelum titik", () => {
    expect(isiNaskahV3("Halo {sapaan} {jenis_vaksin}. Ya {jenis_vaksin}, ok?", { ...DATA, jenisVaksin: null }).teks).toBe("Halo Pak Heri. Ya, ok?");
  });
  it("variabel asing dilaporkan dan tidak diganti", () => {
    const r = isiNaskahV3("Halo {sapaan}, {nama_cs} {xyz}", DATA);
    expect(r.asing).toEqual(["{nama_cs}", "{xyz}"]);
    expect(r.teks).toContain("{xyz}");
  });
  it("nilai data berisi kurung kurawal tidak ikut dianggap variabel (tidak diganti dua kali)", () => {
    const r = isiNaskahV3("Halo {sapaan} {hewan}", { ...DATA, hewan: "{alamat}" });
    expect(r.teks).toBe("Halo Pak Heri {alamat}");
  });
});

describe("format v3", () => {
  it("tanggalPanjang", () => {
    expect(tanggalPanjang("2027-01-12")).toBe("12 Januari 2027");
    expect(tanggalPanjang("2026-12-03T10:00:00+07:00")).toBe("3 Desember 2026");
    expect(tanggalPanjang("2026-02-30")).toBeNull();
    expect(tanggalPanjang(null)).toBeNull();
    expect(tanggalPanjang("bukan tanggal")).toBeNull();
  });
  it("bulanTahunPanjang menerima MM/YYYY (isi alasan database) dan tanggal ISO", () => {
    expect(bulanTahunPanjang("12/2025")).toBe("Desember 2025");
    expect(bulanTahunPanjang("2025-12-05")).toBe("Desember 2025");
    expect(bulanTahunPanjang("13/2025")).toBeNull();
    expect(bulanTahunPanjang("")).toBeNull();
  });
  it("nHariTeks: minggu di bawah 60 hari, bulan mulai 60 hari", () => {
    expect(nHariTeks(21)).toBe("sekitar 3 minggu");
    expect(nHariTeks(30)).toBe("sekitar 4 minggu");
    expect(nHariTeks(44)).toBe("sekitar 6 minggu");
    expect(nHariTeks(59)).toBe("sekitar 8 minggu");
    expect(nHariTeks(60)).toBe("sekitar 2 bulan");
    expect(nHariTeks(90)).toBe("sekitar 3 bulan");
    expect(nHariTeks(3)).toBe("sekitar 1 minggu");
    expect(nHariTeks(-5)).toBeNull();
    expect(nHariTeks(null)).toBeNull();
    expect(nHariTeks(Number.NaN)).toBeNull();
  });
  it("jenisVaksinRapi membuang kata 'vaksin' di depan (catatan dokter bebas) agar tidak 'vaksin vaksin'", () => {
    expect(jenisVaksinRapi("Vaksin tahunan")).toBe("tahunan");
    expect(jenisVaksinRapi("  rabies ")).toBe("rabies");
    expect(jenisVaksinRapi("vaksin")).toBeNull();
    expect(jenisVaksinRapi("")).toBeNull();
    expect(jenisVaksinRapi(null)).toBeNull();
    expect(jenisVaksinRapi("x".repeat(80))).toBeNull();
    expect(jenisVaksinRapi("{alamat}")).toBeNull();
  });
  it("unitPengirim: Kamo + jenis + kota", () => {
    expect(unitPengirim("Kamo Pets Clinic Ciawi", "klinik")).toBe("Kamo Klinik Hewan Ciawi");
    expect(unitPengirim("Kamo Petshop Cimanggu", "petshop")).toBe("Kamo Petshop Cimanggu");
    expect(unitPengirim("Kamo Pets Clinic Ciawi", "petshop")).toBe("Kamo Petshop Ciawi");
    expect(unitPengirim("Kamo Petshop TKI/Kopo", "petshop")).toBe("Kamo Petshop TKI/Kopo");
    expect(unitPengirim("Hpy Pets Clinic Pejuang", "klinik")).toBe("Kamo Klinik Hewan Pejuang");
    expect(unitPengirim("Office", "klinik")).toBe("Kamo Klinik Hewan Office");
    expect(unitPengirim("", "klinik")).toBe("Kamo");
    expect(unitPengirim(null, "petshop")).toBe("Kamo");
  });
});

describe("variabelDalam", () => {
  it("mengurutkan unik sesuai kemunculan", () => { expect(variabelDalam("{a} {b} {a}")).toEqual(["{a}", "{b}"]); });
});

describe("SKRIP_BALASAN (tampil di kartu; bukan kirim otomatis)", () => {
  it("6 skrip, tanpa kata STOP sebagai penutup pesan pertama", () => {
    expect(SKRIP_BALASAN).toHaveLength(6);
    expect(SKRIP_BALASAN.map((s) => s.kunci)).toEqual(["mau", "nanti", "tempat_lain", "stop", "harga", "komplain"]);
  });
  it("hanya hasil Catat hasil yang sudah ada di sistem yang disarankan", () => {
    const ok = ["tertarik", "janji_datang", "nanti", "tidak_berminat", "nomor_salah", "stop", "terkirim", "tidak_dibalas"];
    for (const s of SKRIP_BALASAN) if (s.hasil) expect(ok).toContain(s.hasil);
  });
  it("skrip STOP: balasan sopan dan diarahkan ke Catat hasil STOP", () => {
    const s = SKRIP_BALASAN.find((x) => x.kunci === "stop")!;
    expect(s.hasil).toBe("stop");
    expect(s.balasan).toContain("tidak akan mengirim pengingat lagi");
  });
});
