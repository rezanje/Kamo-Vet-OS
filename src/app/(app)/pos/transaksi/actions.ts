"use server";

import { bacaRupiahPerPoinUmum, pilihRupiahPerPoin } from "@/lib/poin-aturan";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PESAN_PELANGGAN_DISEMBUNYIKAN, pelangganDisembunyikan } from "@/lib/pelanggan-server";
import { hariIniWIB } from "@/lib/tanggal";
import { bacaPotonganKodeLoyalti } from "@/lib/grooming-loyalti-server";
import { batasiVoucherLoyalti, PESAN_LYL_DISKON_LAIN, PESAN_LYL_TANPA_BARIS, sisaBarisLoyalti } from "@/lib/grooming-loyalti";
import { bacaTanggalMundurJual, cetakWaktuMundur, izinkanTanggalMundur, PESAN_MUNDUR_TANPA_PROMO, promoKenaPadaKeranjang, tolakKombinasiMundur } from "@/lib/jual-tanggal-mundur";
import { cekPeriode } from "@/lib/jurnal-guard";
import { stockOut } from "@/lib/inventory";
import { loadUnitOptions, resolveSubmittedUnit, toBaseQty } from "@/lib/satuan";
import { loadHargaCabang, hargaCabang } from "@/lib/harga-cabang";
import {
  diskonGolonganKeranjang, loadAturanDiskon, loadInfoBarang, poinDidapat,
} from "@/lib/harga-golongan";
import { loadPromoAktif, totalPotonganPromo } from "@/lib/promo-hitung";
import { aggregateServiceLines, serviceLinePromos } from "@/lib/service-line-promos";
import { simpanBernomor } from "@/lib/simpan-bernomor";
import { loggedInCashier, validateServicePerformerRows } from "@/lib/service-performers-server";
import type { ServicePerformersInput } from "@/lib/service-performers";
import { readCompleteList } from "@/lib/checked-list";
import { resolvePosPayments } from "@/lib/pos-payments";
import { quotePosMerchantFees } from "@/lib/pos-merchant-fees";
import { PESAN_STRUK_BENTROK, posCheckoutIdentity, resumePosCheckout } from "@/lib/pos-checkout-identity";
import { posSubtotal, posNetTotal, roundPosMoney } from "@/lib/pos-money";
import { recomputeCustomerTier } from "@/lib/customer-tier";
import { processQuestProgress } from "@/lib/quest-hook";
import { normalizeKode, pesanVoucherDitolak, potonganVoucher, type VoucherRow } from "@/lib/voucher";
import { bacaVoucherKode } from "@/lib/voucher-loader";
import { bacaKodeKampanye, pesanGagalKampanye, pesanKampanyeDitolak, promoDenganKode } from "@/lib/kode-kampanye";
import { priceFloorFindings } from "@/lib/cashier-price-floor";
import { buildPromoSelection, composedToLine, composeHppSafe, composeSyaratHasilCart, loadSyaratHasilKasir, pesanPromoSyaratHasil, type ShClaimMeta } from "@/lib/promo-syarat-hasil-checkout";
import { quoteSaleLineCosts } from "@/lib/sale-fifo-quote";
import { manualDiscountAllowed, PESAN_DISKON_MANUAL_DITOLAK } from "@/lib/manual-discount";
import { alasanBawahModalPerBaris, belowCostSaleAllowed, PESAN_BAWAH_MODAL_DITOLAK, pesanBawahModalDb } from "@/lib/jual-bawah-modal";
import { hppWarningConfirmed, hppWarningQuery, hppWarningsFrom, type HppWarning } from "@/lib/hpp-warning";

type CartLine = {
  item_id: string | null; nama: string; qty: number; harga: number; target_species: string;
  satuan?: string | null; faktor?: number;
  service_performers?: ServicePerformersInput | null;
  item_type?: string;
  official_price?: number; sh_claim?: ShClaimMeta; // diisi server saja (bukti promo syarat-hasil); nilai dari klien dibuang di bawah
  bawah_modal_alasan?: string; // Jual di bawah modal (Owner/berizin): alasan wajib; izin diperiksa ke database, DB menegakkannya lagi
};


