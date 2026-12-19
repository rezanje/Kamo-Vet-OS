// Template Pesan Pipeline v3 (brief Marketing + keputusan Andri 18 Des 2026). Bagian MURNI (tanpa database); tidak mengirim apa pun dan tidak mengubah naskah yang sedang berjalan.
// Semua draf di sini NONAKTIF: naskah yang dipakai kartu tetap dari tabel followup_template sampai Andri memberi go per segmen.
// Keputusan Andri yang dipegang file ini:
//  - 11 Des: naskah TANPA baris "balas STOP" (penutup STOP di Excel v3 ditolak).
//  - 18 Des: segmen V1 dan V1b SAAT INI tetap (tanpa pecahan V1a/V1b/V1c); urutan prioritas SAAT INI tetap (tidak dibawa ke sini); hanya variabel yang tersedia sekarang.
//  - 18 Des: variabel dengan celah data/keputusan DITUNDA (lihat DITUNDA_V3): kalimatnya ditulis tanpa bagian itu, bukan dibiarkan bolong.

export type JenisUnit = "klinik" | "petshop";
export type StatusVariabel = "siap" | "ditunda";
export type DefVariabel = { v: string; arti: string; status: StatusVariabel; sumber: string; kosong: "wajib" | "pengganti"; pengganti?: string };

export const TELEPON_PUSAT = "0811 1034 110";

/** Variabel yang BOLEH dipakai naskah v3 sekarang. */
export const VARIABEL_V3: readonly DefVariabel[] = [
  { v: "{sapaan}", arti: "Sapaan ke pemilik (Pak Heri, Bu Sari, Kak Budi, Kak)", status: "siap", sumber: "customers.name dibersihkan fungsi sapaan (19 contoh Uji nama)", kosong: "pengganti", pengganti: "Kak" },
  { v: "{unit}", arti: "Pengirim lengkap: Kamo Klinik Hewan / Kamo Petshop + cabang", status: "siap", sumber: "branches.name + jenis segmen (klinik atau petshop)", kosong: "pengganti", pengganti: "Kamo" },
  { v: "{cabang}", arti: "Nama cabang", status: "siap", sumber: "branches.name", kosong: "pengganti", pengganti: "kami" },
  { v: "{hewan}", arti: "Nama hewan", status: "siap", sumber: "followup_kasus.hewan (pets.name)", kosong: "pengganti", pengganti: "anabulnya" },
  { v: "{alamat}", arti: "Alamat cabang", status: "siap", sumber: "branches.alamat (terisi di cabang pilot; kosong di Loji, Office, DC, B2C)", kosong: "wajib" },
  { v: "{telepon}", arti: "Telepon cabang", status: "siap", sumber: "branches.telepon", kosong: "pengganti", pengganti: TELEPON_PUSAT },
  { v: "{tanggal}", arti: "Tanggal jadwal vaksin dari dokter (12 Januari 2027)", status: "siap", sumber: "followup_kasus.alasan.tanggal / jatuh_tempo", kosong: "wajib" },
  { v: "{bulan_tahun}", arti: "Bulan dan tahun vaksin terakhir (Desember 2025)", status: "siap", sumber: "followup_kasus.alasan.bulan_tahun", kosong: "wajib" },
  { v: "{jenis_vaksin}", arti: "Jenis vaksin dari catatan pengingat dokter (kosong = bagian ini dilewati)", status: "siap", sumber: "follow_ups.catatan (teks bebas dokter, dibersihkan jenisVaksinRapi)", kosong: "pengganti", pengganti: "" },
  { v: "{sisa}", arti: "Sisa stempel menuju grooming gratis (angka)", status: "siap", sumber: "followup_kasus.alasan.sisa", kosong: "wajib" },
  { v: "{n_hari_teks}", arti: "Lama sejak grooming terakhir (sekitar 3 minggu / sekitar 2 bulan)", status: "siap", sumber: "followup_kasus.alasan.n_hari", kosong: "wajib" },
];

