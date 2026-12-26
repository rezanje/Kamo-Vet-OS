import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { loadItemUnits, unitOptions } from "@/lib/satuan";
import { PosClient, type Item } from "./PosClient";
import { bacaBatasMundurJual } from "@/lib/jual-tanggal-mundur";
import { StokKurangDariPesan } from "@/components/StokKurangPopup";
import { loadServiceStaff } from "@/lib/service-performers-server";
import { allowedBranchIds, canUseBranch } from "@/lib/branch-access";
import { loadAturanDiskon, loadInfoBarang } from "@/lib/harga-golongan";
import { bacaRupiahPerPoinUmum } from "@/lib/poin-aturan";
import { loadPromoAktif } from "@/lib/promo-hitung";
import { loadSyaratHasilTampilanPerCabang, pisahTampilanSyaratHasil } from "@/lib/pos-promo-picker";
import { readCompleteList } from "@/lib/checked-list";
import { loadKodeKampanyeAktif } from "@/lib/kode-kampanye";
import { loadActiveVouchers } from "@/lib/voucher-loader";
import { voucherBerlaku, type VoucherRow } from "@/lib/voucher";
import { hariIniWIB } from "@/lib/tanggal";
import { manualDiscountAllowed } from "@/lib/manual-discount";
import { belowCostSaleAllowed } from "@/lib/jual-bawah-modal";
import { groomingDoctorRequired, isGroomingOutlet, isGroomingService } from "@/lib/grooming-requirements";

type CatalogItem = { id: string; code: string; name: string; item_type: string; tindakan_kategori: string | null; unit: string; sell_price: number; target_species: string };

