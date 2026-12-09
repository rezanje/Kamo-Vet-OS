import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HASIL_KONTAK, LABEL_HUBUNGI_NONAKTIF, VARIABEL_NASKAH, adalahUuid, amankanSelCsv, argumenKerja, bacaFilterKerja, hubungiNonaktif, pesanGalat, queryKerja, ringkasAlasan, tautanWa } from "../followup-pipeline";
import { isiNaskah, pesanWhatsapp, type NaskahLama } from "../marketing-followup";

const migrasi = readFileSync(join(__dirname, "../../../supabase/migrations/20261225700000_followup_pipeline.sql"), "utf8");
const U = "b0000000-0000-4000-8000-000000000002";

describe("pesanGalat", () => {
  it("membuang kode FU_* dan menampilkan kalimat database", () => {
    expect(pesanGalat({ message: "FU_JEDA: pelanggan ini baru dihubungi 2 hari lalu (jeda minimal 7 hari)", code: "P0001" })).toBe("pelanggan ini baru dihubungi 2 hari lalu (jeda minimal 7 hari)");
  });
  it("galat tak dikenal tidak membocorkan detail teknis", () => {
    const p = pesanGalat({ message: 'relation "followup_kasus" does not exist at line 4', code: "XX000" });
    expect(p).not.toMatch(/relation|followup_kasus|line 4/);
    expect(pesanGalat({ message: "x", code: "42501" })).toMatch(/tidak berhak/);
  });
});

describe("saringan daftar kerja", () => {
  it("nilai liar dibuang ke bawaan", () => {
    const f = bacaFilterKerja({ cabang: "bukan-uuid", segmen: "G1; drop", status: "hapus", kontrol: "x", hal: "-3", saya: "ya" });
    expect(f).toEqual({ cabang: "", segmen: "", status: "aktif", saya: false, kontrol: "tanpa", hal: 1 });
  });
  it("nilai sah dipakai dan kembali menjadi argumen RPC + URL", () => {
    const f = bacaFilterKerja({ cabang: U, segmen: "G5a", status: "Dihubungi", saya: "1", kontrol: "saja", hal: "3" });
    expect(argumenKerja(f)).toEqual({ p_cabang: U, p_segmen: "G5a", p_status: "Dihubungi", p_saya: true, p_kontrol: "saja", p_halaman: 3, p_per: 50 });
    expect(queryKerja(f)).toContain("cabang=" + U);
    expect(bacaFilterKerja({ hal: "10001" }).hal).toBe(1);
  });
  it("uuid", () => { expect(adalahUuid(U)).toBe(true); expect(adalahUuid("x")).toBe(false); expect(adalahUuid(null)).toBe(false); });
});

describe("jalur manual dan tombol Hubungi", () => {
  it("Hubungi nonaktif selama pengirim belum aktif dengan label yang jelas", () => {
    expect(hubungiNonaktif(false)).toBe(true);
    expect(hubungiNonaktif(true)).toBe(false);
    expect(LABEL_HUBUNGI_NONAKTIF).toBe("Pengiriman WhatsApp belum aktif");
  });
  it("tautan wa.me: nomor 62 sah, pesan di-encode penuh, nomor buruk = null", () => {
    expect(tautanWa("0812-3456-7890", "Halo & salam? #1")).toBe("https://wa.me/6281234567890?text=Halo%20%26%20salam%3F%20%231");
    expect(tautanWa("123", "x")).toBeNull();
    expect(tautanWa(null, "x")).toBeNull();
  });
  it("hasil kontak: balasan pelanggan vs kontak petugas sesuai aturan database", () => {
    expect(HASIL_KONTAK.filter((h) => h.jenis === "kontak").map((h) => h.id)).toEqual(["terkirim", "tidak_dibalas"]);
    expect(HASIL_KONTAK.some((h) => h.id === "stop")).toBe(true);
  });
});

describe("daftar variabel naskah = daftar database", () => {
  it("sama persis dengan variabel yang diterima followup_template_simpan", () => {
    const m = /v_ok text\[\] := array\[([^\]]+)\]/.exec(migrasi.slice(migrasi.indexOf("create function public.followup_template_simpan")));
    const db = [...m![1].matchAll(/'(\{[a-z_]+\})'/g)].map((x) => x[1]);
    expect(VARIABEL_NASKAH.map((v) => v.v)).toEqual(db);
  });
});