export type VariabelDitunda = { v: string; alasan: string; klausaDibuang: string[]; butuh: "data" | "keputusan" | "data dan keputusan" };
/** Variabel v3 yang DITUNDA (keputusan Andri 18 Des). Catatan ini = daftar untuk ditambahkan kembali kalau datanya sudah ada. */
export const DITUNDA_V3: readonly VariabelDitunda[] = [
  { v: "{nama_cs}", butuh: "keputusan", alasan: "Nama CS pengirim belum ditetapkan: akun login memuat nama lengkap, bukan nama panggilan, dan pesan disalin dari akun lain.", klausaDibuang: ["semua segmen: 'saya {nama_cs}' di sapaan pembuka (jadi 'Halo {sapaan}, kami dari {unit}')"] },
  { v: "{masa_berlaku}", butuh: "keputusan", alasan: "Aturan tanggal berlaku grooming gratis untuk pemilik yang belum punya voucher belum dikonfirmasi (kartu 180 hari, voucher LYL- punya tanggal sendiri).", klausaDibuang: ["G1: kalimat 'Berlaku sampai {masa_berlaku}.'"] },
  { v: "{aturan_stempel}", butuh: "keputusan", alasan: "Kalimat aturan stempel resmi belum dikonfirmasi Andri (banner tertulis 5x grooming).", klausaDibuang: ["G6: tanda kurung '({aturan_stempel})' (kalimat 'kartu stempel yang bisa ditukar grooming gratis' sudah ada di naskah saat ini dan dipertahankan)"] },
  { v: "{produk_terakhir}", butuh: "data dan keputusan", alasan: "Produk dari struk terakhir ada di sale_items, tetapi aturan memilih satu produk (terbesar? hanya pakan?) belum diputuskan.", klausaDibuang: ["C1: 'Kalau {produk_terakhir} mau disiapkan dulu' (diganti 'Kalau mau disiapkan stoknya dulu')"] },
  { v: "{opsi_antar}", butuh: "data dan keputusan", alasan: "Belum ada kolom 'cabang melayani antar'; cabang yang antar belum ditetapkan.", klausaDibuang: ["C1: ' atau kami antar' di akhir kalimat"] },
  { v: "{promo}", butuh: "keputusan", alasan: "Aturan promo_teks di database masih kosong, jadi kalimat promo tidak boleh muncul.", klausaDibuang: ["G5a dan G5b: kalimat promo cabang"] },
];

export type TemplateV3 = { segmen: string; kodeSaatIni: string; kodeDraf: string; unit: JenisUnit; judul: string; teks: string; catatan: string | null; aktif: false };
const T = (segmen: string, kodeSaatIni: string, unit: JenisUnit, judul: string, isi: string, emoji: string, catatan: string | null = null): TemplateV3 => ({
  segmen, kodeSaatIni, kodeDraf: `D3_${segmen}`, unit, judul, teks: `Halo {sapaan}, kami dari {unit} ${emoji} ${isi}`, catatan, aktif: false,
});

