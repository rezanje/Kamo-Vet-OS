"use client";

import { NumberInput } from "@/components/NumberInput";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { checkoutKasir } from "./checkout";
import { TanggalPembukuanJual } from "@/components/TanggalPembukuanJual";
import type { BatasMundurJual } from "@/lib/jual-tanggal-mundur";
import { cashierPriceFloorIssue } from "@/lib/cashier-price-floor";
import { tambahCustomerKasir } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { computeTotals, lineDiscount, linePromoApplied, matchPromos, type Promo } from "@/lib/pos-calc";
import { ringkasBannerPromo } from "@/lib/promo-banner";
import { PromoHariIniModal } from "./PromoHariIniModal";
import { diskonGolonganKeranjang, type AturanDiskon, type BarangDiskon } from "@/lib/harga-golongan";
import { pesanVoucherDitolak, potonganVoucher, type VoucherRow } from "@/lib/voucher";
import { bacaKode, pesanKampanyeDitolak, pesanVoucherLewatKampanye, promoDenganKode, type KodeKampanye } from "@/lib/kode-kampanye";
import { type PromoHitung } from "@/lib/promo-hitung";
import type { ItemUnit } from "@/lib/satuan";
import { hargaTingkat, type Tingkat } from "@/lib/harga-tingkat";
import { UlasanBadge, type StatusUlasan } from "@/components/UlasanBadge";
import type { ItemType } from "@/lib/barang";
import { bacaDraftKasir, kasirDraftKey, type KasirDraft } from "@/lib/pos-draft";
import type { PilihanPenjual } from "@/lib/penjual";
import { nomorHalamanKasirTerlihat } from "@/lib/kasir-halaman";
import { muatPelanggan, useCariPelanggan } from "@/components/useCariPelanggan";
import { PosPaymentFields } from "@/components/pos/PosPaymentFields";
import { resolvePosPayments, type PosPaymentPart } from "@/lib/pos-payments";
import { quotePosMerchantFees } from "@/lib/pos-merchant-fees";
import { roundPosMoney } from "@/lib/pos-money";
import { serviceLinePromos, aggregateServiceLines } from "@/lib/service-line-promos";
import { composedToLine, composeSyaratHasilCart } from "@/lib/promo-syarat-hasil-checkout";
import { quotePromoGuard, type PromoGuardResult } from "./promo-quote";
import type { SyaratHasilDef } from "@/lib/promo-syarat-hasil";
import { ServicePerformersField } from "@/components/ServicePerformersField";
import { bulkFillServicePerformers, emptyServicePerformers, type ServicePerformersInput } from "@/lib/service-performers";
import { KasirQuantityInput } from "./KasirQuantityInput";
import { kodeLoyaltiPemilikKasir, potonganKodeLoyaltiKasir, statusLoyaltiKasir } from "./loyalti-actions";
import { usePraLoyalti, useKodeLoyaltiPemilik } from "@/lib/use-loyalti-layar";
import { chipLoyalti, sisaBarisLoyalti } from "@/lib/grooming-loyalti";
import { ChipGroomingLoyalti } from "@/components/ChipGroomingLoyalti";
import { InfoVoucherLoyalti } from "@/components/InfoVoucherLoyalti";
import { TIER_BADGE } from "@/components/RingkasanPelangganKlinik";
import type { StatusLoyalti } from "@/lib/grooming-loyalti-server";
import { bawahModalBelumSah, JualBawahModalField } from "@/components/JualBawahModalField";
import { StokKurangDariPesan } from "@/components/StokKurangPopup";
import { stokKurangKasir } from "@/lib/stok-kasir";
import { angkaTampil } from "@/lib/stok-kurang";

const PETUNJUK_STOK_KURANG = "Barang dengan stok kurang tidak bisa dijual. Kurangi jumlahnya atau hapus barangnya. Kalau barangnya memang ada di rak, perbaiki stoknya dulu lewat Stok Opname.";

export type GroupComponentRow = {
  itemId: string; code: string; name: string;
  itemType: Exclude<ItemType, "Grup">;
  qty: number; unit: string; factor: number;
};

export type ItemRow = {
  id: string; code: string; name: string; itemType: ItemType;
  tindakanKategori?: string | null;
  harga: number; kategori: string; stok: number | null;
  // Aturan jual dari master barang (migrasi 0075).
  minJual?: number; diskonDefault?: number; substitusi?: string | null;
  // Satuan berjenjang; hanya diisi kalau barangnya punya lebih dari satu satuan.
  satuan?: ItemUnit[];
  /** Harga jual bertingkat menurut jumlah beli (meeting 14 Agustus). */
  tiers?: Tingkat[];
  /** Resep tetap Grup; harga tetap hanya berada di baris induk. */
  groupComponents?: GroupComponentRow[];
};
export type CustRow = {
  id: string; name: string; phone: string; points: number; tier: string | null; kategori: string;
  trx: number; belanja: number;
  diskonPersen?: number;      // diskon DASAR golongan (customer_categories)
  rupiahPerPoin?: number;     // belanja sebesar ini = 1 poin
  golonganId?: string | null; // kunci ke pengecualian diskon per produk (0082)
  ulasan?: StatusUlasan | null; // status ulasan terkini (mis. "Bintang 1 Google")
  catatanInternal?: string | null; // catatan bebas tim, khusus layar — tidak pernah dicetak
};
// Bentuknya sama persis dengan lib/voucher — layar kasir perlu syarat lengkapnya
// (plafon, minimal belanja, boleh gabung promo) untuk menolak SEBELUM bayar.
export type { VoucherRow } from "@/lib/voucher";
export type PromoRow = Promo & {
  valid_from?: string | null; valid_until?: string | null;
  auto_apply?: boolean;
};
export type CartLine = {
  row_key?: string; item_type?: ItemType; tindakanKategori?: string | null; service_performers?: ServicePerformersInput | null;
  item_id: string; nama: string; qty: number; harga: number;
  item_discount_type?: "nominal" | "percent" | null; item_discount_value?: number | null;
  minJual?: number;
  // Satuan yang dipilih kasir + faktornya ke satuan dasar. Barang yang sama boleh
  // muncul dua baris (1 dus + 3 pcs), makanya kunci baris bukan item_id saja.
  satuan?: string; faktor?: number; opsiSatuan?: ItemUnit[];
  /** Harga normal per satuan baris — dipakai saat qty turun di bawah tingkat lagi. */
  hargaNormal?: number;
  tiers?: Tingkat[];
  /** Stok saat barang dimasukkan — bahan peringatan. */
  stok?: number | null;
  groupComponents?: GroupComponentRow[];
  /** Jual di bawah modal (Owner/berizin, Persediaan): pilihan, teks "Lainnya", dan alasan akhir; server memeriksa hak ke database. */
  bawah_modal_pilih?: string; bawah_modal_teks?: string; bawah_modal_alasan?: string;
};

const rp = (n: number) => "Rp " + n.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const TANPA_PELANGGAN: CustRow[] = [];
const NO_SH_DEFS: SyaratHasilDef[] = [];
/** Advisory HPP check: how long paying may wait for the answer, and the pause before the single automatic retry. */
const GUARD_TIMEOUT_MS = 3000;
const GUARD_RETRY_MS = 1000;

// Kunci baris keranjang: barang + satuan.
const kunciBaris = (l: { item_id: string; satuan?: string; row_key?: string }) => l.row_key || `${l.item_id}|${l.satuan ?? ""}`;