export async function checkoutSale(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const branchId = String(formData.get("branchId") ?? "");
  const customerId = String(formData.get("customerId") ?? "") || null;
  const petId = String(formData.get("petId") ?? "") || null;
  const metode = String(formData.get("metode") ?? "Tunai");
  const discount = Number(formData.get("discount")) || 0;
  const bayar = Number(formData.get("bayar")) || 0;
  // C05: layar back-office hanya menerima KODE KAMPANYE (bukan kode voucher mentah) —
  // kebijakan voucher mentah masih menunggu keputusan pemilik dan tidak diperluas ke sini.
  const kodeMasuk = normalizeKode(formData.get("voucherCode")) || null;

  if (!branchId) redirect(`/pos/transaksi?error=${encodeURIComponent("Pilih cabang dulu")}`);
  // Tanggal mundur (Owner / peran berizin; database memutuskan): kosong = hari ini = jalur biasa, tidak berubah sama sekali.
  const bacaMundur = bacaTanggalMundurJual(formData);
  if (!bacaMundur.ok) redirect(`/pos/transaksi?error=${encodeURIComponent(bacaMundur.message)}`);
  const mundur = bacaMundur.value;
  if (mundur) {
    const tolakMundur = tolakKombinasiMundur({ kodeMasuk });
    if (tolakMundur) redirect(`/pos/transaksi?error=${encodeURIComponent(tolakMundur)}`);
  }
  let checkout: ReturnType<typeof posCheckoutIdentity>;
  try { checkout = posCheckoutIdentity(formData, branchId); }
  catch (error) { redirect(`/pos/transaksi?error=${encodeURIComponent(error instanceof Error ? error.message : "Identitas transaksi tidak valid")}`); }
  await resumePosCheckout(supabase, user.id, checkout, "backoffice");
  // Kartu yang disembunyikan Owner/Admin (mis. "CS Kamo Pusat") tidak boleh dapat transaksi baru.
  let tersembunyi = false;
  try { tersembunyi = await pelangganDisembunyikan(supabase, customerId); }
  catch { redirect(`/pos/transaksi?error=${encodeURIComponent("Data pelanggan gagal dimuat. Coba lagi.")}`); }
  if (tersembunyi) redirect(`/pos/transaksi?error=${encodeURIComponent(PESAN_PELANGGAN_DISEMBUNYIKAN)}`);
  const cashier = await loggedInCashier(supabase, user.id, branchId);

  let cart: CartLine[] = [];
  try {
    const submitted = JSON.parse(String(formData.get("cart") ?? "[]"));
    cart = Array.isArray(submitted) ? submitted : [];
  } catch {
    cart = [];
  }
  const rawRows = cart.filter((l) => l.nama?.trim() && Number(l.qty) > 0)
    .map(l => ({ ...l, promo_discount: 0, official_price: undefined, sh_claim: undefined })); // bukti promo hanya dari master, bukan dari klien
  if (rawRows.length === 0) redirect(`/pos/transaksi?error=${encodeURIComponent("Keranjang kosong")}`);
  // Diskon manual hanya Owner/Admin (12 Nov 2026); promo, voucher, dan diskon golongan tetap dihitung otomatis.
  if (discount > 0 && !(await manualDiscountAllowed(supabase))) redirect(`/pos/transaksi?error=${encodeURIComponent(PESAN_DISKON_MANUAL_DITOLAK)}`);

  // Periode terkunci = struk tersimpan tapi jurnal pendapatannya hilang diam-diam.
  const pesanPeriode = await cekPeriode(supabase, hariIniWIB());
  if (pesanPeriode) redirect(`/pos/transaksi?error=${encodeURIComponent(pesanPeriode)}`);
  if (mundur) {
    const pesanPeriodeMundur = await cekPeriode(supabase, mundur.tanggal);
    if (pesanPeriodeMundur) redirect(`/pos/transaksi?error=${encodeURIComponent(pesanPeriodeMundur)}`);
  }

  // Faktor satuan diambil ulang dari master — nilai dari keranjang cuma petunjuk
  // satuan mana yang dipilih, bukan sumber kebenaran konversi stok.
  const cartIds = rawRows.map((l) => l.item_id).filter((x): x is string => !!x);
  const [unitOpts, hargaMap, catalogue] = await Promise.all([
    loadUnitOptions(supabase, cartIds),
    loadHargaCabang(supabase, branchId, cartIds),
    cartIds.length ? readCompleteList<{ id: string; code: string; item_type: string; tindakan_kategori: string | null }>((from, to) => supabase.from("items")
      .select("id, code, item_type, tindakan_kategori", { count: "exact" }).in("id", [...new Set(cartIds)]).order("id").range(from, to), "Jenis barang POS", { maxRows: null }) : [],
  ]);
  const itemTypes = new Map(catalogue.map(item => [item.id, item]));
  let performerRows: CartLine[];
  try {
    const typedRows = rawRows.map(line => ({ ...line, item_type: line.item_id ? itemTypes.get(line.item_id)?.item_type : undefined,
      tindakan_kategori: line.item_id ? itemTypes.get(line.item_id)?.tindakan_kategori : null }));
    const normalized = await validateServicePerformerRows(supabase, branchId, typedRows);
    performerRows = typedRows.map((line, index) => ({ ...line, service_performers: normalized[index] }));
  } catch (error) {
    redirect(`/pos/transaksi?error=${encodeURIComponent(error instanceof Error ? error.message : "Pelaksana jasa tidak valid")}`);
  }
  // Harga juga diambil ulang dari master + pengecualian cabang: keranjang cuma
  // menentukan barang & satuan, tidak boleh menentukan harganya sendiri.
  const rows = performerRows.map((l) => {
    const opts = l.item_id ? unitOpts.get(l.item_id) : undefined;
    const u = l.item_id ? resolveSubmittedUnit(opts ?? [], l.satuan) : null;
    return {
      ...l,
      satuan: u?.unit ?? l.satuan ?? null,
      faktor: u?.factor ?? 1,
      harga: l.item_id && u ? hargaCabang(hargaMap, l.item_id, u.unit, u.sell_price) : l.harga,
    };
  });

  const subtotal = posSubtotal(rows);

  // Promo otomatis (migrasi 0079) — dihitung dari master, aturannya sama persis
  // dengan layar kasir. Sengaja dipasang di KEDUA jalur POS: diskon golongan
  // dulu sempat hanya jalan di sini dan tidak di /kasir, dan selisih diam-diam
  // antara dua layar yang sama-sama menagih uang itu mahal ketahuannya.
  const kampanye = kodeMasuk ? await bacaKodeKampanye(supabase, kodeMasuk, { customerId }) : null;
  if (kodeMasuk && !kampanye) {
    redirect(`/pos/transaksi?error=${encodeURIComponent(`Kode kampanye ${kodeMasuk} tidak ditemukan`)}`);
  }
  // Kode terikat promo: promo itu ikut dipotong di transaksi ini (juga yang tidak otomatis).
  const promoKodeId = kampanye?.promo_id ?? null;
  // Voucher LOYALTI grooming BERDIRI SENDIRI (Andri 8 Des 2026): baris yang ditebus ditentukan dari HARGA KOTOR (promo 0) SEBELUM promo dihitung, dikeluarkan dari promo dan diskon golongan,
  // lalu dipasang kembali tanpa potongan lain. Kode biasa: tidak ada panggilan tambahan.
  const lylPra = kampanye?.voucher_code && !promoKodeId && customerId ? await bacaPotonganKodeLoyalti(supabase, { kode: kampanye.voucher_code, customerId, branchId,
    rows: rows.map((r) => ({ item_id: r.item_id ?? null, qty: Number(r.qty), harga: Number(r.harga), promo: 0 })) }) : null;
  if (lylPra && lylPra.baris === null) redirect(`/pos/transaksi?error=${encodeURIComponent(PESAN_LYL_TANPA_BARIS)}`);
  const barisLyl = lylPra && lylPra.baris !== null ? rows.splice(lylPra.baris, 1)[0] : null;
  const promoAktif = promoDenganKode(await loadPromoAktif(supabase, branchId, promoKodeId ? [promoKodeId] : []), promoKodeId);
  const legacyRincian = (list: { item_id: string | null; qty: number; harga: number }[], only?: string) => serviceLinePromos(
    only === undefined ? promoAktif : promoAktif.filter((p) => p.id === only),
    list.map((l) => ({ ...l, item_id: l.item_id ?? "", officialPrice: l.harga, manualOverride: false })),
  );
  let rincianPromo: ReturnType<typeof legacyRincian> = legacyRincian(rows);
  // Promo "syarat -> hasil" (bundling ala Accurate), TAHAP 4: hanya ada bila flag rilis DB menyala DAN ada promo aktif; selain itu jalur ini
  // persis sama dengan sebelumnya. Aturan sama dengan kasir petshop: bentrok dimenangkan promo yang lebih hemat; kode kampanye yang memaksa promo mematikannya.
  let syaratHasil: Awaited<ReturnType<typeof loadSyaratHasilKasir>>;
  try { syaratHasil = await loadSyaratHasilKasir(supabase, branchId); }
  catch (error) { redirect(`/pos/transaksi?error=${encodeURIComponent(error instanceof Error ? error.message : "Promo belum dapat dibaca. Muat ulang halaman.")}`); }
  const shDefs = promoKodeId ? [] : syaratHasil.defs;
  // Pemilih promo (flag promo_picker) - sama dengan kasir petshop: promoPick = "" | auto | none (Tanpa promo: SEMUA promo batal, termasuk Bolt) | <id promo> (HANYA promo itu, eksklusif).
  // Nilai selain kosong/auto ditolak, bukan diabaikan: tanpa flag (atau tanpa definisi syarat-hasil) pilihan "Tanpa promo"/id basi akan diam-diam jatuh ke harga Bolt/legacy.
  const pickRaw = String(formData.get("promoPick") ?? "").trim();
  const promoMode: "auto" | "tanpa" | "pilih" = pickRaw === "none" ? "tanpa" : pickRaw === "" || pickRaw === "auto" ? "auto" : "pilih";
  const pickId = promoMode === "pilih" ? pickRaw : null;
  if (promoMode !== "auto" && !(syaratHasil.released && syaratHasil.pickerReleased)) {
    redirect(`/pos/transaksi?error=${encodeURIComponent("Fitur ganti promo belum tersedia di POS belakang. Pakai pilihan otomatis.")}`);
  }
  if (pickRaw !== "" && !/^[A-Za-z0-9_-]{1,64}$/.test(pickRaw)) redirect(`/pos/transaksi?error=${encodeURIComponent("Pilihan promo tidak dikenal. Muat ulang halaman.")}`);
  if (promoMode !== "auto" && promoKodeId) {
    redirect(`/pos/transaksi?error=${encodeURIComponent("Pilihan promo tidak bisa dipakai bersama kode kampanye yang memaksa promo tertentu. Hapus kode kampanye atau pilih Otomatis.")}`);
  }
  if (promoMode !== "auto" && shDefs.length === 0) {
    redirect(`/pos/transaksi?error=${encodeURIComponent("Pilihan promo tidak dapat dipakai: tidak ada promo yang bisa dipilih untuk transaksi ini. Muat ulang halaman.")}`);
  }
  const composeFor = (excludedIds: string[]) => composeSyaratHasilCart({
    rows: rows.map((r) => ({ ...r, item_id: r.item_id ?? "", officialPrice: r.item_id ? r.harga : undefined })),
    defs: shDefs, legacy: (list, only) => legacyRincian(list, only), mode: promoMode, pickId, excludedIds,
  });
  let composed: ReturnType<typeof composeFor> | null = null;
  let hppDropped: { promo_id: string; name: string | null; reason: string }[] = [];
  if (shDefs.length > 0) {
    composed = composeFor([]);
    // Angka yang tampil di layar POS (layar tidak tahu HPP): hasil hitung SEBELUM promo di bawah modal dilepas.
    const savingOnScreen = composed.savings.total;
    if (composed.strategy === "syarat_hasil") {
      // Hadiah di bawah HPP FIFO tanpa izin Owner dilepas (dicatat), bukan dijual rugi diam-diam; butuh gudang untuk kuotasi dan posting atomik.
      const { data: whQuote } = await supabase.from("warehouses").select("id").eq("branch_id", branchId).eq("is_active", true).order("type").limit(1).maybeSingle();
      if (!whQuote) redirect(`/pos/transaksi?error=${encodeURIComponent("Cabang belum punya gudang aktif untuk memotong stok")}`);
      try {
        const safe = await composeHppSafe({ compose: composeFor, quoteCosts: (list) => quoteSaleLineCosts(supabase, whQuote.id, list.map((r) => ({ ...r, item_id: r.item_id || null })), new Map()) });
        composed = safe.composed; hppDropped = safe.excluded;
      } catch {
        redirect(`/pos/transaksi?error=${encodeURIComponent("HPP aktif belum dapat dibaca lengkap. Muat ulang halaman.")}`);
      }
    }
    if (promoMode === "pilih" && !composed.pick.ok) {
      const dropped = hppDropped.find((d) => d.promo_id === pickId);
      redirect(`/pos/transaksi?error=${encodeURIComponent(dropped
        ? `Promo "${dropped.name ?? "pilihan"}" tidak bisa dipakai: hadiah di bawah modal (HPP). Pilih Otomatis atau Tanpa promo.`
        : "Promo pilihan tidak lagi berlaku. Muat ulang halaman.")}`);
    }
    // promoExpect sengaja OPSIONAL (kosong/tidak ada = tidak dicek): harga yang dipakai tetap hasil hitung server, pengecekan ini hanya
    // perlindungan UX agar kasir tidak menagih angka yang berbeda dari layarnya. PosClient mengirimkannya bila pemilih promo aktif.
    // Beda dengan kasir petshop: layar POS tidak tahu HPP, jadi bila server melepas promo di bawah modal, angka layar (sebelum dilepas) juga diterima.
    const expectedRaw = formData.get("promoExpect");
    if (expectedRaw !== null && String(expectedRaw) !== "") {
      const expected = Number(expectedRaw), actual = composed.savings.total;
      const matches = (n: number) => Math.round(expected) === Math.round(n);
      if (!Number.isFinite(expected) || !(matches(actual) || (hppDropped.length > 0 && matches(savingOnScreen)))) {
        const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
        redirect(`/pos/transaksi?error=${encodeURIComponent(`Potongan promo di layar (${rp(expected)}) berbeda dengan hitungan server (${rp(actual)}). Muat ulang halaman lalu coba lagi.`)}`);
      }
    }
    const origin = rows.slice();
    rows.splice(0, rows.length, ...composed.rows.map((r) => ({ ...(composedToLine(r, true) as unknown as (typeof rows)[number]), item_id: origin[r.origin_index].item_id, bawah_modal_alasan: origin[r.origin_index].bawah_modal_alasan })));
    rincianPromo = composed.rows.flatMap((r, lineIndex) => (r.promo_id && r.promo_discount > 0 ? [{ lineIndex, item_id: r.item_id ?? "", promoId: r.promo_id, potongan: r.promo_discount, qtyKena: r.qty, promoName: r.promo_name ?? "" }] : []));
  }
  // Ringkasan promo (audit/tampilan saja; uangnya ada di baris): ditulis hanya bila promo syarat-hasil dipakai, ada promo yang dilepas HPP,
  // atau kasir memilih Tanpa promo / satu promo. Selain itu kolom ini tidak ditulis sama sekali.
  const promoHeader = composed && (composed.strategy === "syarat_hasil" || promoMode !== "auto" || hppDropped.length > 0)
    ? {
      promo_pick_mode: promoMode,
      ...(promoMode === "pilih" ? { promo_pick_id: pickId, promo_pick_exclusive: true } : {}),
      promo_selection: buildPromoSelection(composed, promoMode, user.id, { pickId, exclusive: true, dropped: hppDropped }),
    }
    : null;
  if (kampanye) {
    const tolak = pesanKampanyeDitolak(kampanye,
      promoAktif.some((p) => p.id === promoKodeId), rincianPromo.some((h) => h.promoId === promoKodeId));
    if (tolak) redirect(`/pos/transaksi?error=${encodeURIComponent(tolak)}`);
  }
  if (mundur && promoKenaPadaKeranjang({ potonganPromo: rincianPromo, adaKlaim: rows.some(r => !!r.sh_claim), hitCount: composed?.hitCount })) {
    redirect(`/pos/transaksi?error=${encodeURIComponent(PESAN_MUNDUR_TANPA_PROMO)}`);
  }
  if (barisLyl) rows.push(barisLyl);   // dipasang kembali TANPA promo di akhir; indeks promo lain tidak bergeser
  const potonganPromo = totalPotonganPromo(rincianPromo);
  // Rinciannya ikut disimpan ke baris struk (migrasi 0127) supaya laporan promo
  // bisa menyebut program mana yang menghabiskan uang, bukan cuma totalnya.
  const promoPerLine = new Map(rincianPromo.map((h) => [h.lineIndex, h]));
  // Boundary follows potential DB coverage, not the winning quote. A reviewed
  // pool may activate, or a stronger legacy winner may change, after this read.
  const reviewedPoolCodes = new Set([
    "DRC8993374326970", "DRC8993374326987", "DRC8993374326994",
    "DRC8994125000118", "DRC8994125000064",
  ]);
  const quantityPoolRequiresAtomic = rows.some(l => l.item_id && (
    reviewedPoolCodes.has(itemTypes.get(l.item_id)?.code ?? "") ||
    promoAktif.some(p => p.discountMode === "quantity_pool" && p.itemIds.includes(l.item_id!))
  ));

  // Diskon golongan diambil dari master lewat customer_id — BUKAN dari form.
  // Kalau dibaca dari form, kasir bisa mengarang diskon golongan sesukanya.
  let diskonKategori = 0;
  let rupiahPerPoin: number | null = null;
  let categoryId: string | null = null;
  if (customerId) {
    const [{ data: cust }, umum] = await Promise.all([
      supabase.from("customers")
        .select("category_id, customer_categories(diskon_persen, rupiah_per_poin, is_active)")
        .eq("id", customerId)
        .maybeSingle(),
      bacaRupiahPerPoinUmum(supabase, "petshop"),
    ]);
    const rel = cust?.customer_categories as
      | { diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean }
      | { diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean }[]
      | null
      | undefined;
    const kat = Array.isArray(rel) ? rel[0] : rel;
    categoryId = (cust?.category_id as string | null) ?? null;
    if (kat?.is_active) {
      // Per baris sejak 0082 — aturan sama persis dengan layar kasir.
      const [aturan, infoBarang] = await Promise.all([
        loadAturanDiskon(supabase, cust?.category_id),
        loadInfoBarang(supabase, cartIds),
      ]);
      diskonKategori = diskonGolonganKeranjang(
        aggregateServiceLines(rows.filter((l) => l !== barisLyl).map((l) => ({ ...l, item_id: l.item_id ?? "" }))),
        aturan, Number(kat.diskon_persen), infoBarang,
      );
    }
    rupiahPerPoin = pilihRupiahPerPoin(kat, umum);
  }

  // Kode terikat voucher: syarat & rumus voucher itu apa adanya, dihitung dari nilai
  // setelah promo — urutan yang sama dengan /kasir (§6).
  const voucherCode = kampanye?.voucher_code ?? null;
  let voucherVal = 0;
  if (kampanye && !kampanye.promo_id) {
    const v = voucherCode ? await bacaVoucherKode(supabase, voucherCode, customerId) : null;
    const dasarVoucher = posNetTotal(subtotal, potonganPromo);
    const tolak = pesanVoucherDitolak((v ?? null) as VoucherRow | null, hariIniWIB(), {
      dasar: dasarVoucher, adaPromoOtomatis: composed ? composed.hitCount > 0 : rincianPromo.length > 0, customerId, categoryId,
    });
    if (tolak) redirect(`/pos/transaksi?error=${encodeURIComponent(tolak)}`);
    voucherVal = potonganVoucher(dasarVoucher, v as VoucherRow);
    // Kode voucher LOYALTI grooming: potongan hanya satu baris grooming (jumlah ditentukan database dari harga KOTOR baris yang bersih; trigger komit menolak yang tidak pas).
    voucherVal = batasiVoucherLoyalti(voucherVal, lylPra);
  }

  const total = posNetTotal(subtotal, potonganPromo, diskonKategori, discount, voucherVal);
  // Voucher loyalti berdiri sendiri: diskon manual tidak boleh menyentuh sisa baris grooming yang ditebus.
  if (barisLyl && total < sisaBarisLoyalti(Number(barisLyl.qty), Number(barisLyl.harga), voucherVal) - 1) redirect(`/pos/transaksi?error=${encodeURIComponent(PESAN_LYL_DISKON_LAIN)}`);
  const invoiceSubtotal = roundPosMoney(subtotal);
  const invoiceDiscount = posNetTotal(invoiceSubtotal, total);
  const invoiceCategoryDiscount = Math.min(roundPosMoney(diskonKategori), invoiceDiscount);
  let payment: ReturnType<typeof resolvePosPayments>;
  let quote: ReturnType<typeof quotePosMerchantFees>;
  try {
    quote = quotePosMerchantFees({ total, method: metode, payments: String(formData.get("split_payments") ?? ""), feePercent: Number(formData.get("merchant_fee_percent") ?? 0) });
    payment = resolvePosPayments({ total: quote.total, method: metode, bayar, payments: metode === "Split" ? quote.parts : [] });
  } catch (error) {
    redirect(`/pos/transaksi?error=${encodeURIComponent(error instanceof Error ? error.message : "Rincian pembayaran tidak valid")}`);
  }

  // HPP disimpan per baris agar finalisasi database membukukan biaya FIFO riil.
  const { data: wh } = await supabase
    .from("warehouses").select("id").eq("branch_id", branchId).eq("is_active", true).order("type").limit(1).maybeSingle();

  // P03: back office boleh menjual di bawah HPP, tetapi hanya setelah peringatan yang
  // menyebut barangnya dikonfirmasi. Perkiraan HPP = FIFO gudang saat ini.
  const hppGoods = rows.filter(row => row.item_id && row.item_type === "Persediaan");
  // Jual di bawah modal (Owner/berizin, barang Persediaan, alasan wajib): baris itu tidak perlu konfirmasi peringatan lagi dan alasannya dicatat.
  // Baris promo di bawah HPP (waiver) tidak ikut. Hak dibaca dari database; trigger sale_items menegakkannya lagi saat baris ditulis.
  const bawahModal = alasanBawahModalPerBaris(rows.map(row => (row.sh_claim?.waiver === true ? { ...row, bawah_modal_alasan: undefined } : row)));
  let bawahModalBoleh = false;
  if (bawahModal.diminta) {
    bawahModalBoleh = await belowCostSaleAllowed(supabase);
    if (!bawahModalBoleh) redirect(`/pos/transaksi?error=${encodeURIComponent(PESAN_BAWAH_MODAL_DITOLAK)}`);
    if (bawahModal.tidakSah > 0) redirect(`/pos/transaksi?error=${encodeURIComponent("Alasan jual di bawah modal wajib diisi (3-200 huruf) dan hanya untuk barang persediaan.")}`);
  }
  let alasanSimpan: (string | null)[] = rows.map(() => null);
  if (wh && hppGoods.length > 0) {
    let warnings: HppWarning[] = [];
    let waiverStacked = false;
    try {
      const lines = rows.map((row, index) => ({ ...row, promo_discount: row.item_id ? (promoPerLine.get(index)?.potongan ?? 0) : 0 }));
      const costs = await quoteSaleLineCosts(supabase, wh.id, rows.map(row => ({
        item_id: row.item_id, item_type: row.item_type, qty: Number(row.qty), faktor: row.faktor,
      })));
      const findings = priceFloorFindings(lines, total, costs, rows.map(row => row.sh_claim?.waiver === true),
        barisLyl ? { index: rows.indexOf(barisLyl), potongan: voucherVal } : null);   // voucher grooming loyalti hanya memotong baris yang ditebusnya
      waiverStacked = findings.some(finding => finding.waived === true);
      // Temuan "di bawah HPP" pada baris obral Owner bukan peringatan lagi; alasan dicatat hanya pada baris yang memang di bawah modal.
      const obral = (finding: (typeof findings)[number]) => finding.kind === "below" && !finding.paket && !finding.waived && bawahModalBoleh && bawahModal.alasan[finding.index] !== null;
      alasanSimpan = rows.map((_, index) => (findings.some(finding => finding.index === index && obral(finding)) ? bawahModal.alasan[index] : null));
      warnings = hppWarningsFrom(findings.filter(finding => !obral(finding)));
    } catch (error) {
      // Peringatan tidak boleh menghentikan transaksi bila HPP tidak terbaca; FIFO riil tetap dibukukan.
      console.error("[pos/transaksi] perkiraan HPP gagal dibaca:", error);
    }
    // Promo di bawah modal (izin Owner) tidak boleh digabung potongan tingkat-struk: lantai P03 di database hanya ada pada kasir petshop, jadi aplikasi menegakkannya di sini.
    if (waiverStacked) redirect(`/pos/transaksi?error=${encodeURIComponent("Promo di bawah modal tidak bisa digabung dengan voucher, poin, diskon total, atau diskon golongan. Hapus potongan itu atau lepas promonya.")}`);
    if (!hppWarningConfirmed(formData, warnings)) redirect(`/pos/transaksi?${hppWarningQuery(warnings)}${mundur ? `&tgl=${encodeURIComponent(mundur.tanggal)}&alasan_tgl=${encodeURIComponent(mundur.alasan)}` : ""}`);
  }

  // §2.1: tautkan ke shift kasir yang sedang terbuka (kalau ada) untuk rekonsiliasi kas.
  const { data: openShift } = await supabase
    .from("cashier_shifts").select("id")
    .eq("branch_id", branchId).eq("opened_by", user?.id ?? "").eq("status", "open")
    // Satu orang boleh punya shift petshop DAN klinik terbuka bersamaan (index unik
    // per jenis). Tanpa saringan ini kueri mengembalikan dua baris, maybeSingle gagal,
    // dan penjualan tersimpan dengan shift_id kosong — uangnya masuk laci tapi tidak
    // pernah ikut dihitung saat tutup shift, jadi selisih kurang palsu.
    .eq("shift_type", "petshop").maybeSingle();

  // Poin ikut golongan pelanggan (migrasi 0078) — rumus sama dengan layar kasir.
  const poin = customerId && !mundur ? poinDidapat(total, rupiahPerPoin) : 0; // tanggal mundur: tanpa poin

  // Formatnya dibaca dari master penomoran; bawaannya POS-YYYYMMDD-NNNN.
  // Nomor yang sama bisa terbaca dua orang sekaligus; yang kalah mengulang kepala
  // struk dengan nomor baru (lib/simpan-bernomor) — belum ada baris atau stok
  // yang tersentuh pada titik ini.
  // Izin-pakai tanggal mundur tepat sebelum INSERT: database memeriksa izin, alasan, 31 hari, periode, gaji, bank; gerbang INSERT memeriksa lagi.
  if (mundur) {
    const tolakIzin = await izinkanTanggalMundur(supabase, { branchId, checkoutKey: checkout.key, tanggal: mundur.tanggal, alasan: mundur.alasan });
    if (tolakIzin) {
      await resumePosCheckout(supabase, user.id, checkout, "backoffice");
      redirect(`/pos/transaksi?error=${encodeURIComponent(tolakIzin)}`);
    }
  }
  const { data: sale, error: saleErr, nomor: noStruk, bentrok } = await simpanBernomor<{ id: string }>(
    supabase,
    { jenis: "POS", tanggal: mundur?.tanggal ?? hariIniWIB(), table: "sales", column: "no_struk" },
    (no_struk) => supabase
      .from("sales")
      .insert({
        branch_id: branchId, customer_id: customerId, pet_id: petId, no_struk,
        // Potongan promo digabung ke `discount` (potongan tingkat transaksi) —
        // `diskon_kategori` sengaja tetap berisi diskon golongan saja supaya
        // laporan yang memisahkan keduanya tidak berubah artinya.
        subtotal: invoiceSubtotal, discount: posNetTotal(invoiceDiscount, invoiceCategoryDiscount),
        diskon_kategori: invoiceCategoryDiscount,
        ...(promoHeader ?? {}),
        total: quote.total, merchant_fee_total: quote.feeTotal, metode_bayar: payment.method, bayar: payment.bayar, kembali: payment.kembali,
        payment_plan: quote.parts, poin_earned: poin,
        checkout_key: checkout.key, checkout_fingerprint: checkout.fingerprint,
        cashier_id: user?.id ?? null, shift_id: openShift?.id ?? null,
        cashier_name: cashier.name, salesperson_id: cashier.employeeId,
        // Tanggal mundur: tanggal struk = tanggal pembukuan (23:59 WIB); waktu nyata ada di jejak + payments_finalized_at.
        ...(mundur ? { created_at: cetakWaktuMundur(mundur.tanggal) } : {}),
        // Kode kampanye dicatat apa adanya; batas pemakaiannya dijaga database (dihitung
        // hanya dari struk yang lunas, void membebaskan kuota) — sama dengan /kasir.
        ...(kampanye ? { voucher_code: voucherCode, campaign_code: kampanye.code } : {}),
      })
      .select("id").single(),
  );
  if (bentrok || saleErr || !sale) {
    await resumePosCheckout(supabase, user.id, checkout, "backoffice");
    const pesan = bentrok ? PESAN_STRUK_BENTROK : pesanPromoSyaratHasil(saleErr?.message) ?? pesanGagalKampanye(saleErr?.message) ?? saleErr?.message ?? "Gagal simpan transaksi";
    redirect(`/pos/transaksi?error=${encodeURIComponent(pesan)}`);
  }

  let checkoutFailure: string | null = null;
  let quantityPoolFinalized = false;
  try {
    const pendingLines: { id: string; line: typeof rows[number] }[] = [];
    // Semua pelaksana dinormalisasi database sebelum ada pengeluaran stok.
    // Jika petugas berubah status setelah preflight, baris ditolak tanpa stok
    // barang lain dalam keranjang ikut terpotong.
    for (const [index, l] of rows.entries()) {
      const { data: insertedLine, error: itemErr } = await supabase.from("sale_items").insert({
        sale_id: sale.id, item_id: l.item_id, nama: l.nama, qty: l.qty, harga: l.harga,
        source_position: index,
        quantity_pool_claim: promoAktif.some(p =>
          p.id === promoPerLine.get(index)?.promoId && p.discountMode === "quantity_pool"),
        target_species: l.target_species, satuan: l.satuan, faktor: l.faktor,
        service_performers: l.service_performers,
        promo_id: l.item_id ? (promoPerLine.get(index)?.promoId ?? null) : null,
        promo_discount: l.item_id ? (promoPerLine.get(index)?.potongan ?? 0) : 0,
        ...(l.sh_claim ? {
          promo_claim_id: l.sh_claim.promo_id, promo_sets: l.sh_claim.sets, promo_syarat_units: l.sh_claim.syarat_units,
          promo_hasil_units: l.sh_claim.hasil_units, promo_floor_waiver: l.sh_claim.waiver,
        } : {}),
        ...(alasanSimpan[index] ? { below_hpp_owner_reason: alasanSimpan[index] } : {}),
        hpp: l.item_id ? 0 : null,
      }).select("id").single();
      if (itemErr || !insertedLine) throw new Error(pesanBawahModalDb(itemErr?.message ?? "Gagal menyimpan rincian transaksi"));
      pendingLines.push({ id: insertedLine.id, line: l });
    }
    if (rows.some(row => row.sh_claim)) {
      // Struk promo syarat-hasil: pengeluaran stok dan finalisasi (verifikasi klaim) dalam SATU transaksi database, seperti kolam Bolt di bawah.
      if (!wh) throw new Error("Cabang belum punya gudang aktif untuk memotong stok");
      const { data: posted, error: postErr } = await supabase.rpc("pos_post_promo_atomic", { p_sale_id: sale.id, p_warehouse_id: wh.id });
      if (postErr || posted?.sale_id !== sale.id || posted?.finalized !== true || posted?.checked !== true) {
        throw new Error(postErr?.message ?? "Stok dan harga neto promo belum berhasil difinalkan");
      }
      quantityPoolFinalized = true;
    } else if (quantityPoolRequiresAtomic) {
      if (!wh) throw new Error("Cabang belum punya gudang aktif untuk memotong stok");
      // New-rule validation may reject a stale master at finalization. Keep
      // original stock writers and finalizer in ONE transaction so that such
      // rejection cannot leave separate backoffice HTTP stock issues behind.
      const { data: posted, error: postErr } = await supabase.rpc("quantity_pool_post_backoffice_atomic", {
        p_sale_id: sale.id, p_warehouse_id: wh.id,
      });
      if (postErr || posted?.sale_id !== sale.id || posted?.finalized !== true || posted?.checked !== true) {
        throw new Error(postErr?.message ?? "Stok dan harga neto promo belum berhasil difinalkan");
      }
      quantityPoolFinalized = true;
    } else for (const { id, line } of pendingLines) {
      if (!wh || !line.item_id) continue;
      const { cost } = await stockOut(supabase, {
        warehouseId: wh.id, itemId: line.item_id, qty: toBaseQty(line.qty, line.faktor), source: "sale", ref: noStruk,

      });
      const { error: costError } = await supabase.from("sale_items").update({ hpp: cost })
        .eq("id", id).eq("sale_id", sale.id).select("id").single();
      if (costError) throw new Error(costError.message);
    }
  } catch (error) {
    checkoutFailure = error instanceof Error ? pesanPromoSyaratHasil(error.message) ?? error.message : "Gagal memproses stok atau rincian transaksi";
  }
  if (checkoutFailure) {
    if (quantityPoolRequiresAtomic || rows.some(row => row.sh_claim)) await resumePosCheckout(supabase, user.id, checkout, "backoffice", sale.id);
    const { error: cleanupErr } = await supabase.from("sales").delete().eq("id", sale.id);
    if (cleanupErr) console.error(`[checkout] gagal bersihkan sales ${sale.id}:`, cleanupErr.message);
    redirect(`/pos/transaksi?error=${encodeURIComponent(checkoutFailure)}`);
  }

  const { data: finalized, error: finalizationErr } = quantityPoolFinalized
    ? { data: { sale_id: sale.id, finalized: true }, error: null }
    : await supabase.rpc("finalize_pos_sale", { p_sale_id: sale.id });
  if (finalizationErr || finalized?.sale_id !== sale.id || finalized?.finalized !== true) {
    await resumePosCheckout(supabase, user.id, checkout, "backoffice", sale.id);
    const { error: cleanupErr } = await supabase.from("sales").delete().eq("id", sale.id);
    if (cleanupErr) console.error(`[checkout] gagal bersihkan sales ${sale.id}:`, cleanupErr.message);
    redirect(`/pos/transaksi?error=${encodeURIComponent(pesanPromoSyaratHasil(finalizationErr?.message) ?? pesanGagalKampanye(finalizationErr?.message) ?? finalizationErr?.message ?? "Pembukuan transaksi belum selesai. Coba kembali.")}`);
  }

  if (customerId) await recomputeCustomerTier(supabase, customerId);

  // Progres quest staf (termasuk customer baru Q01) — best effort, tidak mem-block
  // pembayaran; yang gagal diulang otomatis pada checkout berikutnya.
  await processQuestProgress(supabase, { saleId: sale.id });

  redirect(`/pos/struk/${sale!.id}?draft_done=${encodeURIComponent(checkout.key)}`);
}
