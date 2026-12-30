import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALASAN_TUTUP, FILTER_STATUS, HASIL_KONTAK, LABEL_HUBUNGI_NONAKTIF, VARIABEL_NASKAH, adalahAlasanTutup, adalahUuid, amankanSelCsv, argumenKerja, bacaFilterKerja, hubungiNonaktif, kodeGalat, pesanGalat, queryKerja, ringkasAlasan, tautanWa } from "../followup-pipeline";
import { isiNaskah, pesanWhatsapp, type NaskahLama } from "../marketing-followup";

const migrasi = readFileSync(join(__dirname, "../../../supabase/migrations/20261225700000_followup_pipeline.sql"), "utf8");
const U = "b0000000-0000-4000-8000-000000000002";

describe("pesanGalat", () => {
  it("kode FU_* tidak pernah tampil; JEDA memakai kalimat ramah dengan tanggal dari database", () => {
    const p = pesanGalat({ message: "FU_JEDA: Pelanggan ini sudah dihubungi 05-12-2026 10:00. Jeda minimal 7 hari antar kontak.", code: "P0001" });
    expect(p).toBe("Pelanggan ini sudah dihubungi pada 05-12-2026 10:00. Tunggu minimal 7 hari sejak kontak terakhir sebelum menghubungi lagi.");
    expect(pesanGalat({ message: "FU_JEDA: format lain", code: "P0001" })).toBe("Pelanggan ini baru saja dihubungi. Jeda antar kontak belum lewat, coba lagi nanti.");
  });
  it("galat tak dikenal tidak membocorkan detail teknis", () => {
    const p = pesanGalat({ message: 'relation "followup_kasus" does not exist at line 4', code: "XX000" });
    expect(p).not.toMatch(/relation|followup_kasus|line 4/);
    expect(pesanGalat({ message: "x", code: "42501" })).toMatch(/tidak berhak/);
    expect(pesanGalat({ message: "FU_BARU_TAK_DIKENAL: sesuatu", code: "P0001" })).toBe("Belum bisa diproses. Muat ulang halaman lalu coba lagi.");
  });
  it("FU_BALASAN: arahan jelas, tanpa kode", () => {
    expect(pesanGalat({ message: "FU_BALASAN: belum ada kontak yang dibalas; catat sebagai kontak", code: "P0001" }))
      .toBe('Catat dulu bahwa pesan sudah dikirim (pilih "Pesan sudah saya kirim"), lalu catat balasan pelanggan.');
  });
  it("tabel pemetaan: setiap kode FU_* yang bisa muncul di layar punya kalimat ramah (tanpa kode, tanpa istilah database)", () => {
    const kodeDiMigrasi = [...new Set([...migrasi.matchAll(/raise exception '(FU_[A-Z0-9_]+)\b/g)].map((m) => m[1]))].filter((k) => k !== "FU_CHECK" && k !== "FU_PRECONDITION");
    const kodeDariFuCek = [...new Set([...migrasi.matchAll(/'kode', '(FU_[A-Z0-9_]+)'/g)].map((m) => m[1]))];
    const semua = [...new Set([...kodeDiMigrasi, ...kodeDariFuCek, "FU_JAM", "FU_MAKS_30_HARI"])];
    expect(semua.length).toBeGreaterThan(15);
    const umum = "Belum bisa diproses. Muat ulang halaman lalu coba lagi.";
    for (const k of semua) {
      const p = pesanGalat({ message: `${k}: pesan mentah database`, code: "P0001" });
      expect(p, k).not.toMatch(/FU_|[a-z]+_[a-z]+/);
      expect(p, k).not.toMatch(/pesan mentah/);
      expect(p, k).toMatch(/^[A-Z]/);
      if (k !== "FU_PARAM") expect(p, k).not.toBe(umum);
      expect(kodeGalat({ message: `${k}: x`, code: "P0001" }), k).toBe(k);
    }
  });
  it("tujuh kode utama di form Catat hasil", () => {
    const e = (message: string, code = "P0001") => pesanGalat({ message, code });
    expect(e("FU_MAKS_30_HARI: Pelanggan ini sudah dihubungi 3 kali dalam 30 hari (batas 3).")).toBe("Pelanggan ini sudah dihubungi 3 kali dalam 30 hari (batas 3). Tunggu sampai kontak paling lama lewat 30 hari.");
    expect(e("FU_JAM: Pengiriman otomatis hanya jam 09:00-19:00 WIB.")).toBe("Di luar jam kirim (09:00-19:00 WIB). Coba lagi pada jam kerja.");
    expect(e("FU_JANJI: tanggal janji datang wajib diisi dan tidak boleh sudah lewat")).toBe("Isi tanggal janji datang (hari ini atau sesudahnya).");
    expect(e("FU_PARAM: hasil tidak dikenal")).toBe("Isian belum sesuai. Periksa lagi isiannya, lalu coba lagi.");
    expect(e("FU_AKSES_CABANG: hanya petugas yang ditugaskan di cabangnya (atau Owner/Admin Umum) yang bisa mencatat kontak kasus ini", "42501")).toBe("Kasus ini hanya bisa dibuka atau dicatat oleh petugas yang ditugaskan di cabangnya (atau Owner/Admin Umum).");
    expect(e("FU_KONTROL: Pelanggan ini kelompok kontrol pengukuran: tidak boleh dihubungi selama pilot.")).toBe("Pelanggan ini masuk kelompok pembanding (kontrol) selama pilot, jadi belum boleh dihubungi.");
    expect(e("FU_NASKAH: naskah 30 sampai 1200 huruf")).toBe("Naskah 30 sampai 1200 huruf");
  });
  it("naskah ditolak database: kalimat umum tidak lagi menyebut baris STOP", () => {
    expect(pesanGalat({ message: "FU_NASKAH: bentuk lain yang tidak dikenal", code: "P0001" })).toBe("Naskah belum memenuhi syarat. Periksa panjang naskah dan variabel.");
    expect(pesanGalat({ message: "FU_NASKAH: bentuk lain yang tidak dikenal", code: "P0001" })).not.toMatch(/STOP/);
  });
  it("kunci kembar (klik ganda serentak) ditampilkan sebagai sudah tercatat, bukan galat teknis", () => {
    const p = pesanGalat({ message: 'duplicate key value violates unique constraint "followup_kontak_request_key_key"', code: "23505" });
    expect(p).toMatch(/sudah tercatat/i); expect(p).not.toMatch(/duplicate|constraint|followup_kontak/);
  });
});

describe("saringan daftar kerja", () => {
  it("nilai liar dibuang ke bawaan", () => {
    const f = bacaFilterKerja({ cabang: "bukan-uuid", segmen: "G1; drop", status: "hapus", kontrol: "x", hal: "-3", saya: "ya" });
    expect(f).toEqual({ cabang: "", segmen: "", status: "perlu", saya: false, kontrol: "tanpa", hal: 1 });
  });
  it("nilai sah dipakai dan kembali menjadi argumen RPC + URL", () => {
    const f = bacaFilterKerja({ cabang: U, segmen: "G5a", status: "Dihubungi", saya: "1", kontrol: "saja", hal: "3" });
    expect(argumenKerja(f)).toEqual({ p_cabang: U, p_segmen: "G5a", p_status: "Dihubungi", p_saya: true, p_kontrol: "saja", p_halaman: 3, p_per: 50 });
    expect(queryKerja(f)).toContain("cabang=" + U);
    expect(bacaFilterKerja({ hal: "10001" }).hal).toBe(1);
  });
  it("tab bawaan = Perlu dikerjakan; Sedang menunggu dan Semua yang masih terbuka sah; tautan lama status=aktif tetap bekerja", () => {
    expect(bacaFilterKerja({}).status).toBe("perlu");
    expect(bacaFilterKerja({ status: "menunggu" }).status).toBe("menunggu");
    expect(bacaFilterKerja({ status: "aktif" }).status).toBe("aktif");
    expect(bacaFilterKerja({ status: ["menunggu", "perlu"] }).status).toBe("menunggu");
    expect(argumenKerja(bacaFilterKerja({ status: "menunggu" })).p_status).toBe("menunggu");
    expect(argumenKerja(bacaFilterKerja({})).p_status).toBe("perlu");
    expect(FILTER_STATUS.slice(0, 3).map((s) => [s.id, s.label])).toEqual([["perlu", "Perlu dikerjakan"], ["menunggu", "Sedang menunggu"], ["aktif", "Semua yang masih terbuka"]]);
  });
  it("URL: tab bawaan tidak dicantumkan; tab lain dicantumkan; saringan lain ikut", () => {
    expect(queryKerja(bacaFilterKerja({}))).toBe("");
    expect(queryKerja(bacaFilterKerja({ status: "menunggu", cabang: U, saya: "1" }))).toBe("?cabang=" + U + "&status=menunggu&saya=1");
    expect(queryKerja(bacaFilterKerja({ status: "menunggu" }), { status: "perlu" })).toBe("?status=perlu");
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

describe("alasan tutup kasus", () => {
  it("lima alasan, kodenya persis yang dikenal followup_tutup_kasus di migrasi (tidak ada yang tertinggal atau berlebih)", () => {
    const sql = readFileSync(join(__dirname, "../../../supabase/migrations/20261226300000_followup_daftar_bersih.sql"), "utf8");
    const daftar = /p_alasan not in \(([^)]*)\) then raise exception 'FU_PARAM: alasan penutupan tidak dikenal'/.exec(sql);
    expect(daftar).not.toBeNull();
    const kode = [...daftar![1].matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect(ALASAN_TUTUP.map((a) => a.id).sort()).toEqual(kode);
    expect(ALASAN_TUTUP.map((a) => a.id)).toEqual(["sudah_datang", "tidak_berminat", "nomor_salah", "sudah_ditangani", "lainnya"]);
  });
  it("adalahAlasanTutup menolak nilai liar", () => {
    expect(adalahAlasanTutup("sudah_datang")).toBe(true);
    for (const v of ["", "stop", "Sudah_datang", null, undefined, 1, "lainnya "]) expect(adalahAlasanTutup(v)).toBe(false);
  });
});
