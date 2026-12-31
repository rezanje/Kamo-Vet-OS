"use server";

import { bacaRupiahPerPoinUmum, pilihRupiahPerPoin } from "@/lib/poin-aturan";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PESAN_PELANGGAN_DISEMBUNYIKAN, pelangganDisembunyikan } from "@/lib/pelanggan-server";
import { loadHargaCabang, hargaCabang, applyHargaCabang } from "@/lib/harga-cabang";
import { loadUnitOptions, resolveSubmittedUnit, toBaseQty } from "@/lib/satuan";
import { computeTotals, lineDiscount, linePromoApplied } from "@/lib/pos-calc";
import { processQuestProgress } from "@/lib/quest-hook";
import { recomputeCustomerTier } from "@/lib/customer-tier";
import { pesanVoucherDitolak, potonganVoucher, normalizeKode, type VoucherRow } from "@/lib/voucher";
import { bacaVoucherKode } from "@/lib/voucher-loader";
import { bacaKode, bacaKodeKampanye, cekVoucherLewatKampanye, pesanGagalKampanye, pesanKampanyeDitolak, promoDenganKode } from "@/lib/kode-kampanye";
import {
  diskonGolonganKeranjang, loadAturanDiskon, loadInfoBarang, poinDidapat,
} from "@/lib/harga-golongan";
import { loadPromoAktif } from "@/lib/promo-hitung";
import { buildPromoSelection, composedToLine, composeHppSafe, composeSyaratHasilCart, loadSyaratHasilKasir, pesanPromoSyaratHasil, type ShClaimMeta } from "@/lib/promo-syarat-hasil-checkout";
import { simpanBernomor } from "@/lib/simpan-bernomor";
import { kasirManualDiscountUsed, manualDiscountAllowed, PESAN_DISKON_MANUAL_DITOLAK } from "@/lib/manual-discount";
import { bacaPotonganKodeLoyalti } from "@/lib/grooming-loyalti-server";
import { batasiVoucherLoyalti, PESAN_LYL_DISKON_LAIN, PESAN_LYL_TANPA_BARIS, sisaBarisLoyalti } from "@/lib/grooming-loyalti";
import { hariIniWIB } from "@/lib/tanggal";
import { bacaTanggalMundurJual, cetakWaktuMundur, izinkanTanggalMundur, PESAN_MUNDUR_TANPA_PROMO, promoKenaPadaKeranjang, tolakKombinasiMundur } from "@/lib/jual-tanggal-mundur";
import { hargaTingkat } from "@/lib/harga-tingkat";
import { cekPeriode } from "@/lib/jurnal-guard";
import { serviceLinePromos, aggregateServiceLines } from "@/lib/service-line-promos";
import { loggedInCashier, validateServicePerformerRows } from "@/lib/service-performers-server";
import type { ServicePerformersInput } from "@/lib/service-performers";
import { resolvePosPayments } from "@/lib/pos-payments";
import { quotePosMerchantFees } from "@/lib/pos-merchant-fees";
import { PESAN_STRUK_BENTROK, posCheckoutIdentity, resumePosCheckout } from "@/lib/pos-checkout-identity";
import { posSubtotal, posNetTotal, roundPosMoney } from "@/lib/pos-money";
import { loadKasirGroupComponents } from "@/lib/kasir-catalog";
import { cashierPriceFloorDbMessage, cashierPriceFloorIssue, isPriceFloorGoods, priceFloorFindings } from "@/lib/cashier-price-floor";
import { alasanBawahModalPerBaris, belowCostSaleAllowed, PESAN_BAWAH_MODAL_DITOLAK, pesanBawahModalDb } from "@/lib/jual-bawah-modal";
import { quoteSaleLineCosts } from "@/lib/sale-fifo-quote";
import {
  expandBarisGrup,
  kebutuhanStokCheckout,
  validasiKomponenGrup,
  type JenisKomponen,
  type ResepKomponenCheckout,
  type SnapshotKomponenGrup,
} from "@/lib/grup-barang";

type CartLine = {
  service_performers?: ServicePerformersInput | null;
  item_id: string; nama: string; qty: number; harga: number; target_species?: string;
  item_discount_type?: "nominal" | "percent" | null; item_discount_value?: number | null;
  promo_discount?: number | null;   // diisi server dari master, bukan dari klien
  satuan?: string; faktor?: number; // ditetapkan ulang dari master di bawah
  item_type?: JenisKomponen;         // ditetapkan ulang dari master di bawah
  tindakan_kategori?: string | null; // ditetapkan ulang dari master untuk aturan Grooming
  group_components?: SnapshotKomponenGrup[];
  official_price?: number;           // diisi server: harga master sebelum tingkat harga (bukti promo syarat-hasil)
  sh_claim?: ShClaimMeta;            // diisi server: baris diklaim promo syarat-hasil (dibaca DB saat finalisasi)
  bawah_modal_alasan?: string;       // Jual di bawah modal (Owner/berizin): alasan wajib; server memeriksa izin ke database dan DB menegakkannya lagi
};

// Earning sekarang ikut golongan pelanggan (lib/harga-golongan → poinDidapat).
const RUPIAH_PER_POIN = 1;    // redeem: 1 poin = Rp1