/** Draf naskah per segmen SAAT INI. Satu kode draf per segmen (G2 dan G3 sama teksnya tetapi kodenya dipisah agar hasil bisa dibandingkan). */
export const TEMPLATE_V3: readonly TemplateV3[] = [
  T("G1", "G1", "petshop", "Berhak grooming gratis", "Stempel grooming {hewan} sudah penuh, jadi ada 1x grooming GRATIS. Mau kami bantu pilih jadwalnya? Balas saja hari dan jam yang cocok, atau datang ke {alamat} (telepon {telepon}).", "🐾",
    "Stempel dicek manual sebelum kirim; hanya cabang yang menjalankan program stempel. Tanggal 12 Des 2026 tidak menghitung stempel: jangan menjanjikan gratis tanpa cek program. Tanpa kalimat masa berlaku (ditunda)."),
  T("V1", "V1", "klinik", "Jadwal vaksin dari dokter (lewat atau 14 hari)", "Dokter menjadwalkan vaksin {jenis_vaksin} untuk {hewan} sekitar {tanggal}. Mau kami bantu booking jam datangnya? Kami di {alamat}, telepon {telepon}.", "💉",
    "Kata lama dipertahankan (keputusan Andri 18 Des): V1 mencakup jadwal yang sudah lewat DAN 0-14 hari lagi, jadi 'sudah lewat' (V1a) tidak benar untuk jadwal yang belum tiba."),
  T("V3", "V3", "klinik", "Vaksin lanjutan (perkiraan)", "Menurut catatan kami, {hewan} vaksin pertama sekitar {bulan_tahun}. Vaksin lanjutan perlu dijadwalkan sesuai arahan dokter. Mau kami bantu booking? (Kalau sudah vaksin lanjutan di tempat lain, abaikan saja ya.) Telepon {telepon}.", "💉",
    "Data perkiraan. Jangan menyebut jumlah minggu sebelum dokter menetapkan aturan interval. Segmen mati selama interval belum ditetapkan."),
  T("V2a", "V2", "klinik", "Booster vaksin jatuh tempo (perkiraan)", "Menurut catatan kami, {hewan} terakhir vaksin sekitar {bulan_tahun}, jadi mungkin sudah waktunya booster. Mau kami jadwalkan? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}.", "💉",
    "Data perkiraan; pakai kata menurut catatan dan mungkin. Segmen mati selama interval booster belum ditetapkan."),
  T("G2", "G2G3", "petshop", "Stempel hampir penuh (tinggal 1)", "Stempel grooming {hewan} tinggal {sisa}x lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? Balas saja hari dan jam yang cocok. Kami di {alamat}, telepon {telepon}.", "🐾", "Pakai kata stempel; jangan janjikan diskon lain."),
  T("G3", "G2G3", "petshop", "Stempel hampir penuh (tinggal 2)", "Stempel grooming {hewan} tinggal {sisa}x lagi untuk dapat grooming gratis. Mau kami jadwalkan grooming berikutnya? Balas saja hari dan jam yang cocok. Kami di {alamat}, telepon {telepon}.", "🐾", "Teks sama dengan G2; kode dipisah agar hasil bisa dibandingkan."),
  T("V1b", "V1", "klinik", "Jadwal vaksin dari dokter (15-30 hari lagi)", "Vaksin {jenis_vaksin} {hewan} dijadwalkan dokter pada {tanggal}. Kalau sudah tahu kapan bisa datang, balas saja, nanti kami atur jamnya. Telepon {telepon}.", "💉",
    "Memakai kata V1c v3 (15-30 hari lagi) = segmen V1b saat ini. Segmen ini sekarang berbagi naskah V1 dengan V1; draf ini memisahkannya."),
  T("G5a", "G5", "petshop", "Grooming rutin telat 30-44 hari", "Terakhir {hewan} grooming {n_hari_teks} lalu, sudah waktunya dirapikan lagi. Mau kami carikan jadwalnya? Kami di {alamat}, telepon {telepon}.", "🛁",
    "Tanpa kalimat promo (aturan promo_teks kosong). Ambang telat kucing dan anjing belum dibedakan."),
  T("G4", "G4", "petshop", "Kartu stempel berjalan (tinggal 3)", "Kartu stempel grooming {hewan} sudah jalan, tinggal {sisa}x lagi menuju grooming gratis. Mau kami bantu atur jadwal berikutnya? Telepon {telepon}.", "🐾"),
  T("V2b", "V2", "klinik", "Booster vaksin sebentar lagi (perkiraan)", "Menurut catatan kami, {hewan} terakhir vaksin sekitar {bulan_tahun}, jadi booster tahunannya sepertinya sebentar lagi. Mau kami catat jadwalnya dari sekarang? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}.", "💉",
    "Data perkiraan. Jangan bilang sudah waktunya. Segmen mati selama interval booster belum ditetapkan."),
  T("G5b", "G5", "petshop", "Grooming rutin telat 45 hari atau lebih", "Sudah {n_hari_teks} sejak grooming terakhir {hewan}. Biar bulunya tetap bersih dan nyaman, mau kami carikan jadwal minggu ini? Kami di {alamat}, telepon {telepon}.", "🛁",
    "Tanpa kalimat promo (aturan promo_teks kosong). Ambang telat kucing dan anjing belum dibedakan."),
  T("V2c", "V2", "klinik", "Booster vaksin lewat (perkiraan)", "Menurut catatan kami, {hewan} terakhir vaksin sekitar {bulan_tahun}, jadi booster tahunannya mungkin sudah lewat sebulan lebih. Mau kami jadwalkan minggu ini? (Kalau sudah vaksin di tempat lain, abaikan saja ya.) Telepon {telepon}.", "💉",
    "Data perkiraan. Booster lewat lebih dari 60 hari bukan segmen ini."),
  T("C4", "C4", "petshop", "Terima kasih pembeli baru", "Terima kasih sudah belanja belum lama ini. Bagaimana, cocok untuk {hewan}? Kalau mau ganti ukuran atau ada yang dicari, balas saja, kami cek stoknya. Telepon {telepon}.", "🙏",
    "Aturan kirim SAAT INI tetap 14-45 hari setelah transaksi pertama; catatan Excel '3 sampai 7 hari' tidak dipakai (itu perubahan aturan, bukan naskah)."),
  T("C1", "C1", "petshop", "Langganan berhenti: tanya kabar", "Sudah beberapa minggu belum mampir ya. Semoga {hewan} sehat dan makannya lahap. Kalau mau disiapkan stoknya dulu, kabari saja, bisa diambil di {alamat}.", "😊",
    "Tanpa nama produk terakhir dan tanpa opsi antar (ditunda)."),
  T("G6", "G6", "petshop", "Kenalkan grooming (pembeli petshop)", "Terima kasih sudah sering belanja di sini. Kami juga melayani grooming, dan ada kartu stempel yang bisa ditukar grooming gratis. Anabulnya kucing atau anjing, Kak? Nanti kami bantu atur jadwal pertamanya. Telepon {telepon}.", "🙏",
    "Tidak memakai {hewan}: data hewan pembeli petshop biasanya kosong. Hanya cabang yang punya layanan grooming. Tanpa kalimat aturan stempel (ditunda)."),
  // Halaman lama CRM > Follow up pelanggan: naskahnya dirender di sisi halaman lama, yang belum mengenal variabel v3. L_LAMA saat ini TETAP dipakai; draf ini hanya disimpan.
  { segmen: "L_LAMA", kodeSaatIni: "L_LAMA", kodeDraf: "D3_L_LAMA", unit: "klinik", judul: "Pasien lama tidak balik", aktif: false,
    teks: "Halo {sapaan}, kami dari {unit} 🐾 Sudah lama kami tidak bertemu {hewan}, apa kabarnya? Kalau perlu cek kesehatan, vaksin, atau grooming, kami siap bantu. Mau kami bantu atur jadwal? Telepon {telepon}.",
    catatan: "L_LAMA saat ini TETAP. Batas hari 'lama tidak balik' belum ditetapkan Andri. Unit (klinik/petshop) mengikuti kunjungan terakhir: halaman lama belum punya data itu." },
];