export function KasirClient({
  branchName, items, customers = TANPA_PELANGGAN, vouchers: vouchersUmum, kodeKampanye: kodeKampanyeUmum = [], hariIni, draftContext, shiftId, promos = [], promoHitung = [], syaratHasil,
  aturanDiskon = {}, infoBarang = {}, salespeople = [], cashierName = "Akun login", error, replacementDraft, replacementId,
  groomingDoctorRequired = false, groomingApplies = true, bolehDiskon = true, bolehBawahModal = false, batasMundur = null,
}: {
  draftContext?: string; shiftId?: string; replacementDraft?: KasirDraft; replacementId?: string;
  branchName: string; items: ItemRow[];
  /**
   * Pelanggan yang sudah diketahui layar (opsional). Daftar lengkap TIDAK lagi dikirim:
   * pencarian & pemulihan draf memuat pelanggan dari server satu per satu.
   */
  customers?: CustRow[]; vouchers: VoucherRow[]; kodeKampanye?: KodeKampanye[]; hariIni: string;
  promos?: PromoRow[]; promoHitung?: PromoHitung[];
  /** Promo "syarat -> hasil" aktif + status flag picker. Hanya diisi server bila flag rilis DB menyala; tanpa ini layar persis seperti sebelumnya. */
  syaratHasil?: { defs: SyaratHasilDef[]; pickerReleased: boolean };
  aturanDiskon?: Record<string, AturanDiskon[]>;
  infoBarang?: Record<string, BarangDiskon>;
  salespeople?: PilihanPenjual[]; cashierName?: string;
  groomingDoctorRequired?: boolean;
  groomingApplies?: boolean;
  /** Diskon manual (potongan per barang & diskon total) hanya Owner/Admin — dibaca server dari izin Akses Grup. Diskon bawaan barang tetap jalan. */
  bolehDiskon?: boolean;
  bolehBawahModal?: boolean;
  /** Tanggal pembukuan mundur (Owner / peran berizin saja; null = tidak ada apa pun di layar). */
  batasMundur?: BatasMundurJual | null;
  error?: string;
}) {
  const [q, setQ] = useState("");
  const [kat, setKat] = useState("Semua");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 8;
  const [cartRaw, setCart] = useState<CartLine[]>([]);
  const [custQ, setCustQ] = useState("");
  const [cust, setCust] = useState<CustRow | null>(null);
  // Pelanggan yang sedang dimuat dari server (dipilih dari hasil cari / dipulihkan dari draf).
  // Id-nya tetap ikut disimpan ke draf supaya tidak hilang kalau halaman dimuat ulang.
  const [custMemuat, setCustMemuat] = useState<{ id: string; name: string } | null>(null);
  const [custErr, setCustErr] = useState<string | null>(null);
  const custReq = useRef(0);
  const [legacySalespersonId, setLegacySalespersonId] = useState("");
  const [bulkPerformers, setBulkPerformers] = useState<ServicePerformersInput>(emptyServicePerformers);
  const [diskon, setDiskon] = useState(0);
  const [diskonPct, setDiskonPct] = useState(false);
  const [poin, setPoin] = useState(0);
  const [voucher, setVoucher] = useState("");
  const [metode, setMetode] = useState("");
  const [bayar, setBayar] = useState(0);
  const [split, setSplit] = useState(false);
  const [merchantFeePercent, setMerchantFeePercent] = useState(0);
  const [payments, setPayments] = useState<PosPaymentPart[]>([{ method: "Tunai", amount: 0 }, { method: "Transfer", amount: 0 }]);
  const [showAddCust, setShowAddCust] = useState(false);
  const [addErr, setAddErr] = useState<string | null>(null);
  const [addPending, startAdd] = useTransition();
  const [checkoutKey, setCheckoutKey] = useState("");
  const draftSiap = useRef(false);
  const restoredDraftKey = useRef("");
  const draftKey = kasirDraftKey(replacementId ? `${draftContext}:replacement:${replacementId}` : draftContext);

  useEffect(() => {
    if (restoredDraftKey.current === draftKey) return;
    draftSiap.current = false;
    const draft = bacaDraftKasir(window.sessionStorage.getItem(draftKey)) ?? replacementDraft;
    const timer = window.setTimeout(() => {
      restoredDraftKey.current = draftKey;
      setCheckoutKey(draft?.checkoutKey ?? crypto.randomUUID());
      if (!draft) {
        draftSiap.current = true;
        return;
      }
      const customer = customers.find((c) => c.id === draft.customerId) ?? null;
      setCust(customer);
      setCustQ(customer?.name ?? "");
      if (!customer && draft.customerId) pilihCustomer({ id: draft.customerId, name: "" });
      setMetode(draft.metode);
      setMerchantFeePercent(draft.merchantFeePercent ?? 0);
      setSplit(draft.split ?? draft.metode === "Split");
      if (draft.payments?.length) setPayments(draft.payments);
      setDiskon(bolehDiskon ? draft.diskon : 0);
      setDiskonPct(draft.diskonPct);
      setLegacySalespersonId(draft.salespersonId);
      setPoin(draft.poin);
      setVoucher(draft.voucher);
      setBayar(draft.bayar);
      setCart(draft.cart.flatMap((line) => {
        const item = items.find((i) => i.id === line.item_id);
        if (!item) return [];
        const unit = line.satuan
          ? item.satuan?.find((u) => u.unit === line.satuan)
          : item.satuan?.[0];
        // Tanpa izin diskon manual: potongan dari draf lama dibuang, kecuali diskon bawaan barang itu sendiri.
        const bawaan = Number(item.diskonDefault) || 0;
        const potonganDraf = bolehDiskon || (line.item_discount_type === "percent" && bawaan > 0 && Number(line.item_discount_value) === bawaan)
          ? {} : bawaan > 0 ? { item_discount_type: "percent" as const, item_discount_value: bawaan } : { item_discount_type: null, item_discount_value: null };
        return [{
          ...line,
          ...potonganDraf,
          ...(bolehBawahModal ? {} : { bawah_modal_pilih: undefined, bawah_modal_teks: undefined, bawah_modal_alasan: undefined }),
          nama: item.name,
          item_type: item.itemType,
          tindakanKategori: item.tindakanKategori,
          service_performers: line.service_performers as ServicePerformersInput ?? emptyServicePerformers(),
          ...(item.itemType === "Jasa" ? { row_key: String(line.row_key || crypto.randomUUID()) } : {}),
          harga: unit?.sell_price ?? item.harga,
          hargaNormal: unit?.sell_price ?? item.harga,
          minJual: Math.max(1, Number(item.minJual) || 0),
          satuan: unit?.unit ?? line.satuan,
          faktor: unit?.factor ?? (Number(line.faktor) || 1),
          opsiSatuan: item.satuan,
          tiers: item.tiers ?? [],
          stok: item.stok,
          groupComponents: item.groupComponents,
        } as CartLine];
      }));
      draftSiap.current = true;
    }, 0);
    return () => window.clearTimeout(timer);
  }, [customers, items, salespeople, draftKey, replacementDraft, bolehDiskon, bolehBawahModal]);

  // Katalog baru dari server (mis. sesudah checkout ditolak, atau layar dimuat ulang tanpa
  // ganti tab) = harga master terbaru. Baris keranjang yang sudah ada ikut harga itu supaya
  // total di layar sama dengan yang ditagih server (checkout selalu memakai harga master).
  const [hargaBerubah, setHargaBerubah] = useState<string[]>([]);
  const katalogTerakhir = useRef(items);
  const cartTerakhir = useRef(cartRaw);
  cartTerakhir.current = cartRaw;
  useEffect(() => {
    if (katalogTerakhir.current === items) return;
    katalogTerakhir.current = items;
    if (!draftSiap.current) return;
    const { cart: baru, berubah } = sesuaikanHargaKeranjang(cartTerakhir.current, items);
    if (!berubah.length) return;
    setCart(baru);
    setHargaBerubah(berubah);
  }, [items]);

  useEffect(() => {
    if (!draftSiap.current) return;
    if (cartRaw.length === 0) {
      window.sessionStorage.removeItem(draftKey);
      return;
    }
    const draft: KasirDraft = {
      version: 1, savedAt: Date.now(), checkoutKey, customerId: cust?.id ?? custMemuat?.id ?? "", salespersonId: legacySalespersonId,
      metode, split, payments, ...(merchantFeePercent ? { merchantFeePercent } : {}), diskon, diskonPct, poin, voucher, bayar, cart: cartRaw,
    };
    window.sessionStorage.setItem(draftKey, JSON.stringify(draft));
  }, [cartRaw, cust?.id, custMemuat?.id, legacySalespersonId, metode, split, payments, merchantFeePercent, diskon, diskonPct, poin, voucher, bayar, draftKey, checkoutKey]);

  function pilihCustomer(hit: { id: string; name: string }) {
    const req = ++custReq.current;
    setCust(null); setCustErr(null); setPoin(0);
    setCustMemuat(hit);
    if (hit.name) setCustQ(hit.name);
    muatPelanggan<CustRow>(hit.id, "kasir").then((row) => {
      if (req !== custReq.current) return;
      setCustMemuat(null);
      if (!row) { setCustQ(""); setCustErr("Pelanggan tidak ditemukan lagi. Cari ulang."); return; }
      setCust(row); setCustQ(row.name);
    }).catch(() => {
      if (req !== custReq.current) return;
      setCustErr("Data pelanggan gagal dimuat. Pilih ulang dari hasil cari.");
      setCustMemuat(null);
    });
  }
  const lepasCustomer = (q: string) => {
    custReq.current++;
    setCustMemuat(null); setCustErr(null);
    setCustQ(q); setCust(null); setPoin(0);
  };

  const submitNewCust = (fd: FormData) => {
    setAddErr(null);
    startAdd(async () => {
      const res = await tambahCustomerKasir(fd);
      if (!res.ok) { setAddErr(res.error); return; }
      custReq.current++;
      setCustMemuat(null); setCustErr(null);
      setCust(res.customer);
      setCustQ(res.customer.name);
      setPoin(0);
      setShowAddCust(false);
    });
  };

  const kategoris = useMemo(() => ["Semua", ...new Set(items.map((i) => i.kategori))], [items]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((i) =>
      (kat === "Semua" || i.kategori === kat) &&
      (!s || i.name.toLowerCase().includes(s) || i.code.toLowerCase().includes(s))
    );
  }, [items, q, kat]);

  const totalPages = Math.max(1, Math.ceil(shown.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageRows = shown.slice(pageStart, pageStart + PAGE_SIZE);
  const pageNumbers = nomorHalamanKasirTerlihat(totalPages, safePage);

  // Pelanggan dicari di server sambil mengetik (bukan lagi dari daftar 10.000+ pelanggan
  // yang dulu dikirim utuh ke layar — penyebab kasir lambat/gagal dibuka).
  const cariCust = useCariPelanggan(custQ, !cust && !custMemuat);
  const custHits = cariCust.hits;

  // Barang masuk keranjang langsung memakai aturan masternya: qty mulai dari
  // minimum jual, dan diskon default terpasang sebagai persen (0 = tanpa diskon).
  const add = (it: ItemRow) =>
    setCart((c) => {
      // Barang masuk dengan satuan DASAR (opsi pertama) — kasir tinggal menggantinya
      // di keranjang kalau menjual per dus.
      const dasar = it.satuan?.[0];
      const baris: CartLine = {
        item_type: it.itemType,
        tindakanKategori: it.tindakanKategori,
        service_performers: emptyServicePerformers(),
        ...(it.itemType === "Jasa" ? { row_key: crypto.randomUUID() } : {}),
        item_id: it.id, nama: it.name, qty: 0, harga: dasar?.sell_price ?? it.harga,
        hargaNormal: dasar?.sell_price ?? it.harga,
        minJual: Math.max(1, Number(it.minJual) || 0),
        satuan: dasar?.unit, faktor: dasar?.factor ?? 1, opsiSatuan: it.satuan,
        tiers: it.tiers ?? [],
        stok: it.stok,
        groupComponents: it.groupComponents,
      };
      const k = kunciBaris(baris);
      const ex = c.find((l) => kunciBaris(l) === k);
      if (ex) return c.map((l) => (kunciBaris(l) === k ? { ...l, qty: l.qty + 1 } : l));
      const disk = Number(it.diskonDefault) || 0;
      return [...c, {
        ...baris, qty: baris.minJual!,
        ...(disk > 0 ? { item_discount_type: "percent" as const, item_discount_value: disk } : {}),
      }];
    });
  const setQty = (k: string, d: number) =>
    setCart((c) => c.flatMap((l) => (kunciBaris(l) === k ? (l.qty + d <= 0 ? [] : [{ ...l, qty: l.qty + d }]) : [l])));
  const removeLine = (k: string) => setCart((c) => c.filter((l) => kunciBaris(l) !== k));
  const setPot = (k: string, val: number) =>
    setCart((c) => c.map((l) => (kunciBaris(l) === k ? { ...l, item_discount_value: Math.max(0, val), item_discount_type: l.item_discount_type ?? "nominal" } : l)));
  const togglePotType = (k: string) =>
    setCart((c) => c.map((l) => (kunciBaris(l) === k ? { ...l, item_discount_type: l.item_discount_type === "percent" ? "nominal" : "percent" } : l)));

  // Ganti satuan: harga ikut satuan yang dipilih. Kalau satuan tujuan sudah ada
  // barisnya, qty-nya digabung supaya tidak ada dua baris identik.
  const setSatuan = (k: string, unit: string) =>
    setCart((c) => {
      const baris = c.find((l) => kunciBaris(l) === k);
      const opsi = baris?.opsiSatuan?.find((o) => o.unit === unit);
      if (!baris || !opsi) return c;
      const baru = { ...baris, satuan: opsi.unit, faktor: opsi.factor, harga: opsi.sell_price, hargaNormal: opsi.sell_price };
      const kBaru = kunciBaris(baru);
      const lain = c.filter((l) => kunciBaris(l) !== k);
      const bentrok = lain.find((l) => kunciBaris(l) === kBaru);
      return bentrok
        ? lain.map((l) => (kunciBaris(l) === kBaru ? { ...l, qty: l.qty + baru.qty } : l))
        : c.map((l) => (kunciBaris(l) === k ? baru : l));
    });

  // Harga bertingkat: harga baris TURUNAN dari qty — begitu jumlahnya menyentuh
  // tingkat berikutnya, harganya ikut turun (permintaan Bu Nisa, meeting 14
  // Agustus). Sengaja diturunkan, bukan disimpan di state, supaya tidak ada dua
  // sumber kebenaran harga di keranjang. Server tetap menghitung ulang saat bayar.
  const cart = useMemo(() => cartRaw.map((l) => {
    if (!l.tiers?.length) return l;
    const faktor = Number(l.faktor) || 1;
    const normal = Number(l.hargaNormal ?? l.harga) || 0;
    const perDasar = hargaTingkat((l.item_type === "Jasa" ? cartRaw.filter(row => row.item_id === l.item_id && row.satuan === l.satuan).reduce((sum,row) => sum + row.qty,0) : l.qty) * faktor, l.tiers, normal / faktor);
    const hargaTier = Math.round(perDasar * faktor);
    return hargaTier < Math.round(normal) ? { ...l, harga: hargaTier } : l;
  }), [cartRaw]);

  // Promo otomatis (migrasi 0079): dihitung ulang tiap isi keranjang berubah.
  // Angka di sini cuma untuk DITAMPILKAN — server menghitung ulang saat bayar.
  // Kode kampanye (C05) yang terikat promo membuat promo itu ikut dipotong di sini.
  // Daftar umum dari server TIDAK memuat kode loyalti siapa pun; kode milik pelanggan yang dipilih ditambahkan begitu pelanggan dipilih.
  const milikLoyalti = useKodeLoyaltiPemilik(cust?.id, kodeLoyaltiPemilikKasir);
  const kodeKampanye = useMemo(() => (milikLoyalti.kodeKampanye.length ? [...kodeKampanyeUmum, ...milikLoyalti.kodeKampanye] : kodeKampanyeUmum), [kodeKampanyeUmum, milikLoyalti]);
  const vouchers = useMemo(() => (milikLoyalti.vouchers.length ? [...vouchersUmum, ...milikLoyalti.vouchers] : vouchersUmum), [vouchersUmum, milikLoyalti]);
  const kodeTerbaca = useMemo(() => bacaKode(voucher, kodeKampanye), [voucher, kodeKampanye]);
  const promoKodeId = kodeTerbaca.promoId;
  const promoEfektif = useMemo(() => promoDenganKode(promoHitung, kodeTerbaca.promoId), [promoHitung, kodeTerbaca]);
  const legacyPromoRows = useCallback((lines: CartLine[], only?: string) => serviceLinePromos(only === undefined ? promoEfektif : promoEfektif.filter((p) => p.id === only), lines.map(line => {
    const unit = items.find(item => item.id === line.item_id)?.satuan?.find(unit => unit.unit === line.satuan);
    return {...line, officialPrice: unit?.sell_price, faktor: unit?.factor, manualOverride: line.harga !== unit?.sell_price};
  })), [promoEfektif, items]);
  // VOUCHER LOYALTI BERDIRI SENDIRI (Andri 8 Des 2026): baris grooming yang ditebus ditanyakan ke database dari harga KOTOR (promo 0) lalu DIKELUARKAN dari promo, diskon golongan, dan poin
  // (sama dengan server). Selama jawaban belum datang: tidak ada baris dikeluarkan dan potongan voucher 0 (total di layar lebih TINGGI, tidak pernah lebih rendah).
  const vLyl = kodeTerbaca.voucherCode ? vouchers.find((x) => x.code === kodeTerbaca.voucherCode) : undefined;
  const praLoyalti = usePraLoyalti({ kode: vLyl && cust?.id && /^LYLV-/i.test(vLyl.code) ? vLyl.code : null, customerId: cust?.id ?? null, ambil: potonganKodeLoyaltiKasir,
    lines: cart.map((l) => ({ item_id: l.item_id ?? null, qty: l.qty, harga: l.harga, promo: 0, item_discount_value: l.item_discount_value ?? null, item_discount_type: l.item_discount_type ?? null })) });
  const barisLyl = praLoyalti && praLoyalti.baris !== null && praLoyalti.baris < cart.length ? praLoyalti.baris : null;
  const cartPromo = useMemo(() => (barisLyl === null ? cart : cart.filter((_, i) => i !== barisLyl)), [cart, barisLyl]);
  const potonganLegacy = useMemo(() => legacyPromoRows(cartPromo), [legacyPromoRows, cartPromo]);
  // Promo "syarat -> hasil" (bundling ala Accurate): hanya bila server mengirim definisinya (flag rilis DB menyala). Promo yang
  // bentrok dimenangkan yang lebih hemat bagi pelanggan; kode kampanye yang memaksa satu promo mematikannya; kasir bisa "Tanpa promo".
  // Angka di sini cuma untuk DITAMPILKAN, server menghitung ulang dan memecah baris yang diklaim.
  // Pemilih promo (flag promo_picker): "auto" | "none" (Tanpa promo) | <id promo> = HANYA promo itu. Server menghitung ulang dan menolak pilihan basi.
  const [pilihan, setPilihan] = useState("auto");
  const [catatanPilihan, setCatatanPilihan] = useState("");
  const [guard, setGuard] = useState<(PromoGuardResult & { sig: string; error: boolean }) | null>(null);
  const shDefs = kodeTerbaca.promoId ? NO_SH_DEFS : (syaratHasil?.defs ?? NO_SH_DEFS);
  const modePromo: "auto" | "tanpa" | "pilih" = pilihan === "none" ? "tanpa" : pilihan === "auto" ? "auto" : "pilih";
  const legacyDaftar = useMemo(() => promoEfektif.map((p) => ({ id: p.id, name: p.name })), [promoEfektif]);
  const guardSig = useMemo(() => JSON.stringify([pilihan, cartPromo.map((l) => [l.item_id, l.satuan ?? "", l.qty, l.harga, l.item_discount_type ?? "", l.item_discount_value ?? 0])]), [pilihan, cartPromo]);
  const guardIni = guard && guard.sig === guardSig ? guard : null;
  const dikecualikan = guardIni?.excluded.map((e) => e.promo_id) ?? [];
  const komposisi = useMemo(() => shDefs.length === 0 ? null : composeSyaratHasilCart({
    rows: cartPromo.map(line => ({ ...line, officialPrice: line.hargaNormal ?? items.find(item => item.id === line.item_id)?.satuan?.find(unit => unit.unit === line.satuan)?.sell_price, minSellBase: line.minJual ?? 0 })),
    defs: shDefs, legacy: (list, only) => legacyPromoRows(list as unknown as CartLine[], only), mode: modePromo, pickId: modePromo === "pilih" ? pilihan : null,
    excludedIds: dikecualikan, legacyPromos: legacyDaftar, withAlternatives: true,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [shDefs, cartPromo, items, legacyPromoRows, modePromo, pilihan, legacyDaftar, guardIni]);
  // Hadiah di bawah modal (HPP) tidak diketahui layar: server dimintai pendapat (hanya penasihat). Pembayaran ditahan HANYA selama jawaban
  // benar-benar ditunggu (paling lama GUARD_TIMEOUT_MS). Bila cek gagal / lewat batas waktu, kasir tidak dikunci: dicoba ulang otomatis sekali,
  // ada tombol "Coba lagi", dan server tetap penentu (melepas promo di bawah modal sendiri dengan catatan, menolak angka layar yang basi).
  const perluGuard = !!komposisi && komposisi.strategy === "syarat_hasil";
  const guardMenunggu = perluGuard && !guardIni;
  const guardGagal = perluGuard && !!guardIni?.error;
  const guardOk = !!guardIni && !guardIni.error;
  const [guardUlang, setGuardUlang] = useState(0);
  const guardCoba = useRef({ sig: "", otomatis: 0 });
  useEffect(() => {
    if (!perluGuard || guardOk) return;
    let batal = false;
    let batas: ReturnType<typeof setTimeout> | undefined, ulang: ReturnType<typeof setTimeout> | undefined;
    if (guardCoba.current.sig !== guardSig) guardCoba.current = { sig: guardSig, otomatis: 0 };
    const habis = new Promise<never>((_, tolak) => { batas = setTimeout(() => tolak(new Error("timeout")), GUARD_TIMEOUT_MS); });
    Promise.race([quotePromoGuard({ cart: cartPromo.map((l) => ({ item_id: l.item_id, satuan: l.satuan, qty: l.qty, harga: l.harga, item_discount_type: l.item_discount_type ?? null, item_discount_value: l.item_discount_value ?? null })), pick: pilihan }), habis])
      .then((r) => { if (!batal) setGuard({ ...r, sig: guardSig, error: false }); })
      .catch(() => {
        if (batal) return;
        setGuard({ excluded: [], notes: [], waiverPromoIds: [], sig: guardSig, error: true });
        if (guardCoba.current.otomatis < 1) { guardCoba.current.otomatis += 1; ulang = setTimeout(() => { if (!batal) setGuardUlang((n) => n + 1); }, GUARD_RETRY_MS); }
      })
      .finally(() => clearTimeout(batas));
    return () => { batal = true; clearTimeout(batas); clearTimeout(ulang); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [perluGuard, guardSig, guardOk, guardUlang]);
  // Pilihan yang tidak berlaku lagi (isi keranjang berubah / hadiah di bawah modal): kembali otomatis dengan penjelasan (tidak diam-diam).
  const pilihanHilang = !!komposisi && modePromo === "pilih" && !komposisi.pick.ok;
  if (pilihanHilang) { // "adjust state while rendering": settles immediately because the pick becomes "auto"
    const turun = guardIni?.excluded.find((e) => e.promo_id === pilihan);
    setCatatanPilihan(turun ? `Promo "${turun.name ?? "pilihan"}" tidak bisa dipakai: hadiah di bawah modal. Kembali ke Otomatis.` : "Promo yang dipilih tidak berlaku lagi untuk isi keranjang. Kembali ke Otomatis.");
    setPilihan("auto");
  }
  const potonganPromo = useMemo(() => komposisi
    ? komposisi.rows.flatMap((r, lineIndex) => (r.promo_id && r.promo_discount > 0 ? [{ lineIndex, potongan: r.promo_discount, promoId: r.promo_id, promoName: r.promo_name ?? "" }] : []))
    : potonganLegacy, [komposisi, potonganLegacy]);
  const promoPerItem = useMemo(
    () => new Map(potonganLegacy.map((p) => [p.lineIndex, p])),
    [potonganLegacy],
  );
  // Baris keranjang + potongan promonya, dipakai semua perhitungan di bawah (bila ada klaim: baris yang sudah dipecah seperti di server).
  const cartHitung = useMemo(() => {
    const dasar = komposisi
      ? komposisi.rows.map((r) => composedToLine(r, false) as unknown as CartLine & { promo_discount: number })
      : cartPromo.map((l,index) => ({ ...l, promo_discount: promoPerItem.get(index)?.potongan ?? 0 }));
    // baris yang ditebus voucher loyalti dipasang kembali di akhir TANPA promo (sama dengan server)
    return barisLyl === null ? dasar : [...dasar, { ...cart[barisLyl], promo_discount: 0 }];
  }, [cart, cartPromo, barisLyl, promoPerItem, komposisi]);

  // Stok tidak boleh minus (10 Nov 2026): barang yang stoknya kurang menahan tombol Bayar.
  // Angka stok di layar diambil saat barang masuk keranjang; database memeriksa ulang saldo
  // terkini saat bayar. Harga jual diverifikasi terhadap HPP FIFO aktif oleh server.
  const stokKurang = useMemo(() => stokKurangKasir(cart), [cart]);

  // Urutan kalkulasi (§6): diskon item → diskon transaksi + voucher → poin (lihat lib/pos-calc).
  const subtotal = cartHitung.reduce((a, l) => a + l.qty * l.harga, 0);
  const itemDiscTotal = cartHitung.reduce((a, l) => a + lineDiscount(l), 0);
  // Yang benar-benar terpakai dari promo (diskon manual kasir menang atas promo).
  const promoTerpakai = cartHitung.reduce((a, l) => a + linePromoApplied(l), 0);
  // Banner "Promo diterapkan" memakai angka yang BENAR-BENAR masuk total; promo yang kalah dari diskon barang dijelaskan terpisah.
  const bannerPromo = useMemo(() => komposisi
    ? ringkasBannerPromo(komposisi.applied, komposisi.rows as unknown as Parameters<typeof ringkasBannerPromo>[1])
    : null, [komposisi]);
  const afterItems = subtotal - itemDiscTotal;
  const diskonVal = !bolehDiskon ? 0 : diskonPct ? Math.round((afterItems * diskon) / 100) : diskon;
  // Diskon golongan dihitung server saat bayar; di sini hanya DITAMPILKAN supaya
  // angka di layar sama dengan yang ditagih — kalau beda, uang kembalian salah.
  // Per baris, karena sejak 0082 tiap barang bisa punya persen sendiri.
  const infoMap = useMemo(() => new Map(Object.entries(infoBarang)), [infoBarang]);
  const diskonKategori = useMemo(
    () => diskonGolonganKeranjang(
      aggregateServiceLines(barisLyl === null ? (komposisi ? cartHitung : cart) : (komposisi ? cartHitung.slice(0, -1) : cartPromo)), cust?.golonganId ? (aturanDiskon[cust.golonganId] ?? []) : [],
      cust?.diskonPersen ?? 0, infoMap,
    ),
    [cart, cartPromo, barisLyl, cartHitung, komposisi, cust, aturanDiskon, infoMap],
  );
  const v = kodeTerbaca.voucherCode ? vouchers.find((x) => x.code === kodeTerbaca.voucherCode) : undefined;
  const kampanye = kodeTerbaca.kampanye;
  const tolakKampanye = kampanye ? pesanKampanyeDitolak(kampanye,
    promoEfektif.some((p) => p.id === promoKodeId), potonganPromo.some((h) => h.promoId === promoKodeId)) : null;
  // Syarat keranjang diperiksa di layar juga supaya kasir tahu SEBELUM menekan
  // bayar — kalau hanya di server, pelanggan sudah terlanjur diberi tahu totalnya.
  const tolakVoucher = voucher.trim() === "" ? null : tolakKampanye ?? pesanVoucherLewatKampanye(kodeTerbaca, kodeKampanye) ?? (kampanye && !kampanye.voucher_code ? null : pesanVoucherDitolak(v ?? null, hariIni, {
    dasar: afterItems,
    adaPromoOtomatis: komposisi ? komposisi.hitCount > 0 : potonganPromo.length > 0,
    customerId: cust?.id ?? null,
    categoryId: cust?.golonganId ?? null,
  }));
  // GROOMING LOYALTI V1: kode voucher LYLV-... (di balik kode kampanye LYL-...) hanya memotong SATU baris grooming termurah; jumlahnya dari database (RPC baca)
  // supaya total di layar sama dengan yang ditagih server. Selama jawaban belum datang, potongan ditampilkan 0 (total lebih tinggi, bukan lebih rendah). Kode lain: tidak ada panggilan.
  const loyaltiBatas = praLoyalti === null ? null : praLoyalti.potongan;   // jawaban database (harga KOTOR baris yang bersih); null = bukan kode loyalti
  const voucherLama = v && !tolakVoucher ? potonganVoucher(afterItems, v) : 0;
  const voucherVal = loyaltiBatas === null ? voucherLama : Math.min(voucherLama, loyaltiBatas);
  // Chip status kartu (kode voucher aktif ditampilkan supaya kasir dapat mengetiknya). Program mati / gagal baca = tidak tampil.
  const [kartuLoyalti, setKartuLoyalti] = useState<{ id: string; s: StatusLoyalti } | null>(null);
  useEffect(() => {
    if (!cust?.id) return;
    const id = cust.id; let batal = false;
    statusLoyaltiKasir(id).then((s) => { if (!batal) setKartuLoyalti({ id, s }); }).catch(() => { if (!batal) setKartuLoyalti(null); });
    return () => { batal = true; };
  }, [cust?.id]);
  const chipKartu = cust?.id && kartuLoyalti?.id === cust.id ? chipLoyalti(kartuLoyalti.s) : null;
  const voucherInvalid = tolakVoucher !== null;
  const totals = computeTotals(cartHitung, diskonVal + diskonKategori, voucherVal, 0);
  const sisaLyl = barisLyl === null ? 0 : sisaBarisLoyalti(cart[barisLyl].qty, cart[barisLyl].harga, voucherVal);   // poin tidak boleh menyentuh sisa baris yang ditebus
  const maxPoin = cust ? Math.min(cust.points, Math.max(0, Math.floor(totals.total) - sisaLyl)) : 0;
  const poinUsed = Math.min(poin, maxPoin);
  const total = roundPosMoney(computeTotals(cartHitung, diskonVal + diskonKategori, voucherVal, poinUsed).total);
  const zeroPriceIssue = cashierPriceFloorIssue(cartHitung, total, cartHitung.map(() => 0), [], [],
    barisLyl === null ? null : { index: cartHitung.length - 1, potongan: voucherVal });   // baris yang ditebus selalu dipasang terakhir di cartHitung
  // Promo di bawah modal (izin Owner) tidak boleh digabung potongan tingkat-struk (voucher/poin/diskon total/golongan): aturan yang sama dengan database.
  const waiverGabung = (guardIni?.waiverPromoIds.length ?? 0) > 0 && total < roundPosMoney(afterItems);
  const kembali = Math.max(0, bayar - total);
  const kurang = metode === "Tunai" && bayar < total;
  let paymentValid = true;
  let feeTotal = 0;
  let finalTotal = total;
  try {
    const quote = quotePosMerchantFees({ total, method: split ? "Split" : metode, payments: split ? payments : [], feePercent: split ? 0 : merchantFeePercent });
    feeTotal = quote.feeTotal;
    finalTotal = quote.total;
    resolvePosPayments({ total: quote.total, method: split ? "Split" : metode, bayar, payments: split ? quote.parts : [] });
  } catch { paymentValid = false; }
  // Minimum jual dari master: kasir tidak boleh menjual di bawahnya.
  // Minimum jual dicatat dalam satuan DASAR, jadi bandingkan setelah dikali faktor —
  // 1 dus isi 12 tidak boleh ditolak hanya karena angkanya "1".
  const dibawahMin = cart.filter((l) => (l.minJual ?? 0) > 1 && l.qty * (l.faktor ?? 1) < (l.minJual ?? 0));
  const canPay = cart.length > 0 && stokKurang.length === 0 && (split || !!metode) && paymentValid && !voucherInvalid && !!cust && dibawahMin.length === 0 && !zeroPriceIssue
    && !guardMenunggu && !waiverGabung && !pilihanHilang && !(bolehBawahModal && cart.some(bawahModalBelumSah));

  // Reminder Promo (§6): non-blocking, muncul lagi saat isi cart berubah setelah di-dismiss.
  // Promo yang sudah dipotong otomatis tidak perlu diingatkan lagi — kasir sudah
  // melihat potongannya di rincian. Reminder hanya untuk promo yang masih manual.
  const promoHits = useMemo(
    () => matchPromos(promos.filter((p) => !p.auto_apply), cart),
    [promos, cart],
  );
  const [dismissedAtCartLen, setDismissedAtCartLen] = useState<number | null>(null);
  const promoDismissed = dismissedAtCartLen === cart.length;
  const [showPromoList, setShowPromoList] = useState(false);

  // Promo yang sedang berjalan muncul sendiri sekali sehari per cabang, tanpa harus
  // diklik dulu. Kasir shift pagi sering tidak tahu ada promo baru dari pusat, dan
  // promo yang tidak diketahui kasir sama saja dengan promo yang tidak ada.
  useEffect(() => {
    if (promos.length === 0) return;
    const kunci = `promo-dilihat:${branchName}:${hariIni}`;
    try {
      if (window.localStorage.getItem(kunci)) return;
      window.localStorage.setItem(kunci, "1");
    } catch {
      // Mode penyamaran / storage diblokir: popupnya muncul tiap buka layar.
      // Lebih baik sedikit mengganggu daripada promo tidak pernah terlihat.
    }
    // Ditunda satu tick supaya layar kasir selesai tergambar dulu — popup yang
    // muncul di tengah render pertama membuat daftar barang berkedip.
    const timer = window.setTimeout(() => setShowPromoList(true), 0);
    return () => window.clearTimeout(timer);
  }, [promos.length, branchName, hariIni]);

  return (
    <>
      {replacementId && <div className="p2ban">Transaksi pengganti dari penjualan yang dibatalkan. Barang dan jumlah sudah diisi. Diskon, poin, dan voucher perlu ditentukan ulang; periksa harga serta pembayaran sebelum menyimpan.</div>}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}
      {/* Penolakan stok dari server (sale_stock_assert_available) naik jadi popup. */}
      <StokKurangDariPesan pesan={error} petunjuk={PETUNJUK_STOK_KURANG} />


      {/* DATA CUSTOMER strip */}
      <div className="card" style={{ marginBottom: 12, display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
        <div style={{ minWidth: 230, position: "relative" }}>
          <div style={{ fontSize: 9, fontWeight: 700, color: "var(--posb)", letterSpacing: ".05em", marginBottom: 4 }}>DATA CUSTOMER</div>
          <div style={{ position: "relative" }}>
            <input className="fi" placeholder="Masukkan nomor HP / nama..." value={custQ}
              onChange={(e) => lepasCustomer(e.target.value)} />
            {(cust || custMemuat) && <i className="ti ti-x" onClick={() => lepasCustomer("")}
              style={{ position: "absolute", right: 8, top: 8, cursor: "pointer", color: "var(--td)" }} />}
          </div>
          {custHits.length > 0 && (
            <div style={{ position: "absolute", zIndex: 20, top: "100%", left: 0, right: 0, background: "#fff", border: ".5px solid var(--bd)", borderRadius: 7, marginTop: 3, boxShadow: "0 4px 12px rgba(0,0,0,.12)" }}>
              {custHits.map((c) => (
                <div key={c.id} onClick={() => pilihCustomer(c)}
                  style={{ padding: "7px 10px", cursor: "pointer", fontSize: 11.5, borderBottom: ".5px solid var(--bd)" }}>
                  {c.name} <span style={{ color: "var(--td)" }}>· {c.phone}</span>
                </div>
              ))}
            </div>
          )}
          {custMemuat && (
            <div role="status" style={{ fontSize: 11, color: "var(--td)", marginTop: 5 }}>Memuat data customer…</div>
          )}
          {!custMemuat && custErr && (
            <div role="alert" style={{ fontSize: 11, color: "#b91c1c", marginTop: 5 }}>{custErr}</div>
          )}
          {!cust && !custMemuat && cariCust.terlaluPendek && (
            <div role="status" style={{ fontSize: 11, color: "var(--td)", marginTop: 5 }}>Ketik minimal 2 huruf/angka.</div>
          )}
          {!cust && !custMemuat && cariCust.memuat && custHits.length === 0 && (
            <div role="status" style={{ fontSize: 11, color: "var(--td)", marginTop: 5 }}>Mencari…</div>
          )}
          {!cust && !custMemuat && cariCust.gagal && (
            <div role="alert" style={{ fontSize: 11, color: "#b91c1c", marginTop: 5 }}>{cariCust.gagal}</div>
          )}
          {!cust && !custMemuat && !cariCust.memuat && !cariCust.gagal && !cariCust.terlaluPendek && custQ.trim() && custHits.length === 0 && (
            <div role="status" style={{ fontSize: 11, color: "var(--td)", marginTop: 5 }}>
              Customer tidak ditemukan. Coba nama atau nomor HP lain.
            </div>
          )}
        </div>
        <button type="button" onClick={() => { setAddErr(null); setShowAddCust(true); }}
          className="btn-def" style={{ padding: "6px 12px", fontSize: 11, display: "inline-flex", alignItems: "center", gap: 5, borderColor: "var(--posb)", color: "var(--posb)" }}>
          <i className="ti ti-user-plus" /> Customer Baru
        </button>
        {cust ? (
          <>
            <CustStat icon="ti-user" label={cust.name} sub={cust.phone} />
            {chipKartu ? <div style={{ flexBasis: "100%" }}><ChipGroomingLoyalti chip={chipKartu} /></div> : null}
            <CustStat icon="ti-star" label={`${cust.points.toLocaleString("id-ID")} Poin`} sub="Jumlah poin" accent />
            <div style={{ textAlign: "center" }}>
              <span className="bge" style={{ ...(TIER_BADGE[cust.tier ?? "New"] ?? { bg: "#f3f4f6", color: "#6b7280" }), fontSize: 11, padding: "3px 12px" }}>
                <i className="ti ti-award" style={{ marginRight: 4 }} />{cust.tier ?? "New"}
              </span>
              <div style={{ fontSize: 9, color: "var(--td)", marginTop: 3 }}>Tier</div>
            </div>
            <div style={{ textAlign: "center" }}>
              <span className="bge" style={{ background: "#eff6ff", color: "var(--posb)", fontSize: 11, padding: "3px 12px" }}>
                {cust.kategori}
              </span>
              <div style={{ fontSize: 9, color: "var(--td)", marginTop: 3 }}>Kategori</div>
            </div>
            {cust.ulasan && (
              <div style={{ textAlign: "center" }}>
                <UlasanBadge s={cust.ulasan} />
                <div style={{ fontSize: 9, color: "var(--td)", marginTop: 3 }}>Status ulasan</div>
              </div>
            )}
            <CustStat icon="ti-shopping-bag" label={`${cust.trx}x · ${rp(cust.belanja)}`} sub="Total transaksi" />
            <CustStat icon="ti-trending-up" label={rp(cust.trx ? cust.belanja / cust.trx : 0)} sub="Rata-rata transaksi" />
            {cust.catatanInternal && (
              <div title={cust.catatanInternal} data-testid="kasir-catatan-internal"
                style={{ display: "flex", alignItems: "center", gap: 8, maxWidth: 320, padding: "4px 10px", borderRadius: 8, background: "#fff7ed", border: ".5px solid #fdba74" }}>
                <i className="ti ti-note" style={{ fontSize: 18, color: "#c2410c" }} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11.5, fontWeight: 600, color: "#9a3412", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {cust.catatanInternal}
                  </div>
                  <div style={{ fontSize: 9, color: "var(--td)" }}>Catatan internal · tidak tercetak</div>
                </div>
              </div>
            )}
          </>
        ) : (
          <span style={{ fontSize: 11, color: "#b91c1c" }}><i className="ti ti-alert-circle" style={{ marginRight: 3 }} />Pilih atau tambah pelanggan dulu — wajib diisi sebelum bayar.</span>
        )}
      </div>

      <div className="kpos-workspace">
        {/* DAFTAR PRODUK */}
        <div className="card" style={{ padding: 0 }}>
          <div style={{ padding: "13px 15px 10px", display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--posb)", letterSpacing: ".03em" }}>DAFTAR PRODUK</span>
            <span style={{ fontSize: 9.5, color: "var(--td)" }}>{branchName}</span>
            <button type="button" onClick={() => setShowPromoList(true)}
              className="btn-def" style={{ padding: "4px 11px", fontSize: 10.5, display: "inline-flex", alignItems: "center", gap: 5, borderColor: "var(--posb)", color: "var(--posb)" }}>
              <i className="ti ti-speakerphone" /> Promo Hari Ini
              {promos.length > 0 && (
                <span style={{ background: "var(--posb)", color: "#fff", borderRadius: 999, fontSize: 9, fontWeight: 700, padding: "1px 6px" }}>{promos.length}</span>
              )}
            </button>
            <div style={{ marginLeft: "auto", position: "relative", width: 240 }}>
              <input className="fi" placeholder="Cari nama / kode barang..." value={q}
                onChange={(e) => { setQ(e.target.value); setPage(1); }} style={{ fontSize: 11, paddingRight: 26 }} />
              <i className="ti ti-search" style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", color: "var(--td)", fontSize: 12 }} />
            </div>
          </div>
          <div style={{ padding: "0 15px 10px", borderBottom: ".5px solid var(--bd)" }}>
            <div style={{ width: "100%", maxWidth: 320 }}>
              <label className="flab" htmlFor="kasir-category-filter">Kategori produk</label>
              <select id="kasir-category-filter" className="fi" value={kat}
                onChange={(event) => { setKat(event.target.value); setPage(1); }}>
                {kategoris.map((kategori) => <option key={kategori} value={kategori}>{kategori}</option>)}
              </select>
            </div>
          </div>
          <div style={{ overflowX: "auto" }}>
            <table className="tbl">
              <thead>
                <tr>
                  <th style={{ width: 34 }}>No.</th><th>Kode Barang</th><th>Nama Barang</th><th>Kategori</th>
                  <th style={{ textAlign: "right" }}>Harga</th><th style={{ textAlign: "center" }}>Stok</th><th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {pageRows.map((it, i) => (
                  // Seluruh baris jadi tombol tambah — kasir tidak perlu membidik
                  // ikon "+" kecil di ujung kanan. Tombolnya tetap ada sebagai
                  // penanda visual bahwa baris ini bisa diklik.
                  <tr key={it.id} onClick={() => add(it)} style={{ cursor: "pointer" }} title={`Tambah ${it.name}`}>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{pageStart + i + 1}</td>
                    <td style={{ fontFamily: "monospace", fontSize: 10.5, color: "var(--tm)" }}>{it.code}</td>
                    <td style={{ fontSize: 11.5, fontWeight: 500 }}>
                      {it.name}
                      {/* Barang kosong: tawarkan penggantinya langsung, jangan biarkan
                          kasir bilang "habis" padahal ada substitusinya di rak. */}
                      {it.stok != null && it.stok <= 0 && it.substitusi && (
                        <div style={{ fontSize: 9.5, color: "#b55a35" }}>
                          <i className="ti ti-arrow-right" /> ganti: {it.substitusi}
                        </div>
                      )}
                      {(it.minJual ?? 0) > 1 && (
                        <div style={{ fontSize: 9.5, color: "var(--td)" }}>min beli {it.minJual}</div>
                      )}
                      {it.itemType === "Grup" && (
                        <div style={{ marginTop: 2 }}>
                          <span className="bge" style={{ background: "#ede9fe", color: "#6b21a8", fontSize: 8.5 }}>Grup</span>
                          {it.groupComponents?.map((component) => (
                            <div key={`${component.itemId}:${component.unit}`} style={{ fontSize: 9, color: "var(--td)", marginTop: 1 }}>
                              ↳ {component.qty} {component.unit} {component.name}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{it.kategori}</td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(it.harga)}</td>
                    <td style={{ textAlign: "center", fontSize: 11, color: it.stok != null && it.stok <= 0 ? "#b91c1c" : it.stok != null && it.stok < 10 ? "#b55a35" : "var(--tm)" }}>
                      {it.stok == null ? "—" : it.stok}
                    </td>
                    <td style={{ textAlign: "center" }}>
                      {/* stopPropagation: tanpa ini klik tombol ikut memicu klik
                          baris di atasnya → barang masuk keranjang dua kali. */}
                      <button type="button" onClick={(e) => { e.stopPropagation(); add(it); }} className="btn-acc" style={{ padding: "3px 8px", fontSize: 11, background: "var(--posb)" }} title="Tambah"><i className="ti ti-plus" /></button>
                    </td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", color: "var(--td)", padding: "18px 0", fontSize: 11 }}>Produk tidak ditemukan.</td></tr>}
              </tbody>
            </table>
          </div>
          {totalPages > 1 && (
            <div style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 4, padding: "11px 0" }}>
              <button type="button" className="kpos-pagebtn" disabled={safePage === 1} onClick={() => setPage(safePage - 1)}>
                <i className="ti ti-chevron-left" />
              </button>
              {pageNumbers.map((n, index) => n === "…" ? (
                <span key={`ellipsis-${index}`} style={{ padding: "0 2px", color: "var(--td)", fontSize: 12 }}>…</span>
              ) : (
                <button key={n} type="button" className={`kpos-pagebtn ${n === safePage ? "on" : ""}`} onClick={() => setPage(n)}>{n}</button>
              ))}
              <button type="button" className="kpos-pagebtn" disabled={safePage === totalPages} onClick={() => setPage(safePage + 1)}>
                <i className="ti ti-chevron-right" />
              </button>
            </div>
          )}
        </div>

        {/* KERANJANG BELANJA */}
        <form action={checkoutKasir} className="card">
          {shiftId && <input type="hidden" name="operationalShiftId" value={shiftId} />}
          <input type="hidden" name="checkout_key" value={checkoutKey} />
          <input type="hidden" name="salespersonId" value={legacySalespersonId} />
          <input type="hidden" name="checkout_poin_requested" value={poin} />
          <input type="hidden" name="checkout_diskon_requested" value={diskon} />
          <input type="hidden" name="checkout_diskon_pct" value={diskonPct ? "1" : "0"} />
          <input type="hidden" name="replacementSaleId" value={replacementId ?? ""} />
          <input type="hidden" name="customerId" value={cust?.id ?? ""} />
          <input type="hidden" name="cart" value={JSON.stringify(cart)} />
          {komposisi && <input type="hidden" name="promoPick" value={pilihan} />}
          {komposisi && <input type="hidden" name="promoExpect" value={komposisi.savings.total} />}
          <input type="hidden" name="diskon" value={diskonVal} />
          <input type="hidden" name="poinDigunakan" value={poinUsed} />
          <input type="hidden" name="voucherCode" value={kampanye ? kampanye.code : v ? v.code : ""} />
          <input type="hidden" name="metode" value={split ? "Split" : metode} />
          <input type="hidden" name="split_payments" value={JSON.stringify(split ? payments : [])} />
          <input type="hidden" name="merchant_fee_percent" value={split ? 0 : merchantFeePercent} />
          <input type="hidden" name="bayar" value={bayar} />

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: "var(--posb)", letterSpacing: ".03em" }}>KERANJANG BELANJA</span>
            {cart.length > 0 && (
              <button type="button" onClick={() => setCart([])} className="back-btn" style={{ color: "#b91c1c", fontSize: 10.5 }}>
                <i className="ti ti-trash" /> Kosongkan
              </button>
            )}
          </div>

          {hargaBerubah.length > 0 && (
            <div role="status" style={{ fontSize: 11, color: "#92400e", background: "#fef3c7", borderRadius: 6, padding: "5px 8px", marginBottom: 8, display: "flex", gap: 6, alignItems: "flex-start" }}>
              <span style={{ flex: 1 }}>Harga diperbarui mengikuti master: {hargaBerubah.join("; ")}. Cek lagi totalnya.</span>
              <button type="button" className="back-btn" aria-label="Tutup info harga" style={{ fontSize: 11 }} onClick={() => setHargaBerubah([])}>×</button>
            </div>
          )}

          <div style={{ maxHeight: 230, overflowY: "auto", marginBottom: 8 }}>
            {cart.length === 0 ? (
              <div style={{ fontSize: 10.5, color: "var(--td)", textAlign: "center", padding: "16px 0" }}>Klik baris produk untuk menambah.</div>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 22 }}>No.</th><th>Nama Barang</th><th style={{ textAlign: "center", width: 58 }}>Qty</th>
                    <th style={{ textAlign: "right" }}>Subtotal</th><th style={{ width: 26 }} />
                  </tr>
                </thead>
                <tbody>
                  {cart.map((l, i) => {
                    const disc = lineDiscount(l);
                    const k = kunciBaris(l);
                    return (
                      <tr key={k}>
                        <td style={{ fontSize: 10, color: "var(--tm)" }}>{i + 1}</td>
                        <td style={{ fontSize: 10.5 }}>
                          {l.nama}
                          <div style={{ fontSize: 9, color: "var(--td)" }}>
                            {rp(l.harga)}{l.satuan ? ` / ${l.satuan}` : ""}
                          </div>
                          {l.groupComponents?.map((component) => (
                            <div key={`${component.itemId}:${component.unit}`} style={{ fontSize: 8.8, color: "var(--td)", marginTop: 1 }}>
                              ↳ {l.qty * component.qty} {component.unit} {component.name}
                            </div>
                          ))}
                          {/* Satuan berjenjang: muncul hanya untuk barang yang punya
                              lebih dari satu satuan. Ganti satuan = ganti harga. */}
                          {l.opsiSatuan && l.opsiSatuan.length > 1 && (
                            <select
                              className="fi" value={l.satuan ?? ""}
                              onChange={(e) => setSatuan(k, e.target.value)}
                              style={{ marginTop: 2, padding: "1px 4px", fontSize: 9, width: "100%", maxWidth: 130 }}
                            >
                              {l.opsiSatuan.map((o) => (
                                <option key={o.unit} value={o.unit}>
                                  {o.unit} — {rp(o.sell_price)}
                                  {o.factor > 1 ? ` (isi ${o.factor})` : ""}
                                </option>
                              ))}
                            </select>
                          )}
                          <ServicePerformersField label={`Pelaksana ${l.nama}`} value={l.service_performers} staff={salespeople}
                            grooming={groomingApplies && l.item_type === "Jasa" && l.tindakanKategori === "Grooming"} doctorRequired={groomingDoctorRequired}
                            onChange={next => setCart(rows => rows.map(row => kunciBaris(row) === k ? { ...row, service_performers: next } : row))} />
                          {/* Addendum §6: potongan per item (nominal / persen) — diketik hanya oleh Owner/Admin (12 Nov 2026). */}
                          {!bolehDiskon ? (Number(l.item_discount_value) > 0 && (
                            <div style={{ fontSize: 8.5, color: "var(--td)", marginTop: 2 }}>Disk. bawaan {Number(l.item_discount_value)}%</div>
                          )) : <div style={{ display: "flex", alignItems: "center", gap: 3, marginTop: 2 }}>
                            <span style={{ fontSize: 8.5, color: "var(--td)" }}>Pot.</span>
                            <NumberInput className="fi" type="number" min={0} value={l.item_discount_value || ""} placeholder="0"
                              onChange={(e) => setPot(k, Number(e.target.value))}
                              style={{ width: 52, padding: "1px 4px", fontSize: 9, textAlign: "right" }} />
                            <button type="button" onClick={() => togglePotType(k)} className="btn-def" style={{ padding: "0px 5px", fontSize: 8.5 }}>
                              {l.item_discount_type === "percent" ? "%" : "Rp"}
                            </button>
                          </div>}
                          {/* Jual di bawah modal (obral): hanya Owner/peran berizin, hanya barang persediaan; alasan wajib. */}
                          {bolehBawahModal && l.item_type === "Persediaan" && (
                            <JualBawahModalField nama={l.nama} pilih={l.bawah_modal_pilih} teks={l.bawah_modal_teks}
                              onChange={patch => setCart(rows => rows.map(row => kunciBaris(row) === k ? { ...row, ...patch } : row))} />
                          )}
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 3 }}>
                            <button type="button" onClick={() => setQty(k, -1)} className="kpos-qtybtn"><i className="ti ti-minus" /></button>
                            <KasirQuantityInput quantity={l.qty} label={`Jumlah ${l.nama}${l.satuan ? ` (${l.satuan})` : ""}`}
                              onChange={qty => setCart(c => c.map(line => kunciBaris(line) === k ? { ...line, qty } : line))} />
                            <button type="button" onClick={() => setQty(k, 1)} className="kpos-qtybtn"><i className="ti ti-plus" /></button>
                          </div>
                          {(l.faktor ?? 1) > 1 && (
                            <div style={{ fontSize: 8.5, color: "var(--td)", textAlign: "center", marginTop: 1 }}>
                              = {l.qty * (l.faktor ?? 1)} pcs
                            </div>
                          )}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 10.5, fontWeight: 500 }}>
                          {rp(l.qty * l.harga - disc)}
                          {disc > 0 && <div style={{ fontSize: 8.5, color: "#b91c1c", fontWeight: 400 }}>pot. {rp(disc)}</div>}
                        </td>
                        <td style={{ textAlign: "center" }}>
                          <i className="ti ti-x" onClick={() => removeLine(k)}
                            style={{ cursor: "pointer", color: "#dc2626", fontSize: 13 }} title="Hapus" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          <div style={{ borderTop: ".5px solid var(--bd)", paddingTop: 8 }}>
            <p style={{ fontSize: 11 }}>Kasir: {cashierName} (akun login). Pelaksana dipilih pada setiap baris.</p>
            {cart.length > 0 && <div>
              <ServicePerformersField label="Isi pelaksana baris kosong" value={bulkPerformers} staff={salespeople} onChange={setBulkPerformers} />
              <button className="btn-def" type="button" onClick={() => setCart(rows => bulkFillServicePerformers(rows, bulkPerformers))}>Isi baris kosong</button>
              <p style={{ fontSize: 10 }}>Hanya baris kosong diisi. Pilihan per baris tetap. Baris baru belum ditetapkan; pilih per baris atau isi lagi.</p>
            </div>}
            {/* Stok kurang menahan pembayaran; aturan harga Persediaan diterapkan oleh server. */}
            {stokKurang.length > 0 && (
              <div role="alert" data-testid="stok-kurang-kasir" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", borderRadius: 7, padding: "6px 8px", fontSize: 10, marginBottom: 6 }}>
                <i className="ti ti-alert-circle" /> Stok tidak cukup:{" "}
                {stokKurang.map((b) => `${b.nama} (butuh ${angkaTampil(b.butuh)}, tersedia ${angkaTampil(b.tersedia)})`).join(", ")}.
                Kurangi jumlahnya atau hapus barangnya. Kalau barangnya memang ada di rak, perbaiki stoknya dulu lewat Stok Opname.
              </div>
            )}
            {cart.some(line => line.item_type === "Persediaan" || line.item_type === "Grup") && <div className="p2ban" role="status">Harga neto barang Persediaan nol atau di bawah HPP FIFO aktif akan ditolak saat bayar. Paket Grup berisi barang dibandingkan dengan total HPP komponennya. Jasa gratis tetap diperbolehkan.</div>}
            {zeroPriceIssue && <div role="alert" style={{ color: "#b91c1c" }}>{zeroPriceIssue}</div>}
            <Row k={`Total item`} v={`${cart.reduce((a, l) => a + l.qty, 0)}`} />
            <Row k="Subtotal" v={rp(subtotal)} />
            {itemDiscTotal > 0 && <Row k="Pot. per item" v={`- ${rp(itemDiscTotal)}`} red />}
            {bannerPromo && bannerPromo.dipakai.length > 0 && (
              <div data-testid="promo-diterapkan" style={{ fontSize: 10.5, color: "#15803d", margin: "-2px 0 6px", lineHeight: 1.45 }}>
                <b><i className="ti ti-discount-2" /> Promo diterapkan</b>
                {bannerPromo.dipakai.map((a) => (
                  <div key={a.promo_id}>{a.name ?? "Promo"} · hemat {rp(a.discount)}</div>
                ))}
              </div>
            )}
            {bannerPromo && bannerPromo.tertimpa.length > 0 && (
              <div data-testid="promo-tidak-digabung" role="status" style={{ fontSize: 10.5, color: "#92400e", margin: "-2px 0 6px", lineHeight: 1.45 }}>
                {bannerPromo.tertimpa.map((t) => (
                  <div key={t.promo_id}>
                    <b><i className="ti ti-info-circle" /> Promo {t.name ?? ""} tidak dipakai</b> di {t.barang.join(", ")}: barang ini sudah memakai diskon barang {t.itemDiscountLabel} ({rp(t.itemDiscount)}).
                    Diskon barang dan promo tidak digabung, jadi yang dipotong {rp(t.itemDiscount)}, bukan {rp(t.promoDiscount)}.
                  </div>
                ))}
              </div>
            )}
            {komposisi && komposisi.notApplied.length > 0 && (
              <div data-testid="promo-tidak-dipakai" style={{ fontSize: 10, color: "#92400e", margin: "-2px 0 6px", lineHeight: 1.45 }}>
                Promo lain berlaku tetapi tidak dipakai (promo di atas lebih hemat):
                {komposisi.notApplied.map((n) => (
                  <div key={n.promo_id}>{n.name ?? "Promo"} · hemat {rp(n.saving)}</div>
                ))}
              </div>
            )}
            {guardMenunggu && !guardGagal && <div data-testid="promo-memeriksa" role="status" style={{ fontSize: 10.5, color: "#92400e", margin: "2px 0 6px" }}>Memeriksa promo terhadap HPP…</div>}
            {guardGagal && (
              <div data-testid="promo-gagal" role="alert" style={{ fontSize: 10.5, color: "#b91c1c", margin: "2px 0 6px" }}>
                Cek harga promo gagal, coba lagi atau muat ulang kasir. Pembayaran tetap bisa dilanjutkan; server memeriksa ulang saat bayar.{" "}
                <button type="button" data-testid="promo-coba-lagi" onClick={() => setGuardUlang((n) => n + 1)} style={{ fontSize: 10.5, textDecoration: "underline", background: "none", border: 0, padding: 0, cursor: "pointer", color: "inherit" }}>Coba lagi</button>
              </div>
            )}
            {guardIni && guardIni.notes.length > 0 && (
              <div data-testid="promo-catatan" role="status" style={{ fontSize: 10.5, color: "#92400e", margin: "2px 0 6px" }}>{guardIni.notes.map((n) => <div key={n}>{n}</div>)}</div>
            )}
            {catatanPilihan && <div data-testid="promo-pilihan-hilang" role="status" style={{ fontSize: 10.5, color: "#92400e", margin: "2px 0 6px" }}>{catatanPilihan}</div>}
            {waiverGabung && <div data-testid="promo-waiver-gabung" role="alert" style={{ fontSize: 10.5, color: "#b91c1c", margin: "2px 0 6px" }}>Promo di bawah modal tidak bisa digabung dengan voucher, poin, atau diskon total. Hapus potongan itu atau pilih Tanpa promo.</div>}
            {syaratHasil?.pickerReleased && komposisi && (
              <fieldset data-testid="promo-pemilih" style={{ border: "1px solid var(--bd, #e5e7eb)", borderRadius: 6, padding: "4px 8px", margin: "4px 0 8px", fontSize: 10.5 }}>
                <legend style={{ fontSize: 10.5, padding: "0 4px" }}>Promo (kasir bisa memilih satu)</legend>
                <label data-testid="promo-pilih-auto" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="radio" name="promoPilihUi" value="auto" checked={pilihan === "auto"} onChange={() => { setPilihan("auto"); setCatatanPilihan(""); }} /> Otomatis (yang paling hemat)
                </label>
                {komposisi.alternatives.map((a) => (
                  <label key={a.promo_id} data-testid={`promo-pilih-${a.promo_id}`} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input type="radio" name="promoPilihUi" value={a.promo_id} checked={pilihan === a.promo_id} onChange={() => { setPilihan(a.promo_id); setCatatanPilihan(""); }} />
                    <span>{a.name ?? "Promo"} · hemat {rp(a.saving)}{a.applied ? " (dipakai)" : ""}</span>
                  </label>
                ))}
                <label data-testid="promo-tanpa" style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="radio" name="promoPilihUi" value="none" checked={pilihan === "none"} onChange={() => { setPilihan("none"); setCatatanPilihan(""); }} /> Tanpa promo (batalkan semua promo transaksi ini)
                </label>
              </fieldset>
            )}
            {promoTerpakai > 0 && !komposisi && (
              <div style={{ fontSize: 9.5, color: "#15803d", margin: "-2px 0 4px" }}>
                <i className="ti ti-discount-2" /> termasuk promo:{" "}
                {[...new Set(potonganPromo.map((p) => p.promoName))].join(", ")}
              </div>
            )}
            {diskonKategori > 0 && (
              // Persen tidak lagi ditulis di label: sejak 0082 satu transaksi
              // bisa memakai beberapa persen sekaligus (beda per barang), jadi
              // satu angka di judul justru menyesatkan.
              <Row k={`Diskon ${cust?.kategori ?? "golongan"}`} v={`- ${rp(diskonKategori)}`} red />
            )}

            {bolehDiskon && <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "4px 0", gap: 6 }}>
              <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Diskon</span>
              <span style={{ display: "flex", gap: 4 }}>
                <NumberInput className="fi" type="number" min={0} step="0.01" value={diskon || ""} onChange={(e) => setDiskon(Number(e.target.value))} placeholder="0" style={{ width: 90, padding: "3px 7px", textAlign: "right", fontSize: 11 }} />
                <button type="button" onClick={() => setDiskonPct(!diskonPct)} className="btn-def" style={{ padding: "2px 8px", fontSize: 10 }}>{diskonPct ? "%" : "Rp"}</button>
              </span>
            </div>}
            {diskonVal > 0 && <Row k="" v={`- ${rp(diskonVal)}`} red />}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "4px 0" }}>
              <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Poin digunakan {cust ? `(maks ${maxPoin.toLocaleString("id-ID")})` : ""}</span>
              <NumberInput className="fi" type="number" min={0} max={maxPoin} value={poinUsed || ""} disabled={!cust}
                onChange={(e) => setPoin(Number(e.target.value))} placeholder="0" style={{ width: 90, padding: "3px 7px", textAlign: "right", fontSize: 11 }} />
            </div>
            {poinUsed > 0 && <Row k="" v={`- ${rp(poinUsed)}`} red />}

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", margin: "4px 0" }}>
              <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Kode voucher / kampanye</span>
              <input className="fi" value={voucher} onChange={(e) => setVoucher(e.target.value)} placeholder="mis. HEMAT10"
                style={{ width: 110, padding: "3px 7px", fontSize: 11, textTransform: "uppercase", borderColor: voucherInvalid ? "#fca5a5" : undefined }} />
            </div>
            {praLoyalti !== null && !tolakVoucher
              ? <InfoVoucherLoyalti pra={praLoyalti} potongan={voucherVal} namaLayanan={barisLyl === null ? null : cart[barisLyl].nama} />
              : voucherVal > 0 && <Row k="" v={`- ${rp(voucherVal)}`} red />}
            {tolakVoucher && <div style={{ fontSize: 9.5, color: "#b91c1c", textAlign: "right", lineHeight: 1.5 }}>{tolakVoucher}</div>}

            <Row k="Tagihan barang" v={rp(total)} />
            <Row k="Fee merchant" v={rp(feeTotal)} />
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "8px 0", paddingTop: 6, borderTop: "1px solid var(--bd)" }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--posb)" }}>TOTAL</span>
              <span style={{ fontSize: 19, fontWeight: 800, color: "var(--posb)" }}>{rp(finalTotal)}</span>
            </div>

            {!replacementId && <TanggalPembukuanJual batas={batasMundur} idPrefix="kasir" hariIni={hariIni} />}
            <div style={{ fontSize: 9.5, fontWeight: 700, color: "var(--tm)", letterSpacing: ".04em", marginBottom: 5 }}>METODE PEMBAYARAN</div>
            <PosPaymentFields total={total} split={split} payments={payments} bayar={bayar}
              method={metode} feePercent={merchantFeePercent} onFeePercentChange={setMerchantFeePercent}
              onSplitChange={enabled => { setSplit(enabled); setMerchantFeePercent(0); if (!enabled) setPayments(payments.map(part => ({ method: part.method, amount: part.amount }))); }} onPaymentsChange={setPayments} onBayarChange={setBayar} />
            {!split && <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 8 }}>
              {[
                { m: "Tunai", ic: "ti-cash" },
                { m: "Transfer", ic: "ti-building-bank" },
                { m: "Debit", ic: "ti-credit-card" },
                { m: "Kredit", ic: "ti-credit-card-pay" },
                { m: "QRIS", ic: "ti-qrcode" },
                { m: "E-Wallet", ic: "ti-wallet" },
              ].map(({ m, ic }) => (
                <button key={m} type="button" onClick={() => { if (m !== metode) setMerchantFeePercent(0); setMetode(m); }}
                  className={`kpos-pay ${metode === m ? "on" : ""}`} style={{ minWidth: "31%" }}>
                  <span className="kpos-radio" />
                  <i className={`ti ${ic}`} /> {m}
                </button>
              ))}
            </div>}

            {!split && metode === "Tunai" && (
              <div style={{ marginBottom: 8 }}>
                <NumberInput className="fi" type="number" min={0} placeholder="Uang bayar" value={bayar || ""} onChange={(e) => setBayar(Number(e.target.value))} />
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, marginTop: 4, color: kurang ? "#b91c1c" : "#15803d" }}>
                  <span>{kurang ? "Kurang" : "Kembalian"}</span><span>{rp(kurang ? total - bayar : kembali)}</span>
                </div>
              </div>
            )}

            {dibawahMin.length > 0 && (
              <div style={{ fontSize: 10, color: "#b91c1c", marginBottom: 7 }}>
                <i className="ti ti-alert-circle" /> Di bawah minimum jual:{" "}
                {dibawahMin.map((l) => `${l.nama} (min ${l.minJual})`).join(", ")}
              </div>
            )}

            <SubmitButton className="kpos-bayar" icon="ti-circle-check" disabled={!canPay} pendingText="Memproses…">Bayar {rp(finalTotal)}</SubmitButton>
          </div>
        </form>
      </div>

      {/* Reminder Promo (§6): modal tengah non-blocking — saran utk kasir, bukan auto-apply. */}
      {promoHits.length > 0 && !promoDismissed && (
        <div style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,.35)", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}
          onClick={() => setDismissedAtCartLen(cart.length)}>
          <div style={{ width: 480, maxWidth: "92vw", maxHeight: "80vh", overflowY: "auto", background: "#fff", borderRadius: 12, boxShadow: "0 12px 40px rgba(0,0,0,.28)", overflow: "hidden" }}
            onClick={(e) => e.stopPropagation()}>
            <div style={{ background: "var(--posb)", color: "#fff", padding: "13px 18px", display: "flex", alignItems: "center", gap: 8 }}>
              <i className="ti ti-speakerphone" style={{ fontSize: 18 }} />
              <span style={{ fontSize: 15, fontWeight: 700, flex: 1 }}>Reminder Promo</span>
              <i className="ti ti-x" style={{ cursor: "pointer", fontSize: 16 }} onClick={() => setDismissedAtCartLen(cart.length)} />
            </div>
            <div style={{ padding: "14px 18px" }}>
              {promoHits.map((p) => (
                <div key={p.id} style={{ padding: "11px 0", borderBottom: ".5px dashed var(--bd)" }}>
                  <div style={{ fontSize: 14, fontWeight: 700 }}>
                    <i className={`ti ${p.promo_type === "bundling" ? "ti-gift" : p.promo_type === "tebus_murah" ? "ti-tag" : "ti-discount-2"}`} style={{ marginRight: 6, color: "var(--acc)", fontSize: 16 }} />
                    {p.name}
                  </div>
                  {p.rule?.suggest && <div style={{ fontSize: 12.5, color: "var(--tm)", marginTop: 4 }}>{p.rule.suggest}</div>}
                </div>
              ))}
              <div style={{ fontSize: 11, color: "var(--td)", marginTop: 12 }}>
                Tawarkan ke customer — terapkan manual via potongan item / diskon bila diambil.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Daftar Promo Hari Ini — referensi kasir (read-only), diset dari pusat per cabang. Komponen sendiri: daftar bergulir di dalam panel. */}
      {showPromoList && <PromoHariIniModal promos={promos} branchName={branchName} onClose={() => setShowPromoList(false)} />}

      {showAddCust && (
        <div onClick={() => !addPending && setShowAddCust(false)}
          style={{ position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,.4)", display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "40px 16px", overflowY: "auto" }}>
          <form action={submitNewCust} onClick={(e) => e.stopPropagation()}
            className="card" style={{ width: 520, maxWidth: "100%", padding: 20 }}>
            <div style={{ display: "flex", alignItems: "center", marginBottom: 12 }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: "var(--posb)" }}>
                <i className="ti ti-user-plus" style={{ marginRight: 6 }} />Tambah Customer Baru
              </span>
              <button type="button" onClick={() => setShowAddCust(false)} className="back-btn" style={{ marginLeft: "auto" }}><i className="ti ti-x" /></button>
            </div>

            {addErr && (
              <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginBottom: 10 }}>
                <i className="ti ti-alert-circle" /> {addErr}
              </div>
            )}

            <div className="frow">
              <div className="fg"><label className="flab">Nama <span style={{ color: "#dc2626" }}>*</span></label>
                <input className="fi" name="nama" placeholder="Andi Santoso" required /></div>
              <div className="fg"><label className="flab">No. HP <span style={{ color: "#dc2626" }}>*</span></label>
                <input className="fi" name="phone" placeholder="081234567890" required /></div>
            </div>
            <div className="frow">
              <div className="fg"><label className="flab">Email</label>
                <input className="fi" name="email" type="email" placeholder="andi@email.com" /></div>
              <div className="fg"><label className="flab">Tgl Lahir</label>
                <input className="fi" name="dob" type="date" /></div>
            </div>
            <div className="fg"><label className="flab">Alamat</label>
              <input className="fi" name="alamat" placeholder="Jl. Merdeka No. 10, Jakarta" /></div>
            <div className="frow">
              <div className="fg"><label className="flab">Pekerjaan</label>
                <input className="fi" name="pekerjaan" placeholder="Wiraswasta" /></div>
              <div className="fg"><label className="flab">Sumber Info</label>
                <input className="fi" name="sumber_info" placeholder="Instagram, Teman, dll." /></div>
            </div>
            <div className="fg"><label className="flab">Catatan</label>
              <textarea className="fi" name="catatan" placeholder="Catatan tambahan..." rows={3} style={{ resize: "vertical" }} /></div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => setShowAddCust(false)} className="btn-def" disabled={addPending}>Batal</button>
              <button type="submit" className="btn-acc" disabled={addPending}>
                {addPending ? "Menyimpan..." : "Simpan & Pilih"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

function CustStat({ icon, label, sub, accent }: { icon: string; label: string; sub: string; accent?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <i className={`ti ${icon}`} style={{ fontSize: 18, color: accent ? "var(--acc)" : "var(--posb)" }} />
      <div>
        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{label}</div>
        <div style={{ fontSize: 9, color: "var(--td)" }}>{sub}</div>
      </div>
    </div>
  );
}
function Row({ k, v, red }: { k: string; v: string; red?: boolean }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10.5, color: red ? "#b91c1c" : "var(--tm)", margin: "2px 0" }}>
      <span>{k}</span><span>{v}</span>
    </div>
  );
}

const rpSingkat = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

/** Samakan harga baris keranjang dengan katalog terbaru (satuan yang sama, atau satuan dasar). */
export function sesuaikanHargaKeranjang(cart: CartLine[], items: ItemRow[]): { cart: CartLine[]; berubah: string[] } {
  const byId = new Map(items.map((item) => [item.id, item]));
  const berubah: string[] = [];
  const baru = cart.map((line) => {
    const item = line.item_id ? byId.get(line.item_id) : undefined;
    if (!item) return line;
    const unit = (line.satuan ? item.satuan?.find((u) => u.unit === line.satuan) : undefined) ?? item.satuan?.[0];
    const harga = unit?.sell_price ?? item.harga;
    const lama = line.hargaNormal ?? line.harga;
    if (lama !== harga) berubah.push(`${item.name} ${rpSingkat(lama)} → ${rpSingkat(harga)}`);
    return {
      ...line,
      harga, hargaNormal: harga,
      satuan: unit?.unit ?? line.satuan,
      faktor: unit?.factor ?? line.faktor,
      opsiSatuan: item.satuan,
      tiers: item.tiers ?? [],
      stok: item.stok,
      groupComponents: item.groupComponents,
    };
  });
  return { cart: berubah.length ? baru : cart, berubah };
}