export default async function TransaksiPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; completed_sale_id?: string; draft_used?: string; hpp_warning?: string; hpp_sig?: string; tgl?: string; alasan_tgl?: string }>;
}) {
  const { error, completed_sale_id: completedSaleId, draft_used: usedDraftKey, hpp_warning: hppWarning, hpp_sig: hppSignature, tgl: tanggalAwal, alasan_tgl: alasanAwal } = await searchParams;
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  const [items, { data: golonganAktif }, { data: branches }, allowedBranches] = await Promise.all([
    readCompleteList<CatalogItem>((from, to) => supabase.from("items").select("id, code, name, item_type, tindakan_kategori, unit, sell_price, target_species", { count: "exact" }).eq("is_active", true).order("name").order("id").range(from, to), "Daftar barang POS", { maxRows: null }),
    // Pelanggan tidak lagi dimuat semua (10.000+): layar mencarinya di server sambil
    // mengetik. Aturan diskon disiapkan untuk semua golongan aktif (jumlahnya sedikit).
    supabase.from("customer_categories").select("id").eq("is_active", true),
    supabase.from("branches").select("id, code, name, type").eq("is_active", true).order("name"),
    user ? allowedBranchIds(supabase, user.id) : [],
  ]);
  const rules = items.some(item => isGroomingService(item.item_type, item.tindakan_kategori))
    ? await readCompleteList<{id:string;doctor_required:boolean}>((from,to)=>supabase.from("branch_grooming_rules")
      .select("id:branch_id,doctor_required", {count:"exact"}).order("branch_id").range(from,to), "Aturan grooming cabang", {maxRows:null}) : [];
  const ruleByBranch = new Map(rules.map(rule => [rule.id, rule.doctor_required]));

  // Satuan berjenjang: kasir pilih pcs/box saat menambah ke keranjang.
  const unitMap = await loadItemUnits(supabase, items.map((i) => i.id));
  const katalog: Item[] = items.map((i) => ({
    id: i.id as string,
    code: i.code as string,
    name: i.name as string,
    item_type: i.item_type,
    tindakan_kategori: i.tindakan_kategori,
    sell_price: Number(i.sell_price),
    target_species: i.target_species as string,
    units: unitOptions({ unit: i.unit as string, sell_price: Number(i.sell_price) }, unitMap.get(i.id as string) ?? []),
  }));

  // Pengecualian harga per cabang (migrasi 0073) — jumlahnya sedikit, jadi dikirim
  // utuh ke klien supaya ganti cabang langsung mengubah harga tanpa reload.
  const { data: overrides } = await supabase
    .from("item_branch_prices").select("item_id, branch_id, unit, sell_price");
  const hargaPerCabang: Record<string, Record<string, number>> = {};
  for (const o of (overrides ?? []) as { item_id: string; branch_id: string; unit: string; sell_price: number }[]) {
    (hargaPerCabang[o.branch_id] ??= {})[`${o.item_id}|${o.unit}`] = Number(o.sell_price);
  }

  const categoryIds = [...new Set(((golonganAktif ?? []) as { id: string }[]).map(category => category.id))];
  // C05: kode kampanye aktif (hanya tampilan; server memeriksa ulang saat bayar).
  const hariIni = hariIniWIB();
  const kodeKampanye = await loadKodeKampanyeAktif(supabase);
  const promoKodeIds = kodeKampanye.flatMap((k) => (k.promo_id ? [k.promo_id] : []));
  const voucherKodes = new Set(kodeKampanye.flatMap((k) => (k.voucher_code ? [k.voucher_code] : [])));
  const voucherKampanye = voucherKodes.size
    ? ((await loadActiveVouchers(supabase)) as VoucherRow[]).filter((v) => voucherKodes.has(v.code) && voucherBerlaku(v, hariIni))
    : [];
  const [promoEntries, discountEntries, itemInfo, serviceStaffEntries, rupiahPerPoinUmum] = await Promise.all([
    Promise.all((branches ?? []).map(async branch => [branch.id, await loadPromoAktif(supabase, branch.id, promoKodeIds)] as const)),
    Promise.all(categoryIds.map(async categoryId => [categoryId, await loadAturanDiskon(supabase, categoryId)] as const)),
    loadInfoBarang(supabase, katalog.map(item => item.id)),
    Promise.all((branches ?? []).filter(branch => canUseBranch(allowedBranches, branch.id))
      .map(async branch => [branch.id, await loadServiceStaff(supabase, branch.id)] as const)),
    bacaRupiahPerPoinUmum(supabase, "petshop"),
  ]);

  // Promo syarat-hasil per cabang (tampilan) + cabang yang boleh memakai pemilih promo (flag promo_picker). Keduanya undefined bila tidak ada yang berlaku.
  const { syaratHasilPerCabang, promoPickerPerCabang } = pisahTampilanSyaratHasil(await loadSyaratHasilTampilanPerCabang(supabase, (branches ?? []).map(branch => branch.id)));

  const { data: openShift } = await supabase
    .from("cashier_shifts").select("id").eq("opened_by", user?.id ?? "").eq("status", "open")
    .eq("shift_type", "petshop").maybeSingle();

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pos" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Transaksi POS</span>
      </div>

      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}
      {/* Stok tidak boleh minus: penolakan database (sale_stock_assert_available) jadi popup per barang. */}
      <StokKurangDariPesan pesan={error} petunjuk="Barang dengan stok kurang tidak bisa dijual. Kurangi jumlahnya, atau perbaiki stoknya dulu lewat Stok Opname." />
      {completedSaleId && usedDraftKey && (
        <div className="p2ban">
          <Link href={`/pos/struk/${encodeURIComponent(completedSaleId)}?draft_done=${encodeURIComponent(usedDraftKey)}`}>
            Lihat struk &amp; mulai transaksi baru
          </Link>
        </div>
      )}
      {!openShift && (
        <div className="p2ban" style={{ justifyContent: "space-between" }}>
          <span style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <i className="ti ti-clock-pause" /> Shift belum dibuka — penjualan tidak tercatat ke rekonsiliasi kas.
          </span>
          <Link href="/pos/shift" className="btn-acc" style={{ padding: "4px 12px", fontSize: 11, textDecoration: "none" }}>Buka shift</Link>
        </div>
      )}

      <PosClient
        items={katalog}
        branches={branches ?? []}
        serviceStaffByBranch={Object.fromEntries(serviceStaffEntries)}
        groomingDoctorByBranch={Object.fromEntries((branches ?? []).map(branch => [branch.id, groomingDoctorRequired(branch.type, ruleByBranch.get(branch.id))]))}
        groomingAppliesByBranch={Object.fromEntries((branches ?? []).map(branch => [branch.id, isGroomingOutlet(branch.type)]))}
        hargaPerCabang={hargaPerCabang}
        promoPerCabang={Object.fromEntries(promoEntries)}
        syaratHasilPerCabang={syaratHasilPerCabang}
        promoPickerPerCabang={promoPickerPerCabang}
        rupiahPerPoinUmum={rupiahPerPoinUmum}
        aturanDiskon={Object.fromEntries(discountEntries)}
        infoBarang={Object.fromEntries(itemInfo)}
        kodeKampanye={kodeKampanye}
        voucherKampanye={voucherKampanye}
        hariIni={hariIni}
        hppWarning={hppWarning ?? null}
        hppSignature={hppSignature ?? null}
        batasMundurPerCabang={Object.fromEntries(await Promise.all((branches ?? []).map(async branch => [branch.id, await bacaBatasMundurJual(supabase, branch.id)] as const)))}
        tanggalAwal={/^\d{4}-\d{2}-\d{2}$/.test(tanggalAwal ?? "") ? tanggalAwal : ""}
        alasanAwal={(alasanAwal ?? "").slice(0, 200)}
        bolehDiskon={await manualDiscountAllowed(supabase)}
        bolehBawahModal={await belowCostSaleAllowed(supabase)}
      />
    </>
  );
}