/** Segmen pilot gelombang pertama (cabang pilot: Cimanggu + Ciawi). */
export const SEGMEN_PILOT_V3 = ["V1", "V3", "G1"] as const;

export type Ditahan = { segmen: string; syarat: string[]; teks: string | null };
export const DITAHAN_V3: readonly Ditahan[] = [
  { segmen: "C3", teks: null, syarat: ["Tetap MATI: syarat dan manfaat Feeder Club belum ditetapkan, jadi tidak ada pesan.", "Saat program siap, naskah tidak boleh berisi kalimat 'kami lihat Kakak sering membeli dalam jumlah besar'."] },
  { segmen: "G8", teks: "Halo {sapaan}, kami dari {unit} 🐾 Kalau {hewan} sudah sehat dan nyaman, grooming bisa sekalian saat kontrol atau vaksin berikutnya. Mau diatur jadwalnya? Telepon {telepon}.",
    syarat: ["Tetap DITAHAN sampai Andri/dokter menyetujui.", "Kirim hanya bila kunjungan terakhir BUKAN rawat inap atau tindakan dalam 14 hari terakhir.", "Hanya untuk hewan yang masih aktif (bukan meninggal)."] },
];
/** Naskah halaman lama yang dipensiunkan beserta penggantinya (hanya dicatat; tidak ada yang dimatikan oleh kode ini). */
export const PENSIUN_V3: Record<string, string[]> = { L_BARU: ["C4"], L_GROOMING: ["G5a", "G5b"], L_KLINIK: ["V1", "V1b"] };

