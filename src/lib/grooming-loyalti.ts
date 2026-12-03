// Grooming Loyalti (Andri 3 Des 2026): tiap grooming ke-N milik OWNER yang sama gratis. DATABASE adalah satu-satunya otoritas
// (migrasi 20261224100000_grooming_loyalti.sql: loyalti_grooming_rencana / _catat / _status). Modul ini hanya
//   * menerjemahkan jawaban RPC ke tipe yang aman (jawaban asing / flag mati = TIDAK ADA gratis, perilaku lama persis),
//   * menyiapkan baris untuk RPC dan membagi nilai gratis per baris (rupiah, 2 desimal),
//   * mengurutkan pembayaran rombongan supaya slot gratis jatuh pada hewan termurah (hanya urutan; database tetap memutuskan).
// Tidak ada angka uang yang ditentukan di sini selain nilai baris yang SUDAH diputuskan database.

export type GratisLoyalti = { ref: string; ord: number; itemId: string | null; nilai: number };
export type RencanaLoyalti = {
  aktif: boolean;
  ambang: number;
  /** stempel di kartu SEBELUM pembayaran ini */
  stempel: number;
  /** "Grooming ke-X dari N" (X = stempel + 1, paling besar N) */
  ke: number;
  berhak: boolean;
  kartuMulai: string | null;
  kartuBerakhir: string | null;
  terhitung: number;
  jatah: number;
  tertunda: number;
  periodeTidakDihitung: boolean;
  gratis: GratisLoyalti[];
  /** baris yang dihitung sebagai grooming (ref = urutan baris yang dikirim, qty = jumlah hewan) */
  barisTerhitung: { ref: string; qty: number }[];
};

export const LOYALTI_NONAKTIF: RencanaLoyalti = {
  aktif: false, ambang: 0, stempel: 0, ke: 0, berhak: false, kartuMulai: null, kartuBerakhir: null,
  terhitung: 0, jatah: 0, tertunda: 0, periodeTidakDihitung: false, gratis: [], barisTerhitung: [],
};

const MAKS_BARIS = 200;

function angka(x: unknown): number { const n = Number(x); return Number.isFinite(n) ? n : 0; }
function teks(x: unknown): string | null { return typeof x === "string" && x.length > 0 ? x : null; }
function bulatSen(n: number): number { return Math.round(n * 100) / 100; }

/** Jawaban RPC -> RencanaLoyalti. Apa pun yang bentuknya salah menjadi NONAKTIF (gagal aman: tidak ada gratis). */
export function parseRencana(raw: unknown): RencanaLoyalti {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return LOYALTI_NONAKTIF;
  const r = raw as Record<string, unknown>;
  if (r.aktif !== true) return LOYALTI_NONAKTIF;
  const gratis: GratisLoyalti[] = [];
  if (Array.isArray(r.gratis)) {
    for (const g of r.gratis) {
      if (!g || typeof g !== "object") continue;
      const x = g as Record<string, unknown>;
      const nilai = bulatSen(angka(x.nilai));
      const ref = teks(x.ref) ?? (x.ord !== undefined ? String(x.ord) : null);
      if (ref === null || !(nilai > 0)) continue;
      gratis.push({ ref, ord: angka(x.ord), itemId: teks(x.item_id), nilai });
    }
  }
  const barisTerhitung: { ref: string; qty: number }[] = [];
  if (Array.isArray(r.baris_terhitung)) {
    for (const b of r.baris_terhitung) {
      if (!b || typeof b !== "object") continue;
      const x = b as Record<string, unknown>; const ref = teks(x.ref); const qty = Math.floor(angka(x.qty));
      if (ref !== null && qty > 0) barisTerhitung.push({ ref, qty });
    }
  }
  return {
    aktif: true, ambang: angka(r.ambang), stempel: angka(r.stempel), ke: angka(r.ke), berhak: r.berhak === true,
    kartuMulai: teks(r.kartu_mulai), kartuBerakhir: teks(r.kartu_berakhir), terhitung: angka(r.terhitung_di_pembayaran),
    jatah: angka(r.jatah_gratis), tertunda: angka(r.dipesan_tertunda), periodeTidakDihitung: r.dalam_periode_tidak_dihitung === true, gratis, barisTerhitung,
  };
}

export type BarisLoyalti = { item_id?: string | null; qty: number; harga: number; diskon_persen?: number | null; promo?: number | null; promo_ids?: string[] };

/** Baris untuk RPC rencana. ref = urutan baris (teks). Baris tanpa item atau tanpa nilai dibuang; `diskon` = potongan lain pada baris (promo + persen manual). */
export function barisUntukRencana(rows: readonly BarisLoyalti[], awalan = ""): { ref: string; item_id: string; qty: number; price: number; diskon: number; promo_ids?: string[] }[] {
  const out: { ref: string; item_id: string; qty: number; price: number; diskon: number; promo_ids?: string[] }[] = [];
  rows.slice(0, MAKS_BARIS).forEach((r, i) => {
    const qty = Math.floor(angka(r.qty)); const harga = angka(r.harga);
    if (!r.item_id || qty < 1 || !(harga > 0)) return;
    const diskon = bulatSen(qty * harga * (Math.min(100, Math.max(0, angka(r.diskon_persen))) / 100) + Math.max(0, angka(r.promo)));
    out.push({ ref: `${awalan}${i}`, item_id: r.item_id, qty, price: harga, diskon,
      ...(r.promo_ids && r.promo_ids.length ? { promo_ids: r.promo_ids } : {}) });
  });
  return out;
}

