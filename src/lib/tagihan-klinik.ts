import { aggregateServiceLines } from "./service-line-promos";
import type { ServicePerformersSnapshot } from "./service-performers";
// Perakitan baris tagihan klinik dari resep dokter — dipakai layar pembayaran
// (untuk memperlihatkan perkiraan sebelum ditagih) DAN aksi bayar rombongan
// (untuk membuat invoicenya).
//
// Sengaja satu tempat: kalau perkiraan di layar dan perhitungan saat menyimpan
// dihitung dua kali dengan kode berbeda, kasir bisa menyebut angka ke pemilik
// yang ternyata tidak sama dengan yang tercetak di struk.

import { bolehBayar } from "./tindakan";
import { bacaAturanConsent } from "./consent-server";
import { tambahPpn, type PajakSettings } from "./pajak";
import { hitungPromoKeranjangRinci, loadPromoAktif } from "./promo-hitung";
import { diskonGolonganKeranjang, loadAturanDiskon, loadInfoBarang } from "./harga-golongan";
import { pesanVoucherDitolak, potonganVoucher, normalizeKode, voucherBerlaku, type VoucherRow } from "./voucher";
import { hariIniWIB } from "./tanggal";
import { batasiVoucherLoyalti, PESAN_LYL_TANPA_BARIS } from "./grooming-loyalti";
import { bacaPotonganKodeLoyalti } from "./grooming-loyalti-server";
import { bacaVoucherKode, loadActiveVouchers } from "./voucher-loader";
import { bacaKode, bacaKodeKampanye, cekVoucherLewatKampanye, loadKodeKampanyeAktif, pesanKampanyeDitolak, promoDenganKode, type KodeKampanye } from "./kode-kampanye";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type BarisTagihan = {
  deskripsi: string; qty: number; harga: number; jenis: string; item_id: string | null;
  satuan: string | null; prescription_item_id: string; recipe_id: string | null;
  /** Diskon per baris dalam persen (0–100). Meeting 14 Agustus. */
  diskon_persen?: number;
  service_performers?: ServicePerformersSnapshot | null;
};

/**
 * Nilai satu baris tagihan setelah diskon persennya sendiri.
 *
 * Dipakai layar DAN server. Diskon baris berlaku SEBELUM promo/voucher/diskon
 * golongan, sama seperti urutan di kasir petshop: potongan tingkat transaksi
 * menghitung dari harga yang sudah didiskon per barang, bukan harga daftar.
 */
export function nilaiBaris(l: { qty: number; harga: number; diskon_persen?: number | null }): number {
  const qty = Number(l.qty) || 0;
  const harga = Number(l.harga) || 0;
  const persen = Math.min(100, Math.max(0, Number(l.diskon_persen) || 0));
  return qty * harga * (1 - persen / 100);
}

/** Harga satuan setelah diskon baris — dasar hitung promo & voucher. */
export function hargaNetto(l: { harga: number; diskon_persen?: number | null }): number {
  const harga = Number(l.harga) || 0;
  const persen = Math.min(100, Math.max(0, Number(l.diskon_persen) || 0));
  return harga * (1 - persen / 100);
}

/**
 * Baris tagihan satu kunjungan, diambil dari resep & tindakan yang diinput dokter.
 * Kalau dokter tidak menginput apa pun, tetap ada satu baris jasa konsultasi
 * supaya kunjungan tidak lolos tanpa tagihan sama sekali.
 */