// ───────────────────────────── format ─────────────────────────────
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

function tanggalWib(v: string): { y: number; m: number; d: number } | null {
  const polos = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  let y: number, m: number, d: number;
  if (polos) { y = +polos[1]; m = +polos[2]; d = +polos[3]; }
  else {
    const t = new Date(v);
    if (!/^\d{4}-\d{2}-\d{2}T/.test(v) || Number.isNaN(t.getTime())) return null;
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(t).split("-").map(Number);
    [y, m, d] = p;
  }
  const u = new Date(Date.UTC(y, m - 1, d));
  return u.getUTCFullYear() === y && u.getUTCMonth() === m - 1 && u.getUTCDate() === d ? { y, m, d } : null;
}
/** 2027-01-12 -> "12 Januari 2027". null bila bukan tanggal sah. */
export function tanggalPanjang(v: string | null | undefined): string | null {
  const t = v ? tanggalWib(v) : null;
  return t ? `${t.d} ${BULAN[t.m - 1]} ${t.y}` : null;
}
/** "12/2025" (isi alasan database) atau tanggal ISO -> "Desember 2025". */
export function bulanTahunPanjang(v: string | null | undefined): string | null {
  if (!v) return null;
  const mm = /^(\d{2})\/(\d{4})$/.exec(v);
  if (mm) { const b = +mm[1]; return b >= 1 && b <= 12 ? `${BULAN[b - 1]} ${mm[2]}` : null; }
  const t = tanggalWib(v);
  return t ? `${BULAN[t.m - 1]} ${t.y}` : null;
}
/** Di bawah 60 hari: "sekitar N minggu"; 60 hari atau lebih: "sekitar N bulan". */
export function nHariTeks(n: number | null | undefined): string | null {
  if (n == null || !Number.isFinite(n) || n < 0) return null;
  return n < 60 ? `sekitar ${Math.max(1, Math.round(n / 7))} minggu` : `sekitar ${Math.max(1, Math.round(n / 30))} bulan`;
}
/** Catatan dokter bebas -> jenis vaksin yang aman disisipkan. Kata "vaksin" di depan dibuang (template sudah menulis "vaksin"). null bila kosong/aneh/terlalu panjang. */
export function jenisVaksinRapi(v: string | null | undefined): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim().replace(/^vaksin(asi)?\b\s*/i, "").trim();
  if (!s || s.length > 40 || !/^[\p{L}\p{N} +\-/.,()]+$/u.test(s)) return null;
  return s;
}
/** Kamo + jenis + kota. Nama cabang "Kamo Pets Clinic Ciawi" -> klinik "Kamo Klinik Hewan Ciawi"; petshop "Kamo Petshop Ciawi". Nama kosong = "Kamo". */
export function unitPengirim(namaCabang: string | null | undefined, jenis: JenisUnit): string {
  const kota = String(namaCabang ?? "").replace(/^\s*(?:kamo|hpy)?\s*(?:pets?\s*clinic|pet\s*shop|petshop|klinik\s*hewan)\b\s*/i, "").replace(/\s+/g, " ").trim();
  if (!String(namaCabang ?? "").trim()) return "Kamo";
  return `${jenis === "klinik" ? "Kamo Klinik Hewan" : "Kamo Petshop"}${kota ? ` ${kota}` : ""}`;
}

export function variabelDalam(teks: string): string[] {
  const u: string[] = [];
  for (const m of teks.matchAll(/\{[^{}]*\}/g)) if (!u.includes(m[0])) u.push(m[0]);
  return u;
}

export type DataNaskahV3 = {
  sapaan?: string | null; unit?: string | null; cabang?: string | null; hewan?: string | null; alamat?: string | null; telepon?: string | null;
  tanggal?: string | null; bulanTahun?: string | null; jenisVaksin?: string | null; sisa?: number | null; nHari?: number | null;
};
export type HasilIsi = { teks: string; kurang: string[]; asing: string[] };