describe("ringkasAlasan", () => {
  it("merangkum alasan dari JSON database dan menandai perkiraan", () => {
    expect(ringkasAlasan({ stempel: 5, sisa: 1 }, false)).toBe("stempel 5, sisa 1");
    expect(ringkasAlasan({ n_hari: 41 }, true)).toBe("41 hari sejak terakhir · perkiraan");
    expect(ringkasAlasan(null, false)).toBe("");
  });
});

describe("CSV aman rumus", () => {
  it("awalan = + - @ diberi tanda kutip", () => { expect(amankanSelCsv("=1+1")).toBe("'=1+1"); expect(amankanSelCsv("Rina")).toBe("Rina"); expect(amankanSelCsv(null)).toBe(""); });
});

describe("tombol WhatsApp halaman lama memakai naskah template (dengan cadangan teks lama)", () => {
  const ctx = { pemilik: "WULAN JULIANA", hewan: ["DOBY"], klinik: "Kamo Pets Clinic Ciawi" };
  const naskah: NaskahLama = {
    grooming: "Halo Kak {nama}, kami dari {cabang} 🛁 {nama_hewan} sudah waktunya grooming lagi. Kami di {alamat}. Telepon {telepon}. Balas STOP bila tidak ingin menerima pesan.",
    followup_klinik: "Halo Kak {nama}, jadwal tindak lanjut {nama_hewan} sekitar {tanggal}. {promo} Balas STOP bila tidak ingin menerima pesan.",
    promo: null, cabang: { c1: { nama: "Kamo Pets Clinic Ciawi", alamat: "Jl. Raya Ciawi No. 1", telepon: "0251-111" } },
  };
  it("pakai template terisi: nama cabang, alamat dan telepon dari cabang, tanpa 'Kamo Pets' generik", () => {
    const t = pesanWhatsapp("grooming", { ...ctx, naskah });
    expect(t).toBe("Halo Kak WULAN JULIANA, kami dari Kamo Pets Clinic Ciawi 🛁 DOBY sudah waktunya grooming lagi. Kami di Jl. Raya Ciawi No. 1. Telepon 0251-111. Balas STOP bila tidak ingin menerima pesan.");
    expect(t).not.toContain("ini dari Kamo Pets.");
  });
  it("template kosong, null atau tanpa naskah: teks bawaan LAMA persis (perilaku lama tidak rusak)", () => {
    const lama = "Halo Kak WULAN JULIANA, ini dari Kamo Pets. DOBY sudah waktunya grooming lagi. Mau kami jadwalkan? Terima kasih. — Kamo Pets Clinic Ciawi";
    expect(pesanWhatsapp("grooming", ctx)).toBe(lama);
    expect(pesanWhatsapp("grooming", { ...ctx, naskah: null })).toBe(lama);
    expect(pesanWhatsapp("grooming", { ...ctx, naskah: { grooming: "   " } })).toBe(lama);
    expect(pesanWhatsapp("grooming", { ...ctx, naskah: { lama_tidak_balik: "x" } })).toBe(lama);
  });
  it("{promo} kosong tidak meninggalkan spasi ganda; tanpa tanggal tidak menulis 'sekitar -'", () => {
    const t = pesanWhatsapp("hari_ini", { ...ctx, naskah });
    expect(t).not.toMatch(/ {2}/); expect(t).not.toContain("sekitar -"); expect(t).not.toContain("{");
    expect(t).toContain("dalam waktu dekat");
    expect(pesanWhatsapp("hari_ini", { ...ctx, naskah: { ...naskah, promo: "Diskon 10% hari ini." }, tanggal: "12-12-2026" })).toContain("sekitar 12-12-2026. Diskon 10% hari ini.");
  });
  it("variabel kosong diganti kata netral, nama mengandung baris baru dirapikan", () => {
    expect(isiNaskah("Halo Kak {nama}, {nama_hewan} di {cabang}, {alamat}, {telepon}", { nama: "  \n ", hewan: "", cabang: null, alamat: null, telepon: null, promo: null })).toBe("Halo Kak Kakak, anabulnya di kami, cabang kami, kami");
    expect(isiNaskah("Halo {nama}", { nama: "Rina\nSari", hewan: "x", cabang: null, alamat: null, telepon: null, promo: null })).toBe("Halo Rina Sari");
  });
});