export async function barisTagihanVisit(
  supabase: AnyClient,
  visitId: string,
  poli: string,
): Promise<BarisTagihan[]> {
  const { data: mr } = await supabase
    .from("medical_records").select("id").eq("visit_id", visitId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const { data: resep } = mr
    ? await supabase.from("prescription_items")
        .select("id, nama_obat, qty, harga, jenis, item_id, satuan, compound_recipe_id, service_performers").eq("medical_record_id", mr.id).is("record_withdrawn_at", null).order("created_at")
    : { data: [] as { id: string; nama_obat: string; qty: number; harga: number; jenis: string; item_id: string | null; satuan: string | null; compound_recipe_id: string | null; service_performers?: ServicePerformersSnapshot | null }[] };

  const rows = ((resep ?? []) as { id: string; nama_obat: string; qty: number; harga: number; jenis: string; item_id: string | null; satuan: string | null; compound_recipe_id: string | null; service_performers?: ServicePerformersSnapshot | null }[])
    .map((r) => ({
      deskripsi: String(r.nama_obat ?? "").trim(),
      qty: Number(r.qty) > 0 ? Number(r.qty) : 1,
      harga: Number(r.harga) || 0,
      jenis: r.jenis === "jasa" ? "jasa" : "obat",
      // item_id jasa ikut dibawa: promo boleh mengenai tindakan, dan tanpa ini
      // promo tidak punya pegangan tindakan mana yang sedang didiskon. Stok tetap
      // aman karena pemotongan stok menyaring lewat kolom `jenis`.
      item_id: r.item_id ?? null,
      satuan: r.satuan ?? null,
      prescription_item_id: r.id,
      recipe_id: r.compound_recipe_id ?? null,
      ...(r.jenis === "jasa" && r.service_performers != null ? {service_performers:r.service_performers} : {}),
    })).filter((l) => l.deskripsi);

  return rows.length ? rows : [{
    deskripsi: `Jasa Konsultasi ${poli}`, qty: 1, harga: 0, jenis: "jasa", item_id: null,
    satuan: null, prescription_item_id: "", recipe_id: null,
  }];
}

export type Perkiraan = {
  /** Total termasuk PPN — angka yang akan tercetak di invoice nanti. */
  total: number;
  /** false = tertahan persetujuan tindakan; nanti dilewati saat bayar sekaligus. */
  bisaDibayar: boolean;
};

/**
 * Perkiraan tagihan kunjungan yang invoicenya BELUM dibuat. Kasir perlu menyebut
 * angka ke pemilik sebelum memilih metode bayar — tanpa ini panel rombongan
 * menampilkan Rp 0 untuk semua hewan yang belum ditagih.
 *
 * Memakai gerbang persetujuan yang sama dengan aksi bayarnya, jadi hewan yang
 * nanti dilewati tidak ikut menaikkan angka yang disebutkan ke pemilik.
 */
export async function perkiraanTagihan(
  supabase: AnyClient,
  visitIds: string[],
  pajak: PajakSettings,
): Promise<Map<string, Perkiraan>> {
  const hasil = new Map<string, Perkiraan>();
  if (visitIds.length === 0) return hasil;

  const { data: visits } = await supabase
    .from("visits").select("id, poli").in("id", visitIds);
  const poliPerVisit = new Map(
    ((visits ?? []) as { id: string; poli: string | null }[]).map((v) => [v.id, v.poli ?? "Poli Umum"]),
  );

  await Promise.all(visitIds.map(async (visitId) => {
    const [rows, gate] = await Promise.all([
      barisTagihanVisit(supabase, visitId, poliPerVisit.get(visitId) ?? "Poli Umum"),
      gerbangConsent(supabase, visitId),
    ]);
    const subtotal = rows.reduce((a, l) => a + nilaiBaris(l), 0);
    const { total } = tambahPpn(subtotal, pajak);
    hasil.set(visitId, { total, bisaDibayar: gate });
  }));

  return hasil;
}

// ─────────────────────────── Promo & voucher klinik ───────────────────────────
// Mesinnya sama dengan kasir petshop (lib/promo-hitung, lib/voucher,
// lib/harga-golongan) — klinik tidak punya aturan promo sendiri. Yang beda cuma
// pemakaiannya di rombongan: satu voucher untuk satu kedatangan, potongannya
// dibagi proporsional ke nota tiap hewan (kesepakatan 2026-08-12).

export type RincianPromoKlinik = { item_id: string; promo_id: string; promo_name: string; potongan: number };

/** Hasil mesin promo → satu baris per (barang, promo); baris tanpa item_id tidak punya pegangan di struk. */
export function rincianPromoPerBarang(hasil: readonly { item_id: string; promoId: string; promoName: string; potongan: number }[]): RincianPromoKlinik[] {
  const per = new Map<string, RincianPromoKlinik>();
  for (const h of hasil) {
    const potongan = Number(h.potongan) || 0;
    if (!h.item_id || !h.promoId || potongan <= 0) continue;
    const key = `${h.item_id}:${h.promoId}`;
    const ada = per.get(key);
    if (ada) ada.potongan += potongan;
    else per.set(key, { item_id: h.item_id, promo_id: h.promoId, promo_name: (h.promoName || "Promo").trim() || "Promo", potongan });
  }
  return [...per.values()];
}

export type BarisPotongan = { item_id: string | null; qty: number; harga: number; jenis?: string; satuan?: string | null; package_item_id?: string | null;
  /** Diskon persen baris (sudah termasuk dalam `harga` pemanggil): hanya dipakai menandai baris grooming yang TIDAK bersih untuk voucher loyalti. */ diskon_persen?: number };

export type Potongan = {
  promo: number;
  voucher: number;
  golongan: number;
  /** promo + voucher + golongan, belum termasuk diskon manual kasir. */
  total: number;
  /** Alasan voucher ditolak; null kalau tidak ada kode / kodenya sah. */
  tolakVoucher: string | null;
  /**
   * Promo per barang (Reza 8 Nov): dicetak di bawah baris barangnya di struk/invoice.
   * Jumlahnya sama persis dengan `promo`; hanya rinciannya. Tampilan saja.
   */
  rincianPromo?: RincianPromoKlinik[];
  /** Id paket (Grup) yang seluruh isinya digratiskan promo gratis (lib/promo-paket-gratis); kosong/absen = tidak ada. */
  paketGratis?: string[];
  /** Kode voucher yang disimpan di invoice (tujuan kode kampanye bila ada). */
  voucherCode?: string | null;
  /** Kode kampanye yang diketik (C05); null bila bukan kode kampanye. */
  campaignCode?: string | null;
  /** Rombongan (C05): promo kode kampanye benar-benar memotong tagihan ini. */
  promoKampanyeTerpakai?: boolean;
  /** Rombongan (C05): promo kode kampanye berlaku di cabang ini hari ini. */
  promoKampanyeTersedia?: boolean;
  /**
   * Voucher LOYALTI grooming berdiri sendiri (Andri 8 Des 2026): baris grooming yang ditebus (indeks pada `rows` pemanggil) TIDAK ikut promo maupun diskon golongan;
   * `sisa` = harga kotor baris itu dikurangi potongan voucher = bagian nota yang tidak boleh disentuh potongan lain (poin, diskon manual).
   */
  loyalti?: { baris: number; potongan: number; sisa: number };
};

const KOSONG: Potongan = { promo: 0, voucher: 0, golongan: 0, total: 0, tolakVoucher: null };

/**
 * Potongan otomatis untuk satu tagihan klinik. SELALU dihitung ulang di server
 * saat menyimpan — angka dari layar tidak boleh menentukan uang, layar kasir yang
 * sudah lama terbuka bisa memegang promo yang sudah dicabut.
 *
 * Promo boleh mengenai jasa/tindakan, bukan cuma obat (kesepakatan dengan Aldi).
 * Karena itu baris jasa wajib membawa item_id-nya; tanpa itu promo tidak punya
 * pegangan untuk mengenali tindakan apa yang sedang didiskon.
 */
export async function hitungPotonganKlinik(
  supabase: AnyClient,
  opts: {
    branchId: string | null;
    customerId: string | null;
    rows: BarisPotongan[];
    voucherCode?: string | null;
    /**
     * Rombongan (C05): promo milik kode kampanye ikut dipotong di tagihan hewan ini tanpa
     * menolak hewan yang tidak kena promonya — kodenya diperiksa sekali untuk seluruh rombongan.
     */
    promoKampanyeId?: string | null;
    /** False only when replaying a committed invoice without a pricing version. */
    groupServices?: boolean;
    /** Rombongan: indeks baris (pada `rows`) yang ditebus voucher loyalti pada hewan ini; dikeluarkan dari promo dan diskon golongan. Tanpa ini, baris dicari sendiri bila kodenya kode loyalti. */
    kecualiBaris?: number | null;
  },
): Promise<Potongan> {
  const rows = opts.rows.filter((l) => Number(l.qty) > 0);
  const subtotal = rows.reduce((a, l) => a + Number(l.qty) * Number(l.harga), 0);
  const kodeMasuk = normalizeKode(opts.voucherCode) || null;
  // Kode kampanye (C05) diterjemahkan ke voucher/promo tujuannya.
  const kampanye = await bacaKodeKampanye(supabase, kodeMasuk, { customerId: opts.customerId ?? null });
  const dibaca = bacaKode(kodeMasuk, kampanye ? [kampanye] : []);
  const terbaca = { ...dibaca, promoId: dibaca.promoId ?? opts.promoKampanyeId ?? null };
  const kodeHasil = { voucherCode: terbaca.voucherCode, campaignCode: kampanye?.code ?? null };
  if (subtotal <= 0) return { ...KOSONG, ...kodeHasil };

  const kode = terbaca.voucherCode;

  // Voucher LOYALTI berdiri sendiri: tentukan baris yang ditebus dari HARGA KOTOR (tanpa promo) SEBELUM promo/golongan dihitung; baris itu dikeluarkan dari keduanya.
  let kecualiIdx: number | null = opts.kecualiBaris ?? null;
  let lylPra: Awaited<ReturnType<typeof bacaPotonganKodeLoyalti>> = null;
  if (kecualiIdx === null && kode && opts.customerId && opts.branchId) {
    lylPra = await bacaPotonganKodeLoyalti(supabase, { kode, customerId: opts.customerId, branchId: opts.branchId,
      rows: rows.map((l) => ({ item_id: l.item_id ?? null, qty: Number(l.qty), harga: Number(l.harga), diskon_persen: Number(l.diskon_persen) || 0, promo: 0 })) });
    if (lylPra && lylPra.baris !== null) kecualiIdx = lylPra.baris;
  }
  const kecualiRow = opts.kecualiBaris != null ? (opts.rows[opts.kecualiBaris] ?? null) : kecualiIdx !== null ? (rows[kecualiIdx] ?? null) : null;

  // Promo otomatis: dari master, per baris, pakai mesin yang sama dengan petshop.
  const promoAktif = promoDenganKode(
    opts.branchId ? await loadPromoAktif(supabase, opts.branchId, terbaca.promoId ? [terbaca.promoId] : []) : [],
    terbaca.promoId,
  );
  const pricingSource = rows.filter((line) => line !== kecualiRow).map(line => ({
    item_id:line.item_id ?? "", qty:Number(line.qty), harga:Number(line.harga), satuan:line.satuan,
    item_type:line.jenis === "jasa" && line.item_id ? "Jasa" : "Persediaan",
    ...(line.package_item_id ? { package_item_id: line.package_item_id } : {}),
  }));
  const pricingRows = opts.groupServices === false ? pricingSource : aggregateServiceLines(pricingSource);
  const { hasil: potonganPromo, paketGratis } = hitungPromoKeranjangRinci(promoAktif, pricingRows);
  const promo = potonganPromo.reduce((a, p) => a + Number(p.potongan), 0);
  const promoKampanyeTersedia = !!terbaca.promoId && promoAktif.some((p) => p.id === terbaca.promoId);
  const promoKampanyeTerpakai = !!terbaca.promoId && potonganPromo.some((p) => p.promoId === terbaca.promoId);
  const tolakKampanye = kampanye ? pesanKampanyeDitolak(kampanye, promoKampanyeTersedia, promoKampanyeTerpakai) : null;

  const afterPromo = Math.max(0, subtotal - promo);

  // Diskon golongan pelanggan — persennya dari master, BUKAN dari form.
  let golongan = 0;
  let categoryId: string | null = null;
  if (opts.customerId) {
    const { data: cust } = await supabase
      .from("customers").select("category_id, customer_categories(diskon_persen, is_active)")
      .eq("id", opts.customerId).maybeSingle();
    categoryId = (cust?.category_id as string | null) ?? null;
    const rel = cust?.customer_categories as
      | { diskon_persen: number; is_active: boolean }
      | { diskon_persen: number; is_active: boolean }[] | null | undefined;
    const kat = Array.isArray(rel) ? rel[0] : rel;
    if (kat?.is_active) {
      const [aturan, infoBarang] = await Promise.all([
        loadAturanDiskon(supabase, cust?.category_id),
        loadInfoBarang(supabase, rows.map((l) => l.item_id).filter((x): x is string => !!x)),
      ]);
      golongan = diskonGolonganKeranjang(
        pricingRows,
        aturan, Number(kat.diskon_persen), infoBarang,
      );
    }
  }

  // Voucher dihitung dari nilai setelah promo, sama urutannya dengan §6 di POS.
  let voucher = 0;
  let tolakVoucher: string | null = null;
  // Voucher milik kampanye aktif hanya berlaku lewat kode kampanyenya (keputusan pemilik 29 Okt).
  const tolakMentah = kampanye ? null : await cekVoucherLewatKampanye(supabase, kode, { customerId: opts.customerId ?? null });
  if (tolakKampanye) {
    tolakVoucher = tolakKampanye;
  } else if (tolakMentah) {
    tolakVoucher = tolakMentah;
  } else if (kode) {
    const v = await bacaVoucherKode(supabase, kode, opts.customerId ?? null);
    tolakVoucher = pesanVoucherDitolak((v ?? null) as VoucherRow | null, hariIniWIB(), {
      customerId: opts.customerId ?? null,
      categoryId: categoryId ?? null,
      dasar: afterPromo,
      adaPromoOtomatis: potonganPromo.length > 0,
    });
    if (!tolakVoucher) voucher = potonganVoucher(afterPromo, v as VoucherRow);
    // Kode voucher LOYALTI grooming: potongan hanya satu baris grooming (jumlah ditentukan database dari harga KOTOR baris yang bersih; trigger komit menolak yang tidak pas).
    if (!tolakVoucher && lylPra) {
      if (lylPra.baris === null) { voucher = 0; tolakVoucher = PESAN_LYL_TANPA_BARIS; }
      else voucher = batasiVoucherLoyalti(voucher, lylPra);
    }
  }

  // Total potongan tidak boleh melebihi tagihan — kalau lewat, DPP jadi minus dan
  // jurnal pendapatannya ikut salah.
  const total = Math.min(subtotal, promo + golongan + voucher);
  const loyalti = kecualiRow && (lylPra || opts.kecualiBaris != null)
    ? { baris: opts.rows.indexOf(kecualiRow), potongan: voucher, sisa: Math.max(0, Math.round(Number(kecualiRow.qty) * Number(kecualiRow.harga) - voucher)) } : undefined;
  return { promo, voucher, golongan, total, tolakVoucher, rincianPromo: rincianPromoPerBarang(potonganPromo), ...(loyalti ? { loyalti } : {}), ...(paketGratis.length ? { paketGratis } : {}), ...kodeHasil,
    ...(opts.promoKampanyeId ? { promoKampanyeTerpakai, promoKampanyeTersedia } : {}) };
}

export type BekalPotongan = {
  promos: import("./promo-hitung").PromoHitung[];
  vouchers: VoucherRow[];
  /** Kode kampanye aktif (C05) — hanya untuk tampilan, server memeriksa ulang. */
  kodeKampanye?: KodeKampanye[];
  aturanDiskon: import("./harga-golongan").AturanDiskon[];
  infoBarang: Record<string, import("./harga-golongan").BarangDiskon>;
  golonganPersen: number;
  hariIni: string;
  /** Poin pelanggan — klinik memakai mesin loyalty yang sama dengan petshop
   *  (permintaan Pak Aldi, meeting 14 Agustus). */
  poinSaldo: number;
  rupiahPerPoin: number | null;
  /** Identitas pelanggan — dipakai layar untuk menolak voucher bersasaran. */
  customerId: string | null;
  categoryId: string | null;
  /** Cabang kunjungan: dipakai layar untuk bertanya potongan kode loyalti ke database. */
  branchId?: string | null;
};

/**
 * Bahan perhitungan potongan untuk LAYAR kasir klinik: promo aktif, voucher yang
 * masih berlaku, dan aturan diskon golongan pelanggannya. Layar memakainya untuk
 * memperlihatkan angka sebelum tombol bayar ditekan — servernya tetap menghitung
 * ulang saat menyimpan, ini murni tampilan.
 *
 * Voucher yang sudah lewat/belum mulai tidak dikirim ke layar: kalau dikirim,
 * kasir melihat potongan yang nanti ditolak server.
 */
export async function bekalPotonganKlinik(
  supabase: AnyClient,
  branchId: string | null,
  customerId: string | null,
  itemIds: string[],
): Promise<BekalPotongan> {
  const hariIni = hariIniWIB();
  const kodeKampanye = await loadKodeKampanyeAktif(supabase, { pemilikLoyalti: customerId });
  const promoKodeIds = kodeKampanye.flatMap((k) => (k.promo_id ? [k.promo_id] : []));
  const [promos, vouchers, cust] = await Promise.all([
    branchId ? loadPromoAktif(supabase, branchId, promoKodeIds) : Promise.resolve([]),
    loadActiveVouchers(supabase, { pemilikLoyalti: customerId }),
    customerId
      ? supabase.from("customers")
          .select("points, category_id, customer_categories(diskon_persen, rupiah_per_poin, is_active)")
          .eq("id", customerId).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const rel = cust?.data?.customer_categories as
    | { diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean }
    | { diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean }[] | null | undefined;
  const kat = Array.isArray(rel) ? rel[0] : rel;

  const [aturanDiskon, infoMap] = kat?.is_active
    ? await Promise.all([
        loadAturanDiskon(supabase, cust?.data?.category_id),
        loadInfoBarang(supabase, itemIds),
      ])
    : [[], new Map()];

  return {
    promos,
    vouchers: ((vouchers ?? []) as VoucherRow[]).filter((v) => voucherBerlaku(v, hariIni)),
    kodeKampanye,
    aturanDiskon,
    // Map tidak bisa dikirim ke komponen klien — layar merakit ulang Map-nya.
    infoBarang: Object.fromEntries(infoMap),
    golonganPersen: kat?.is_active ? Number(kat.diskon_persen) : 0,
    hariIni,
    poinSaldo: Number(cust?.data?.points) || 0,
    rupiahPerPoin: kat?.is_active && kat.rupiah_per_poin != null ? Number(kat.rupiah_per_poin) : null,
    customerId,
    categoryId: (cust?.data?.category_id as string | null) ?? null,
    branchId,
  };
}

/**
 * Bagi satu potongan ke beberapa nota sesuai porsi tagihannya. Dipakai voucher
 * rombongan: pemilik memakai kode sekali, tapi tiap hewan tetap punya notanya
 * sendiri — kalau potongan ditumpuk ke satu hewan, insentif dokter yang menangani
 * hewan itu ambles padahal bukan porsi dia.
 *
 * Sisa pembulatan ditempel ke nota terbesar supaya jumlah potongan per nota
 * persis sama dengan nilai vouchernya (tidak kurang/lebih 1 rupiah).
 */
export function bagiPotongan(dasar: number[], potongan: number): number[] {
  const jumlah = dasar.reduce((a, b) => a + Math.max(0, b), 0);
  const nilai = Math.max(0, Math.min(potongan, jumlah));
  if (jumlah <= 0 || nilai <= 0) return dasar.map(() => 0);

  const bagian = dasar.map((d) => Math.floor((Math.max(0, d) * nilai) / jumlah));
  const sisa = nilai - bagian.reduce((a, b) => a + b, 0);
  if (sisa > 0) {
    let terbesar = 0;
    for (let i = 1; i < dasar.length; i++) if (dasar[i] > dasar[terbesar]) terbesar = i;
    bagian[terbesar] += sisa;
  }
  return bagian;
}

async function gerbangConsent(supabase: AnyClient, visitId: string): Promise<boolean> {
  const { data: mr } = await supabase
    .from("medical_records").select("id").eq("visit_id", visitId)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const [{ data: jasaRows }, { data: inpat }, { data: consents }, aturanConsent] = await Promise.all([
    mr
      ? supabase.from("prescription_items").select("jenis, kategori").eq("medical_record_id", mr.id).is("record_withdrawn_at", null)
      : Promise.resolve({ data: [] as { jenis: string; kategori: string | null }[] }),
    supabase.from("inpatient_records").select("id").eq("visit_id", visitId).limit(1).maybeSingle(),
    supabase.from("consents").select("status").eq("visit_id", visitId),
    bacaAturanConsent(supabase),
  ]);
  return bolehBayar(
    (jasaRows ?? []) as { jenis: string; kategori: string | null }[],
    !!inpat,
    (consents ?? []) as { status: string }[],
    aturanConsent,
  );
}