export async function checkoutKasir(formData: FormData) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const submittedReplacement = String(formData.get("replacementSaleId") ?? "");
  const replacementId = /^[0-9a-f-]{36}$/i.test(submittedReplacement) ? submittedReplacement : undefined;
  const failureUrl = `/kasir?${replacementId ? `replace_sale=${encodeURIComponent(replacementId)}&` : ""}error=`;
  let checkout: ReturnType<typeof posCheckoutIdentity>;
  try { checkout = posCheckoutIdentity(formData, ""); }
  catch (error) { redirect(`${failureUrl}${encodeURIComponent(error instanceof Error ? error.message : "Identitas transaksi tidak valid")}`); }
  await resumePosCheckout(supabase, user.id, checkout, "cashier", undefined, replacementId);

  // shift & cabang dari server (jangan percaya client).
  const { data: shift } = await supabase
    .from("cashier_shifts").select("id, branch_id")
    .eq("opened_by", user?.id ?? "").eq("status", "open").eq("shift_type", "petshop").maybeSingle();
  if (!shift) redirect(replacementId ? `${failureUrl}${encodeURIComponent("Buka shift pada cabang sumber untuk melanjutkan pengganti.")}` : "/kasir/mulai");
  const submittedShift = String(formData.get("operationalShiftId") ?? "");
  if (submittedShift && submittedShift !== shift.id) redirect(failureUrl + encodeURIComponent("Shift berubah. Muat ulang kasir sebelum membayar."));

  const branchId = shift!.branch_id;
  const customerId = String(formData.get("customerId") ?? "") || null;
  if (!customerId) redirect(`${failureUrl}${encodeURIComponent("Pilih pelanggan dulu sebelum bayar")}`);
  // Kartu yang disembunyikan Owner/Admin (mis. "CS Kamo Pusat") tidak boleh dapat
  // transaksi baru, walau masih tersimpan di draf kasir. Transaksi pengganti untuk
  // membetulkan struk lama tetap boleh memakai pelanggan aslinya.
  if (!replacementId) {
    let tersembunyi = false;
    try { tersembunyi = await pelangganDisembunyikan(supabase, customerId); }
    catch { redirect(`${failureUrl}${encodeURIComponent("Data pelanggan gagal dimuat. Coba lagi.")}`); }
    if (tersembunyi) redirect(`${failureUrl}${encodeURIComponent(PESAN_PELANGGAN_DISEMBUNYIKAN)}`);
  }
  const cashier = await loggedInCashier(supabase, user.id, branchId);
  const salespersonId = cashier.employeeId;
  const metode = String(formData.get("metode") ?? "");
  if (!metode) redirect(`${failureUrl}${encodeURIComponent("Pilih metode pembayaran dulu")}`);
  const diskon = Math.max(0, Number(formData.get("diskon")) || 0);
  // normalizeKode = aturan yang sama dengan layar pengelola voucher, jadi kode
  // yang diketik pakai spasi ("HEMAT 10") tetap ketemu barisnya.
  // Kolom yang sama menerima kode kampanye (C05): kode itu diterjemahkan ke voucher
  // atau promo tujuannya di bawah, dan dicatat apa adanya di struk.
  const kodeMasuk = normalizeKode(formData.get("voucherCode")) || null;
  const poinReq = Math.max(0, Math.floor(Number(formData.get("poinDigunakan")) || 0));
  const bayar = Number(formData.get("bayar")) || 0;

  // Tanggal mundur (Owner / peran berizin; database memutuskan): kosong = hari ini = jalur biasa, tidak berubah sama sekali.
  const bacaMundur = bacaTanggalMundurJual(formData);
  if (!bacaMundur.ok) redirect(`${failureUrl}${encodeURIComponent(bacaMundur.message)}`);
  const mundur = bacaMundur.value;
  if (mundur) {
    const tolakMundur = tolakKombinasiMundur({ kodeMasuk, poinDipakai: poinReq, pengganti: !!replacementId });
    if (tolakMundur) redirect(`${failureUrl}${encodeURIComponent(tolakMundur)}`);
  }

  let cart: CartLine[] = [];
  try {
    cart = JSON.parse(String(formData.get("cart") ?? "[]"));
  } catch {
    cart = [];
  }
  const rows = cart.filter((l) => l.nama?.trim() && Number(l.qty) > 0)
    .map((l): CartLine & { promo_discount: number } => ({ ...l, promo_discount: 0, official_price: undefined, sh_claim: undefined })); // bukti promo hanya dari master, bukan dari klien
  if (rows.length === 0) redirect(`${failureUrl}${encodeURIComponent("Keranjang kosong")}`);

  // Diskon manual hanya Owner/Admin (12 Nov 2026). Diskon bawaan barang dari master tetap boleh untuk semua kasir.
  if (!(await manualDiscountAllowed(supabase))) {
    const idDiskon = [...new Set(rows.filter((l) => Number(l.item_discount_value) > 0 && l.item_id).map((l) => l.item_id))];
    const bawaan = new Map<string, number>();
    if (idDiskon.length > 0) {
      const { data: master, error: masterErr } = await supabase.from("items").select("id, default_discount").in("id", idDiskon);
      if (masterErr) redirect(`${failureUrl}${encodeURIComponent("Diskon bawaan barang belum dapat diperiksa. Coba lagi.")}`);
      for (const m of (master ?? []) as { id: string; default_discount: number | null }[]) bawaan.set(m.id, Number(m.default_discount) || 0);
    }
    if (kasirManualDiscountUsed(diskon, rows, bawaan)) redirect(`${failureUrl}${encodeURIComponent(PESAN_DISKON_MANUAL_DITOLAK)}`);
  }

  // Struk boleh tersimpan hanya kalau jurnalnya juga bisa. Kalau periodenya terkunci,
  // penjualan akan tercatat di kasir tapi hilang dari buku besar tanpa peringatan.
  const pesanPeriode = await cekPeriode(supabase, hariIniWIB());
  if (pesanPeriode) redirect(`${failureUrl}${encodeURIComponent(pesanPeriode)}`);
  if (mundur) {
    const pesanPeriodeMundur = await cekPeriode(supabase, mundur.tanggal);
    if (pesanPeriodeMundur) redirect(`${failureUrl}${encodeURIComponent(pesanPeriodeMundur)}`);
  }

  // Harga ditetapkan ULANG di server: harga jual sekarang bisa beda per cabang
  // (migrasi 0073), jadi layar kasir yang sudah lama terbuka tidak boleh menentukan
  // harga sendiri. Baris tanpa item_id (ketikan manual) tetap pakai harga yang diisi.
  const cartIds = [...new Set(rows.map((l) => l.item_id).filter(Boolean))];
  const masterBuyPrices = new Map<string, number>();
  const minSellBase = new Map<string, number>(); // items.min_sell_qty (satuan dasar): pemecahan baris promo tidak boleh menyisakan bagian di bawahnya
  if (cartIds.length > 0) {
    const [{ data: itemsHarga }, hargaMap, unitMap] = await Promise.all([
      supabase.from("items").select("id, nama:name, unit, item_type, tindakan_kategori, sell_price, buy_price, min_sell_qty, is_active").in("id", cartIds),
      loadHargaCabang(supabase, branchId, cartIds),
      // Faktor satuan WAJIB dari master: faktor palsu dari klien = stok terpotong
      // lebih sedikit daripada barang yang benar-benar keluar dari rak.
      loadUnitOptions(supabase, cartIds),
    ]);
    type ItemHarga = {
      id: string; nama: string; unit: string; item_type: JenisKomponen;
      tindakan_kategori: string | null;
      sell_price: number; buy_price: number; min_sell_qty: number; is_active: boolean;
    };
    const pusat = new Map(
      ((itemsHarga ?? []) as ItemHarga[])
        .map((i) => [i.id, i]),
    );
    for (const item of pusat.values()) { masterBuyPrices.set(item.id, Number(item.buy_price)); minSellBase.set(item.id, Number(item.min_sell_qty)); }
    const groupIds = [...new Set(rows
      .map((line) => line.item_id ? pusat.get(line.item_id) : undefined)
      .filter((item): item is ItemHarga => item?.item_type === "Grup")
      .map((item) => item.id))];
    const recipeRows = await loadKasirGroupComponents(supabase, groupIds);
    const componentIds = [...new Set(recipeRows.map((recipe) => recipe.component_item_id))];
    const componentUnitMap = await loadUnitOptions(supabase, componentIds);
    const componentById = new Map(recipeRows.flatMap(recipe => {
      const component = Array.isArray(recipe.component) ? recipe.component[0] : recipe.component;
      return component ? [[component.id, component] as const] : [];
    }));
    const recipeByGroup = new Map<string, ResepKomponenCheckout[]>();
    for (const groupId of groupIds) {
      const rawForGroup = recipeRows.filter((recipe) => recipe.group_item_id === groupId);
      const normalized = rawForGroup.map((recipe): ResepKomponenCheckout | null => {
        const master = componentById.get(recipe.component_item_id);
        const officialUnit = componentUnitMap.get(recipe.component_item_id)
          ?.find((unit: { unit: string; factor: number }) =>
            unit.unit.toLowerCase() === recipe.unit.toLowerCase());
        if (!master?.is_active || master.item_type === "Grup" || !officialUnit
          || Number(officialUnit.factor) !== Number(recipe.factor)) {
          return null;
        }
        return {
          component_item_id: master.id,
          item_type: master.item_type,
          qty: Number(recipe.qty),
          unit: officialUnit.unit,
          factor: Number(officialUnit.factor),
          name: master.name,
          code: master.code,
          sort_order: Number(recipe.sort_order),
        } satisfies ResepKomponenCheckout;
      });
      const groupName = pusat.get(groupId)?.nama ?? "Grup";
      if (normalized.some((component) => component == null)) {
        redirect(`${failureUrl}${encodeURIComponent(`Rincian Grup "${groupName}" rusak atau punya komponen nonaktif`)}`);
      }
      const complete = normalized.filter((component): component is ResepKomponenCheckout => component != null);
      const validation = validasiKomponenGrup(
        complete.map((component) => ({
          component_item_id: component.component_item_id,
          qty: component.qty,
          unit: component.unit,
          factor: component.factor,
        })),
        new Map(complete.map((component) => [component.component_item_id, component.item_type])),
      );
      if (validation) {
        redirect(`${failureUrl}${encodeURIComponent(`Rincian Grup "${groupName}" tidak valid: ${validation}`)}`);
      }
      recipeByGroup.set(groupId, complete);
    }

    for (const l of rows) {
      const p = l.item_id ? pusat.get(l.item_id) : undefined;
      if (!l.item_id) {
        l.item_type = "Non-Persediaan";
        l.faktor = 1;
        continue;
      }
      if (!p?.is_active) {
        redirect(`${failureUrl}${encodeURIComponent(`Barang "${l.nama}" sudah nonaktif atau tidak ditemukan`)}`);
      }
      l.nama = p.nama;
      l.item_type = p.item_type;
      l.tindakan_kategori = p.tindakan_kategori;
      if (p.item_type === "Grup") {
        l.satuan = p.unit;
        l.faktor = 1;
        l.harga = hargaCabang(hargaMap, l.item_id, p.unit, Number(p.sell_price));
        l.group_components = expandBarisGrup(
          { item_id: l.item_id, qty: Number(l.qty) },
          recipeByGroup.get(l.item_id) ?? [],
        );
        l.official_price = l.harga;
        continue;
      }
      const opsi = applyHargaCabang(unitMap.get(l.item_id) ?? [], l.item_id, hargaMap);
      if (opsi.length > 0) {
        // Satuan yang dikirim klien hanya dipakai untuk MEMILIH dari daftar resmi;
        // satuan yang sudah dihapus ditolak sebelum struk dan stok berubah.
        const u = resolveSubmittedUnit(opsi, l.satuan);
        l.satuan = u.unit;
        l.faktor = u.factor;
        l.harga = u.sell_price;
      } else {
        l.satuan = p.unit;
        l.faktor = 1;
        l.harga = hargaCabang(hargaMap, l.item_id, p.unit, Number(p.sell_price));
      }
      l.official_price = l.harga; // sebelum harga tingkat menurunkannya
    }

    // Minimum jual ditegakkan di server juga — kalau hanya di layar, kasir bisa
    // menembusnya lewat halaman yang sudah lama terbuka atau submit langsung.
    // Dibandingkan dalam satuan dasar, karena min_sell_qty juga satuan dasar.
    const kurangMin = rows
      .map((l) => ({ l, p: l.item_id ? pusat.get(l.item_id) : undefined }))
      .filter(({ l, p }) => p && Number(p.min_sell_qty) > 0 && toBaseQty(l.qty, l.faktor ?? 1) < Number(p.min_sell_qty));
    if (kurangMin.length > 0) {
      const pesan = kurangMin.map(({ p }) => `${p!.nama} minimal ${Number(p!.min_sell_qty)}`).join(", ");
      redirect(`${failureUrl}${encodeURIComponent(`Di bawah minimum jual: ${pesan}`)}`);
    }
  }

  try {
    const performers = await validateServicePerformerRows(supabase, branchId, rows);
    rows.forEach((row, index) => { row.service_performers = performers[index]; });
  } catch (error) {
    redirect(`${failureUrl}${encodeURIComponent(error instanceof Error ? error.message : "Pelaksana jasa tidak valid")}`);
  }

  // Harga bertingkat juga dihitung ULANG di server: harga yang dikirim layar
  // tidak menentukan uang, dan kasir tidak boleh kehilangan harga grosir hanya
  // karena layarnya sudah lama terbuka saat tingkatnya baru dipasang.
  {
    const ids = rows.map((l) => l.item_id).filter((x): x is string => !!x);
    if (ids.length) {
      const { data: tierRows } = await supabase
        .from("item_price_tiers").select("item_id, min_qty, harga").in("item_id", ids);
      const perItem = new Map<string, { min_qty: number; harga: number }[]>();
      for (const t of (tierRows ?? []) as { item_id: string; min_qty: number; harga: number }[]) {
        const arr = perItem.get(t.item_id) ?? [];
        arr.push({ min_qty: Number(t.min_qty), harga: Number(t.harga) });
        perItem.set(t.item_id, arr);
      }
      for (const l of rows) {
        const tiers = l.item_id ? perItem.get(l.item_id) : undefined;
        if (!tiers?.length) continue;
        const faktor = Number(l.faktor) || 1;
        const perDasar = hargaTingkat(toBaseQty(l.item_type === "Jasa" ? rows.filter(row => row.item_id === l.item_id && row.satuan === l.satuan).reduce((sum,row) => sum + Number(row.qty),0) : l.qty, faktor), tiers, Number(l.harga) / faktor);
        const hargaTier = Math.round(perDasar * faktor);
        // Hanya menurunkan: harga khusus yang sudah diberi kasir (mis. nego) tidak
        // boleh naik lagi gara-gara tingkat harga.
        if (hargaTier < Number(l.harga)) l.harga = hargaTier;
      }
    }
  }

  // Promo dihitung ULANG di server dari master, bukan dipercaya dari keranjang:
  // layar kasir yang sudah lama terbuka bisa memegang promo yang sudah dicabut,
  // dan angka dari klien tidak boleh menentukan potongan uang.
  const kampanye = await bacaKodeKampanye(supabase, kodeMasuk, { customerId });
  const kode = bacaKode(kodeMasuk, kampanye ? [kampanye] : []);
  const voucherCode = kode.voucherCode;
  const campaignCode = kode.kampanye?.code ?? null;
  // Voucher LOYALTI grooming BERDIRI SENDIRI (Andri 8 Des 2026): baris grooming yang ditebus ditentukan dari HARGA KOTOR (promo 0) SEBELUM promo dihitung; baris itu dikeluarkan dari promo,
  // diskon golongan, dan poin, lalu dipasang kembali tanpa potongan lain. Baris lain tetap normal. Kode biasa: tidak ada panggilan tambahan.
  const lylPra = voucherCode && customerId ? await bacaPotonganKodeLoyalti(supabase, { kode: voucherCode, customerId, branchId,
    rows: rows.map((r) => ({ item_id: r.item_id ?? null, qty: Number(r.qty), harga: Number(r.harga), promo: 0, item_discount_value: r.item_discount_value ?? null, item_discount_type: r.item_discount_type ?? null })) }) : null;
  if (lylPra && lylPra.baris === null) redirect(`${failureUrl}${encodeURIComponent(PESAN_LYL_TANPA_BARIS)}`);
  const barisLyl = lylPra && lylPra.baris !== null ? rows.splice(lylPra.baris, 1)[0] : null;
  const promoMaster = await loadPromoAktif(supabase, branchId, kode.promoId ? [kode.promoId] : []);
  const promoAktif = promoDenganKode(promoMaster, kode.promoId);
  // Evidence is reconstructed after official unit/branch/tier pricing, never
  // accepted from caller officialPrice/manualOverride/promo fields.
  const legacyPromos = (list: typeof rows, only?: string) => serviceLinePromos(only === undefined ? promoAktif : promoAktif.filter(p => p.id === only), list.map(row => ({
    ...row, officialPrice: row.harga, manualOverride: Number(row.item_discount_value) > 0,
  })));
  // Promo "syarat -> hasil" (bundling ala Accurate): hanya ada kalau flag rilis DB menyala DAN ada promo aktif; selain itu
  // jalur di bawah persis sama dengan sebelumnya. Kode kampanye yang memaksa satu promo mematikannya (kode menang).
  let syaratHasil: Awaited<ReturnType<typeof loadSyaratHasilKasir>>;
  try { syaratHasil = await loadSyaratHasilKasir(supabase, branchId); }
  catch (error) { redirect(`${failureUrl}${encodeURIComponent(error instanceof Error ? error.message : "Promo belum dapat dibaca. Muat ulang kasir.")}`); }
  // Pemilih promo (flag promo_picker): promoPick = "" | auto | none (Tanpa promo, semua promo batal) | <id promo> (HANYA promo itu, eksklusif).
  const submittedPick = String(formData.get("promoPick") ?? "").trim();
  if (submittedPick !== "" && !/^[A-Za-z0-9_-]{1,64}$/.test(submittedPick)) redirect(`${failureUrl}${encodeURIComponent("Pilihan promo tidak dikenal. Muat ulang kasir.")}`);
  const promoMode: "auto" | "tanpa" | "pilih" = submittedPick === "none" ? "tanpa" : submittedPick === "" || submittedPick === "auto" ? "auto" : "pilih";
  const pickId = promoMode === "pilih" ? submittedPick : null;
  if (promoMode !== "auto" && !(syaratHasil.released && syaratHasil.pickerReleased)) {
    redirect(`${failureUrl}${encodeURIComponent("Fitur ganti promo belum aktif. Muat ulang kasir.")}`);
  }
  if (promoMode !== "auto" && kode.promoId) {
    redirect(`${failureUrl}${encodeURIComponent("Pilihan promo tidak bisa dipakai bersama kode kampanye yang memaksa promo tertentu. Hapus kode kampanye atau pilih Otomatis.")}`);
  }
  const shDefs = kode.promoId ? [] : syaratHasil.defs;
  // Pilihan eksplisit kasir (Tanpa promo / promo tertentu) tidak boleh diam-diam diabaikan: tanpa definisi syarat-hasil tidak ada yang bisa dipilih
  // (mis. satu-satunya baris promo aktif aturannya tidak terbaca) - tolak, jangan jatuh ke harga legacy/Bolt.
  if (promoMode !== "auto" && shDefs.length === 0) {
    redirect(`${failureUrl}${encodeURIComponent("Pilihan promo tidak dapat dipakai: tidak ada promo yang bisa dipilih untuk transaksi ini. Muat ulang kasir.")}`);
  }
  const composeFor = (excludedIds: string[]) => composeSyaratHasilCart({
    rows: rows.map(row => ({ ...row, officialPrice: row.official_price, minSellBase: row.item_id ? minSellBase.get(row.item_id) : undefined })),
    defs: shDefs, legacy: (list, only) => legacyPromos(list as unknown as typeof rows, only), mode: promoMode, pickId, excludedIds,
  });
  let composed: ReturnType<typeof composeFor> | null = null;
  let hppDropped: { promo_id: string; name: string | null; reason: string }[] = [];
  if (shDefs.length > 0) {
    composed = composeFor([]);
    // Hadiah yang akan terjual di bawah HPP FIFO tanpa izin Owner TIDAK dipasang diam-diam ke transaksi yang lalu ditolak lantai P03:
    // promonya dilepas dan dicatat (kasir melihat catatannya di layar), transaksi jalan terus.
    if (composed.strategy === "syarat_hasil") {
      const { data: whQuote } = await supabase.from("warehouses").select("id").eq("branch_id", branchId).eq("is_active", true).order("type").limit(1).maybeSingle();
      if (whQuote) {
        try {
          const safe = await composeHppSafe({ compose: composeFor, quoteCosts: (list) => quoteSaleLineCosts(supabase, whQuote.id, list, masterBuyPrices) });
          composed = safe.composed; hppDropped = safe.excluded;
        } catch {
          redirect(`${failureUrl}${encodeURIComponent("HPP aktif belum dapat dibaca lengkap. Muat ulang sebelum membayar.")}`);
        }
      }
    }
    if (promoMode === "pilih" && !composed.pick.ok) {
      const dropped = hppDropped.find((d) => d.promo_id === pickId);
      redirect(`${failureUrl}${encodeURIComponent(dropped
        ? `Promo "${dropped.name ?? "pilihan"}" tidak bisa dipakai: hadiah di bawah modal (HPP). Pilih Otomatis atau Tanpa promo.`
        : "Promo pilihan tidak lagi berlaku. Muat ulang kasir.")}`);
    }
    // promoExpect sengaja OPSIONAL (kosong/tidak ada = tidak dicek): harga yang dipakai tetap hasil hitung server, pengecekan ini hanya
    // perlindungan UX agar kasir tidak menagih angka yang berbeda dari layarnya. KasirClient selalu mengirimnya bila ada komposisi.
    const expectedRaw = formData.get("promoExpect");
    if (expectedRaw !== null && String(expectedRaw) !== "") {
      const expected = Number(expectedRaw), actual = composed.savings.total;
      if (!Number.isFinite(expected) || Math.round(expected) !== Math.round(actual)) {
        const rp = (n: number) => `Rp${Math.round(n).toLocaleString("id-ID")}`;
        redirect(`${failureUrl}${encodeURIComponent(`Potongan promo di layar (${rp(expected)}) berbeda dengan hitungan server (${rp(actual)}). Muat ulang kasir lalu coba lagi.`)}`);
      }
    }
  }
  // `potonganPromo`: promo mana kena di baris mana (lineIndex menunjuk baris AKHIR; baris yang diklaim dipisah dari sisanya).
  let potonganPromo: { lineIndex: number; promoId: string; potongan: number }[];
  if (composed) {
    const asalBaris = rows.slice();
    rows.splice(0, rows.length, ...composed.rows.map((r) => ({ ...(composedToLine(r, true) as unknown as (typeof rows)[number]), bawah_modal_alasan: asalBaris[r.origin_index]?.bawah_modal_alasan })));
    potonganPromo = composed.rows.flatMap((r, lineIndex) => (r.promo_id && r.promo_discount > 0 ? [{ lineIndex, promoId: r.promo_id, potongan: r.promo_discount }] : []));
  } else {
    potonganPromo = legacyPromos(rows);
  }
  if (kode.kampanye) {
    const tolakKampanye = pesanKampanyeDitolak(kode.kampanye,
      promoAktif.some((p) => p.id === kode.promoId), potonganPromo.some((h) => h.promoId === kode.promoId));
    if (tolakKampanye) redirect(`${failureUrl}${encodeURIComponent(tolakKampanye)}`);
  } else {
    // Voucher milik kampanye aktif hanya berlaku lewat kode kampanyenya (keputusan pemilik 29 Okt).
    const tolakMentah = await cekVoucherLewatKampanye(supabase, voucherCode, { customerId });
    if (tolakMentah) redirect(`${failureUrl}${encodeURIComponent(tolakMentah)}`);
  }
  // Promo mana yang kena di baris mana ikut disimpan ke struk (migrasi 0127) —
  // tanpa itu laporan promo cuma bisa menghitung total diskon, tidak bisa bilang
  // program mana yang menghabiskannya.
  if (mundur && promoKenaPadaKeranjang({ potonganPromo, adaKlaim: rows.some(r => !!r.sh_claim), hitCount: composed?.hitCount })) {
    redirect(`${failureUrl}${encodeURIComponent(PESAN_MUNDUR_TANPA_PROMO)}`);
  }
  const promoPerItem = new Map(potonganPromo.map((h) => [h.lineIndex, h.promoId]));
  for (const h of potonganPromo) {
    const baris = rows[h.lineIndex];
    if (baris) baris.promo_discount = h.potongan;
  }
  if (barisLyl) rows.push(barisLyl);   // dipasang kembali TANPA promo (promo_discount 0) di akhir; indeks promo lain tidak bergeser
  // Ringkasan promo untuk struk (audit/tampilan saja; uangnya ada di baris). Hanya bila promo syarat-hasil benar-benar dipakai
  // atau kasir memilih "tanpa promo" - selain itu kolom ini tidak ditulis sama sekali.
  const promoHeader = composed && (composed.strategy === "syarat_hasil" || promoMode !== "auto" || hppDropped.length > 0)
    ? {
      promo_pick_mode: promoMode,
      ...(promoMode === "pilih" ? { promo_pick_id: pickId, promo_pick_exclusive: true } : {}),
      promo_selection: buildPromoSelection(composed, promoMode, user.id, { pickId, exclusive: true, dropped: hppDropped }),
    }
    : null;

  // Urutan kalkulasi (§6): diskon item → diskon transaksi + voucher → poin (lib/pos-calc — jangan diubah).
  const subtotal = posSubtotal(rows);
  const afterItems = subtotal - rows.reduce((a, l) => a + lineDiscount(l), 0);

  // voucher divalidasi server-side (persen dihitung setelah diskon item).
  // Masa berlaku ikut dicek di sini — kode yang bocor ke luar tidak boleh terus
  // dipakai hanya karena kasir masih hafal kodenya.
  let voucherVal = 0;
  if (voucherCode) {
    const v = await bacaVoucherKode(supabase, voucherCode, customerId);
    const wibToday = hariIniWIB();
    // Syarat keranjang (minimal belanja & larangan gabung promo) ikut diperiksa di
    // sini, bukan cuma di layar: keranjang yang dikirim klien tidak dipercaya.
    // Voucher bersasaran diperiksa terhadap pelanggan transaksi ini — kode yang
    // bocor ke orang lain harus ditolak di server, bukan cuma disembunyikan di layar.
    const { data: custVoucher } = customerId
      ? await supabase.from("customers").select("category_id").eq("id", customerId).maybeSingle()
      : { data: null };
    const tolak = pesanVoucherDitolak((v ?? null) as VoucherRow | null, wibToday, {
      dasar: afterItems,
      adaPromoOtomatis: composed ? composed.hitCount > 0 : potonganPromo.length > 0, // sama dengan jalur lama: potongan 0 tetap dihitung
      customerId,
      categoryId: custVoucher?.category_id ?? null,
    });
    if (tolak) redirect(`${failureUrl}${encodeURIComponent(tolak)}`);
    voucherVal = potonganVoucher(afterItems, v as VoucherRow);
    // Kode voucher LOYALTI grooming: potongan hanya satu baris grooming (jumlah ditentukan database dari harga KOTOR baris yang bersih; trigger komit menolak yang tidak pas).
    voucherVal = batasiVoucherLoyalti(voucherVal, lylPra);
  }

  // poin divalidasi terhadap saldo pelanggan sebenarnya. Golongan pelanggan
  // dibaca sekalian: diskon & rumus poinnya diambil dari master lewat customer_id,
  // BUKAN dari form — kalau dari form, kasir bisa mengarang diskon golongan.
  let poinDigunakan = 0;
  let custPoints = 0;
  let diskonKategori = 0;
  let rupiahPerPoin: number | null = null;
  if (customerId) {
    const [{ data: cust }, umum] = await Promise.all([
      supabase.from("customers")
        .select("points, total_spending, category_id, customer_categories(diskon_persen, rupiah_per_poin, is_active)")
        .eq("id", customerId).single(),
      bacaRupiahPerPoinUmum(supabase, "petshop"),
    ]);
    custPoints = cust?.points ?? 0;
    poinDigunakan = Math.min(poinReq, custPoints);

    const rel = cust?.customer_categories as
      | { diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean }
      | { diskon_persen: number; rupiah_per_poin: number | null; is_active: boolean }[]
      | null | undefined;
    const kat = Array.isArray(rel) ? rel[0] : rel;
    if (kat?.is_active) {
      // Diskon dihitung PER BARIS: sejak 0082 tiap barang bisa punya persen
      // sendiri untuk golongan ini. Tanpa pengecualian, hasilnya sama dengan
      // perhitungan rata yang lama.
      const [aturan, infoBarang] = await Promise.all([
        loadAturanDiskon(supabase, cust?.category_id),
        loadInfoBarang(supabase, cartIds),
      ]);
      diskonKategori = diskonGolonganKeranjang(
        aggregateServiceLines(rows.filter((r) => r !== barisLyl)).map((l) => ({ item_id: l.item_id, qty: l.qty, harga: l.harga })),
        aturan, Number(kat.diskon_persen), infoBarang,
      );
    }
    rupiahPerPoin = pilihRupiahPerPoin(kat, umum);
  } else if (poinReq > 0) {
    redirect(`${failureUrl}${encodeURIComponent("Pilih pelanggan dulu untuk pakai poin")}`);
  }

  // Voucher loyalti berdiri sendiri: poin dan diskon manual tidak boleh menyentuh sisa baris grooming yang ditebus.
  const sisaLyl = barisLyl ? sisaBarisLoyalti(Number(barisLyl.qty), Number(barisLyl.harga), voucherVal) : 0;
  if (sisaLyl > 0 && computeTotals(rows, diskon + diskonKategori, voucherVal, 0).total < sisaLyl - 1) redirect(`${failureUrl}${encodeURIComponent(PESAN_LYL_DISKON_LAIN)}`);
  poinDigunakan = Math.min(poinDigunakan, Math.max(0, Math.floor(computeTotals(rows, diskon + diskonKategori, voucherVal, 0).total) - sisaLyl));
  const potonganPoin = poinDigunakan * RUPIAH_PER_POIN;
  // Diskon golongan digabung ke potongan tingkat transaksi bersama diskon manual
  // kasir, jadi urutan §6 (item → transaksi → poin) tetap utuh.
  const totals = computeTotals(rows, diskon + diskonKategori, voucherVal, potonganPoin);
  poinDigunakan = totals.poin; // poin efektif setelah cap (tidak melebihi sisa tagihan)
  const total = roundPosMoney(totals.total);
  const invoiceSubtotal = roundPosMoney(subtotal);
  const invoiceDiscount = posNetTotal(invoiceSubtotal, total);
  const invoiceCategoryDiscount = Math.min(roundPosMoney(diskonKategori), invoiceDiscount);
  let payment: ReturnType<typeof resolvePosPayments>;
  let quote: ReturnType<typeof quotePosMerchantFees>;
  try {
    quote = quotePosMerchantFees({ total, method: metode, payments: String(formData.get("split_payments") ?? ""), feePercent: Number(formData.get("merchant_fee_percent") ?? 0) });
    payment = resolvePosPayments({ total: quote.total, method: metode, bayar, payments: metode === "Split" ? quote.parts : [] });
  } catch (error) {
    redirect(`${failureUrl}${encodeURIComponent(error instanceof Error ? error.message : "Rincian pembayaran tidak valid")}`);
  }

  // Cabang tetap wajib punya gudang aktif untuk mencatat stok keluar. Stok tidak
  // boleh minus (10 Nov 2026): layar kasir menahan tombol Bayar dan database
  // (sale_stock_assert_available) menolak transaksi bila saldo gudang kurang.
  const kebutuhanStok = kebutuhanStokCheckout(rows.map((row) => ({
    item_id: row.item_id,
    item_type: row.item_type ?? "Non-Persediaan",
    qty: Number(row.qty),
    factor: Number(row.faktor) || 1,
    group_components: row.group_components,
  })));
  const { data: wh, error: whErr } = await supabase
    .from("warehouses").select("id").eq("branch_id", branchId)
    .eq("is_active", true).order("type").limit(1).maybeSingle();
  if (whErr) redirect(`${failureUrl}${encodeURIComponent(`Gagal membaca gudang: ${whErr.message}`)}`);
  if (kebutuhanStok.length > 0 && !wh) {
    redirect(`${failureUrl}${encodeURIComponent("Cabang belum punya gudang aktif untuk memotong stok")}`);
  }
  // FIFO is the accounting HPP. items.buy_price is only the PO reference
  // price, so the cashier guard reads current warehouse layers before creating
  // any sale or issuing stock. Transaction discounts are apportioned to lines.
  // P03: a Grup line with stock components is priced against their summed FIFO cost.
  const floorRows = rows.filter(row => row.item_id && isPriceFloorGoods(row));
  // Jual di bawah modal (Owner/berizin, hanya barang Persediaan, alasan wajib). Hak dibaca dari database; DB menegakkannya lagi saat posting.
  // Baris promo di bawah HPP (waiver) tidak ikut: alasan dibuang agar penjaga promo tetap berlaku apa adanya.
  const bawahModal = alasanBawahModalPerBaris(rows.map(row => (row.sh_claim?.waiver === true ? { ...row, bawah_modal_alasan: undefined } : row)));
  let bawahModalBoleh = false;
  if (bawahModal.diminta) {
    bawahModalBoleh = await belowCostSaleAllowed(supabase);
    if (!bawahModalBoleh) redirect(`${failureUrl}${encodeURIComponent(PESAN_BAWAH_MODAL_DITOLAK)}`);
    if (bawahModal.tidakSah > 0) redirect(`${failureUrl}${encodeURIComponent("Alasan jual di bawah modal wajib diisi (3-200 huruf) dan hanya untuk barang persediaan.")}`);
  }
  const ownerBawahModal = rows.map((_, index) => bawahModalBoleh && bawahModal.alasan[index] !== null);
  let alasanSimpan: (string | null)[] = rows.map(() => null);
  if (floorRows.length > 0 && wh) {
    let lineCosts: (number | null)[];
    try {
      lineCosts = await quoteSaleLineCosts(supabase, wh.id, rows, masterBuyPrices);
    } catch {
      redirect(`${failureUrl}${encodeURIComponent("HPP aktif belum dapat dibaca lengkap. Muat ulang sebelum membayar.")}`);
    }
    const floorLines = rows.map(row => ({ ...row, item_type: row.item_type }));
    // Voucher grooming loyalti hanya memotong baris yang ditebusnya (sama dengan VOUCHER_GROOMING_BARIS di database).
    const voucherBaris = barisLyl ? { index: rows.indexOf(barisLyl), potongan: voucherVal } : null;
    const priceIssue = cashierPriceFloorIssue(floorLines, total, lineCosts, rows.map(row => row.sh_claim?.waiver === true), ownerBawahModal, voucherBaris);
    if (priceIssue) redirect(`${failureUrl}${encodeURIComponent(priceIssue)}`);
    // Alasan hanya disimpan pada baris yang benar-benar di bawah modal (catatan bersih; laporan membaca baris ini).
    if (ownerBawahModal.some(Boolean)) {
      const bawah = new Set(priceFloorFindings(floorLines, total, lineCosts, rows.map(row => row.sh_claim?.waiver === true), voucherBaris).filter(f => f.kind === "below").map(f => f.index));
      alasanSimpan = rows.map((_, index) => (ownerBawahModal[index] && bawah.has(index) ? bawahModal.alasan[index] : null));
    }
  }
  // Poin ikut golongan pelanggan; golongan tanpa aturan sendiri ikut persen petshop.
  const poinEarned = customerId && !mundur ? poinDidapat(total, rupiahPerPoin) : 0; // tanggal mundur: tanpa poin

  // Formatnya dibaca dari master penomoran; bawaannya POS-YYYYMMDD-NNNN.
  // Dua kasir yang membayar pada detik yang sama bisa memegang nomor yang sama;
  // yang kalah mengulang kepala struk dengan nomor baru (lib/simpan-bernomor),
  // bukan memperlihatkan penolakan database ke kasir.
  // Izin-pakai tanggal mundur tepat sebelum INSERT: database memeriksa izin, alasan, 31 hari, periode, gaji, bank; gerbang INSERT memeriksa lagi.
  if (mundur) {
    const tolakIzin = await izinkanTanggalMundur(supabase, { branchId, checkoutKey: checkout.key, tanggal: mundur.tanggal, alasan: mundur.alasan });
    if (tolakIzin) {
      await resumePosCheckout(supabase, user.id, checkout, "cashier", undefined, replacementId);
      redirect(`${failureUrl}${encodeURIComponent(tolakIzin)}`);
    }
  }
  const { data: sale, error: saleErr, nomor: noStruk, bentrok } = await simpanBernomor<{ id: string }>(
    supabase,
    { jenis: "POS", tanggal: mundur?.tanggal ?? hariIniWIB(), table: "sales", column: "no_struk" },
    (no_struk) => supabase
      .from("sales")
      .insert({
        branch_id: branchId, customer_id: customerId, no_struk,
        subtotal: invoiceSubtotal, discount: posNetTotal(invoiceDiscount, invoiceCategoryDiscount),
        diskon_kategori: invoiceCategoryDiscount,
        ...(promoHeader ?? {}),
        total: quote.total, merchant_fee_total: quote.feeTotal, metode_bayar: payment.method, bayar: payment.bayar, kembali: payment.kembali,
        payment_plan: quote.parts,
        checkout_key: checkout.key, checkout_fingerprint: checkout.fingerprint,
        poin_earned: poinEarned, poin_digunakan: poinDigunakan, voucher_code: voucherCode,
        ...(campaignCode ? { campaign_code: campaignCode } : {}),
        cashier_id: user?.id ?? null, shift_id: shift!.id,
        salesperson_id: salespersonId, cashier_name: cashier.name,
        // Tanggal mundur: tanggal struk = tanggal pembukuan (23:59 WIB); waktu nyata ada di jejak + payments_finalized_at.
        ...(mundur ? { created_at: cetakWaktuMundur(mundur.tanggal) } : {}),
      })
      .select("id").single(),
  );
  if (bentrok || saleErr || !sale) {
    await resumePosCheckout(supabase, user.id, checkout, "cashier", undefined, replacementId);
    const pesan = bentrok
      ? PESAN_STRUK_BENTROK
      : pesanPromoSyaratHasil(saleErr?.message) ?? pesanGagalKampanye(saleErr?.message) ?? saleErr?.message ?? "Gagal simpan transaksi";
    redirect(`${failureUrl}${encodeURIComponent(pesan)}`);
  }

  // Validate every pending line snapshot before any separate stock request.
  // A rejected later service performer must not follow an earlier stock issue.
  let checkoutFailure: string | null = null;
  try {
    const pendingRows = rows.map(r => ({ r, id: randomUUID() }));
    for (const [lineIndex,{r,id:saleLineId}] of pendingRows.entries()) {
      const { data: saleItem, error: itemErr } = await supabase.from("sale_items").insert({
        id: saleLineId, sale_id: sale.id, item_id: r.item_id, nama: r.nama, qty: r.qty, harga: r.harga,
        source_position: lineIndex,
        quantity_pool_claim: linePromoApplied(r) > 0 && promoAktif.some(p =>
          p.id === promoPerItem.get(lineIndex) && p.discountMode === "quantity_pool"),
        satuan: r.satuan ?? null, faktor: r.faktor ?? 1,
        target_species: r.target_species ?? "Universal",
        service_performers: r.service_performers,
        item_discount_type: r.item_discount_type ?? null,
        item_discount_value: Math.max(0, Number(r.item_discount_value) || 0),
        // Promo hanya dicatat kalau uangnya benar-benar keluar. Diskon manual
        // kasir menang atas promo (lib/pos-calc), jadi menyimpan promo_id pada
        // baris yang potongannya nol membuat laporan promo menghitung pemakaian
        // program yang tidak pernah membayar apa pun — dan struk menamai diskon
        // kasir dengan nama promo.
        promo_id: r.item_id && linePromoApplied(r) > 0 ? (promoPerItem.get(lineIndex) ?? null) : null,
        promo_discount: linePromoApplied(r),
        ...(r.sh_claim ? {
          promo_claim_id: r.sh_claim.promo_id, promo_sets: r.sh_claim.sets, promo_syarat_units: r.sh_claim.syarat_units,
          promo_hasil_units: r.sh_claim.hasil_units, promo_floor_waiver: r.sh_claim.waiver,
        } : {}),
        ...(alasanSimpan[lineIndex] ? { below_hpp_owner_reason: alasanSimpan[lineIndex] } : {}),
        hpp: r.item_id ? 0 : null,
      }).select("id").single();
      if (itemErr || !saleItem) {
        throw new Error(pesanBawahModalDb(itemErr?.message ?? `Gagal simpan baris ${r.nama}`));
      }
    }
    for (const {r,id:saleLineId} of pendingRows) {
      const snapshots = (r.group_components ?? []).map((snapshot) => ({ ...snapshot }));
      if (snapshots.length > 0) {
        const { error: snapshotErr } = await supabase.from("sale_item_group_components").insert(
          snapshots.map((snapshot) => ({ ...snapshot, sale_item_id: saleLineId })),
        );
        if (snapshotErr) throw new Error(`Gagal simpan rincian Grup ${r.nama}: ${snapshotErr.message}`);
      }
    }
    // One DB transaction issues FIFO stock, checks each inventory line against
    // the actual cost and finalizes payment/HPP. No separate HTTP stock calls.
    if (kebutuhanStok.length > 0) {
      const { data: posted, error: postErr } = await supabase.rpc("cashier_post_stock_atomic", {
        p_sale_id: sale.id, p_warehouse_id: wh!.id,
      });
      if (postErr || posted?.sale_id !== sale.id || posted?.finalized !== true || posted?.checked !== true) {
        throw new Error(postErr?.message ? pesanPromoSyaratHasil(postErr.message) ?? cashierPriceFloorDbMessage(postErr.message) : "Stok dan harga neto kasir belum berhasil difinalkan");
      }
    }
  } catch (error) {
    checkoutFailure = error instanceof Error ? pesanPromoSyaratHasil(error.message) ?? pesanGagalKampanye(error.message) ?? error.message : "Gagal memproses stok atau rincian transaksi";
    console.error(`[checkout] gagal menyimpan ${noStruk}:`, error);
  }
  if (checkoutFailure) {
    // A failed atomic posting rolls back stock, journals, points and payment.
    // Pending sale lines/snapshots are then removed by this FK cascade.
    const { error: cleanupErr } = await supabase.from("sales").delete().eq("id", sale.id);
    if (cleanupErr) console.error(`[checkout] gagal bersihkan sales ${sale.id}:`, cleanupErr.message);
    redirect(`${failureUrl}${encodeURIComponent(checkoutFailure)}`);
  }

  // Pembayaran dan HPP diposting bersama oleh database. Struk tidak boleh
  // dinyatakan selesai jika finalisasi pembukuannya gagal.
  const { data: finalized, error: finalizationErr } = kebutuhanStok.length > 0
    ? { data: { sale_id: sale.id, finalized: true }, error: null }
    : await supabase.rpc("finalize_pos_sale", { p_sale_id: sale.id });
  if (finalizationErr || finalized?.sale_id !== sale.id || finalized?.finalized !== true) {
    await resumePosCheckout(supabase, user.id, checkout, "cashier", sale.id, replacementId);
    const { error: cleanupErr } = await supabase.from("sales").delete().eq("id", sale.id);
    if (cleanupErr) console.error(`[checkout] gagal bersihkan sales ${sale.id}:`, cleanupErr.message);
    redirect(`${failureUrl}${encodeURIComponent(pesanPromoSyaratHasil(finalizationErr?.message) ?? pesanGagalKampanye(finalizationErr?.message) ?? finalizationErr?.message ?? "Pembukuan transaksi belum selesai. Coba kembali.")}`);
  }

  // Saldo/ledger poin disimpan atomik oleh finalizer; golongan mengikuti penjualan selesai.
  if (customerId) await recomputeCustomerTier(supabase, customerId);

  // Addendum §8: progres quest staff (best-effort, tidak mem-block checkout).
  if (user?.id) {
    await processQuestProgress(supabase, {
      saleId: sale.id,
    });
  }

  // Auto-cetak struk (fire window.print di halaman struk) — semua metode bayar.
  const checkoutKey = String(formData.get("checkout_key") ?? "");
  redirect(`/kasir/struk/${sale!.id}?print=1${checkoutKey ? `&draft_done=${encodeURIComponent(checkoutKey)}` : ""}`);
}