/** Nilai gratis per baris (sejajar dengan baris asli; 0 bila tidak gratis). Tidak pernah melebihi nilai baris. */
export function gratisPerBaris(rencana: RencanaLoyalti, rows: readonly BarisLoyalti[], awalan = ""): number[] {
  const hasil = rows.map(() => 0);
  if (!rencana.aktif) return hasil;
  for (const g of rencana.gratis) {
    if (!g.ref.startsWith(awalan)) continue;
    const idx = Number(g.ref.slice(awalan.length));
    if (!Number.isInteger(idx) || idx < 0 || idx >= rows.length) continue;
    const baris = rows[idx];
    const nilaiBaris = bulatSen(Math.max(0, angka(baris.qty)) * Math.max(0, angka(baris.harga)));
    hasil[idx] = Math.min(bulatSen(hasil[idx] + g.nilai), nilaiBaris);
  }
  return hasil;
}

/** Banyak hewan terhitung pada baris indeks [awal, awal+panjang) dari keranjang yang dikirim (ref = indeks). */
export function terhitungDiRentang(rencana: RencanaLoyalti, awal: number, panjang: number): number {
  let n = 0;
  for (const b of rencana.barisTerhitung) {
    const i = Number(b.ref);
    if (Number.isInteger(i) && i >= awal && i < awal + panjang) n += b.qty;
  }
  return n;
}

export function totalGratis(per: readonly number[]): number { return bulatSen(per.reduce((a, b) => a + b, 0)); }

export type ChipLoyalti = { tampil: boolean; gratis: boolean; judul: string; rincian: string };

/** Teks chip kasir/klinik. Tidak tampil bila program mati, periode tidak dihitung, atau tidak ada grooming terhitung dan belum berhak. */
export function chipLoyalti(rencana: RencanaLoyalti, nilaiGratis = totalGratis(rencana.gratis.map((g) => g.nilai))): ChipLoyalti {
  if (!rencana.aktif || rencana.ambang < 2) return { tampil: false, gratis: false, judul: "", rincian: "" };
  const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
  if (rencana.periodeTidakDihitung) return { tampil: true, gratis: false, judul: "Grooming loyalti: tidak dihitung hari ini", rincian: "Hari ini termasuk periode yang tidak dihitung untuk program loyalti." };
  if (rencana.gratis.length > 0) {
    return { tampil: true, gratis: true, judul: "GRATIS (loyalti)",
      rincian: `${rencana.gratis.length} grooming gratis senilai ${rp(nilaiGratis)}. Otomatis dari sistem, bukan diskon ketikan kasir.` };
  }
  if (rencana.tertunda > 0) return { tampil: true, gratis: false, judul: "Jatah gratis sedang dipakai tagihan lain", rincian: "Ada tagihan belum lunas yang sudah memakai jatah gratis pemilik ini." };
  const sisa = Math.max(0, rencana.ambang - 1 - rencana.stempel);
  const sampai = rencana.kartuBerakhir ? ` Kartu berlaku sampai ${rencana.kartuBerakhir}.` : "";
  return { tampil: true, gratis: false, judul: `Grooming ke-${Math.min(rencana.ambang, rencana.stempel + 1)} dari ${rencana.ambang}`,
    rincian: rencana.berhak ? `Grooming berikutnya GRATIS.${sampai}` : `${sisa} grooming lagi sebelum yang gratis.${sampai}` };
}

export type PetRombongan = { id: string; /** banyaknya grooming terhitung pada nota hewan ini */ terhitung: number; /** jumlah gratis yang DIRENCANAKAN pada nota ini */ gratis: number };

/**
 * Urutan penerbitan nota rombongan supaya setiap nota yang memuat baris gratis terbit tepat ketika kartu sudah cukup
 * (database memeriksa jatah per nota, berurutan). Simulasi: kartu = stempel; nota gratis boleh terbit bila kartu + terhitung >= ambang * gratis.
 * Mengembalikan id berurutan; bila macet (tidak ada urutan yang cocok) mengembalikan null -> pemanggil memakai urutan asli (nota yang tidak
 * kebagian gratis tetap terbit biasa, sisanya jadi stempel).
 */
export function urutkanRombongan(pets: readonly PetRombongan[], stempel: number, ambang: number): string[] | null {
  if (!(ambang >= 2)) return null;
  const sisa = pets.map((p) => ({ ...p }));
  const urut: string[] = [];
  let kartu = Math.max(0, Math.floor(stempel));
  while (sisa.length) {
    // 1) nota gratis yang sudah boleh terbit (yang gratisnya paling sedikit lebih dulu), 2) nota tanpa gratis (yang terhitungnya paling banyak lebih dulu)
    const siapGratis = sisa.filter((p) => p.gratis > 0 && kartu + p.terhitung >= ambang * p.gratis).sort((a, b) => a.gratis - b.gratis)[0];
    const biasa = sisa.filter((p) => p.gratis === 0).sort((a, b) => b.terhitung - a.terhitung)[0];
    const pilih = siapGratis ?? biasa;
    if (!pilih) return null;
    sisa.splice(sisa.indexOf(pilih), 1);
    urut.push(pilih.id);
    kartu = kartu + pilih.terhitung - pilih.gratis * ambang;
  }
  return urut;
}