/** Isi naskah v3 dengan data kasus. kurang = variabel WAJIB yang datanya kosong (pesan jangan dikirim bolong); asing = variabel yang bukan milik v3 (dibiarkan apa adanya). */
export function isiNaskahV3(teks: string, d: DataNaskahV3): HasilIsi {
  const bersih = (x: string | null | undefined) => { const s = String(x ?? "").replace(/\s+/g, " ").trim(); return s || null; };
  const nilai: Record<string, string | null> = {
    "{sapaan}": bersih(d.sapaan) ?? "Kak",
    "{unit}": bersih(d.unit) ?? "Kamo",
    "{cabang}": bersih(d.cabang) ?? "kami",
    "{hewan}": bersih(d.hewan) ?? "anabulnya",
    "{alamat}": bersih(d.alamat),
    "{telepon}": bersih(d.telepon) ?? TELEPON_PUSAT,
    "{tanggal}": tanggalPanjang(d.tanggal),
    "{bulan_tahun}": bulanTahunPanjang(d.bulanTahun),
    "{jenis_vaksin}": jenisVaksinRapi(d.jenisVaksin) ?? "",
    "{sisa}": d.sisa != null && Number.isInteger(d.sisa) && d.sisa >= 0 ? `${d.sisa}` : null,
    "{n_hari_teks}": nHariTeks(d.nHari),
  };
  const kurang: string[] = [];
  const asing: string[] = [];
  const isi = teks.replace(/\{[^{}]*\}/g, (tok) => {
    if (!(tok in nilai)) { if (!asing.includes(tok)) asing.push(tok); return tok; }
    const n = nilai[tok];
    if (n === null) { if (!kurang.includes(tok)) kurang.push(tok); return tok; }
    return n;
  });
  const rapi = isi.replace(/[ \t]{2,}/g, " ").replace(/ +([.,?!;])/g, "$1").trim();
  return { teks: rapi, kurang, asing };
}

// ───────────────────────────── skrip balasan CS ─────────────────────────────
export type SkripBalasan = { kunci: string; jawaban: string; balasan: string; hasil: string | null; catatanLog: string };
/** Dari sheet "Skrip balasan". Hanya TAMPIL di kartu (CS menyalin sendiri); sistem tidak mengirim balasan. "hasil" = pilihan Catat hasil yang sudah ada. */
export const SKRIP_BALASAN: readonly SkripBalasan[] = [
  { kunci: "mau", jawaban: "\"Mau\" atau \"boleh\"", balasan: "Tanya hari, jam, dan layanan. Konfirmasi cabang, catat booking di CRM. Maksimal dua balasan.", hasil: "janji_datang", catatanLog: "Booking" },
  { kunci: "nanti", jawaban: "\"Nanti dulu\"", balasan: "Siap Kak, kami catat ya. Kalau sudah siap tinggal balas pesan ini.", hasil: "nanti", catatanLog: "Ditunda" },
  { kunci: "tempat_lain", jawaban: "\"Sudah di tempat lain\"", balasan: "Terima kasih infonya Kak, semoga {hewan} sehat selalu 🙏 Catat, dan perbarui tanggal vaksin kalau disebut.", hasil: "tidak_berminat", catatanLog: "Dibalas" },
  { kunci: "stop", jawaban: "\"STOP\"", balasan: "Baik Kak, kami tidak akan mengirim pengingat lagi. Terima kasih 🙏 Masukkan ke daftar tolak permanen.", hasil: "stop", catatanLog: "STOP" },
  { kunci: "harga", jawaban: "Tanya harga", balasan: "Jawab sesuai daftar harga resmi cabang. Tidak memberi diskon di luar program.", hasil: "tertarik", catatanLog: "Dibalas" },
  { kunci: "komplain", jawaban: "Komplain atau hewan meninggal", balasan: "Hentikan balasan template. Serahkan ke manajer cabang. Tandai pemilik di daftar pengecualian.", hasil: null, catatanLog: "Dibalas" },
];
export function isiSkrip(balasan: string, hewan: string | null | undefined): string {
  return balasan.replace(/\{hewan\}/g, String(hewan ?? "").replace(/[{}]/g, "").trim() || "anabulnya");
}
