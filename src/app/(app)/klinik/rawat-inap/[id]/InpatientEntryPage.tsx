import { loadBranchGroomingPolicy, loadServiceStaff } from "@/lib/service-performers-server";
import { bacaBolehUbahDokterPJ, rakitPanelUbahDokter } from "@/lib/ubah-dokter-pj";
import { UbahDokterPJ } from "@/components/UbahDokterPJ";
import { loadBmhpDiblokir } from "@/lib/bahan-operasional-medis-bmhp";
import { loadClinicItemCategories, splitClinicItems } from "@/lib/clinic-item-categories";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { unitOptions, type ItemUnit } from "@/lib/satuan";
import { hargaCabang, applyHargaCabang } from "@/lib/harga-cabang";
import { CONDITION_LABEL, type Condition } from "@/lib/inpatient";
import { CatatanForm, type ItemLite } from "./catatan/CatatanForm";
import { bolehRacikKhusus, loadKatalogRacikan } from "@/lib/katalog-racikan-server";
import { loadClinicCompoundSkus, loadClinicSkuDetails, type CompoundSkuRow } from "@/lib/clinic-compound-skus";
import { readCompleteList } from "@/lib/checked-list";
import { stokGudangKlinik } from "@/lib/stok-klinik";
import { daftarDokter } from '@/lib/dokter';
import { readStayTypesChecked } from "@/lib/inpatient-stay";
import { catatWaktu, mulai } from "@/lib/u07-waktu";
import { loadClinicPackages } from "@/lib/clinic-payment";
import { stokPaket, type ResepPaket } from "@/lib/paket-klinik";
import { bacaBolehKoreksiVisit, putuskanBolehKoreksiVisit } from "@/lib/koreksi-visit-akses";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

type MasterRow = {
  id: string; code: string | null; upc: string | null; name: string; unit: string; sell_price: number; is_compound_material: boolean; item_type: string; category_id: string | null; tindakan_kategori: string | null;
};

/** U07: payload katalog ke browser — hanya kolom yang dibaca form. `category_id` &
 * `is_compound_material` cuma dipakai server untuk membagi grup; nilai kosong tidak
 * dikirim (form memperlakukan null & tidak ada sama); harga beli satuan tidak dipakai
 * form klinik, jadi tidak ada di tipe satuan untuk browser (`UnitLite`). */
function itemUntukKlien(item: {
  id: string; code: string | null; upc: string | null; name: string; unit: string; sell_price: number; stok: number | null;
  item_type: string; bmhp_diblokir?: boolean; tindakan_kategori: string | null; units: ItemUnit[];
}): ItemLite {
  return {
    id: item.id, name: item.name, unit: item.unit, sell_price: item.sell_price, stok: item.stok, item_type: item.item_type,
    ...(item.code != null ? { code: item.code } : {}),
    ...(item.upc != null ? { upc: item.upc } : {}),
    ...(item.tindakan_kategori != null ? { tindakan_kategori: item.tindakan_kategori } : {}),
    ...(item.bmhp_diblokir ? { bmhp_diblokir: true } : {}),
    units: item.units.map((unit) => ({ unit: unit.unit, factor: unit.factor, sell_price: unit.sell_price })),
  };
}

// Same checked master catalogue, stock, branch prices and official formulas.
export async function InpatientEntryPage({ params, searchParams, mode, koreksi = false }: { params: Promise<{ id: string }>; searchParams?: Promise<{ error?: string; tab?: string }>; mode: "clinical" | "billables";
  /** A5: halaman "Tambah koreksi visit" setelah pasien pulang/RIP (form klinis yang sama, tanpa ubah kondisi, alasan wajib). */
  koreksi?: boolean }) {
  const { id } = await params;
  const { error, tab } = await (searchParams ?? Promise.resolve({} as { error?: string; tab?: string }));
  const supabase = await createClient();
  const waktu = catatWaktu("catatanRawatInap", id);

  // U07: dulu ±22–25 bacaan berurutan. Gelombang 1 memulai semua bacaan yang tidak
  // butuh data rawat inap (katalog, kategori, racikan, izin racik, tipe inap) bersama
  // data rawat inap; gelombang 2 (butuh cabang) langsung menyusul. Galat bacaan tetap
  // dilempar seperti sebelumnya.
  const userP = mulai(supabase.auth.getUser());
  const recP = mulai(supabase
    .from("inpatient_records")
    .select("id, condition_status, doctor_name, admitted_at, discharged_at, visit_id, visits(created_at, branch_id, doctor_id, pets(name, species, breed, photo_url), customers(name, phone, address))")
    .eq("id", id).maybeSingle());
  const stayP = mulai(readStayTypesChecked(supabase, [id]));
  const masterP = mulai(readCompleteList<MasterRow>((from, to) => supabase
    .from("items").select("id, code, upc, name, unit, sell_price, is_compound_material, item_type, category_id, tindakan_kategori", { count: "exact" })
    .eq("is_active", true).order("name").order("id").range(from, to), "Barang klinik"));
  const categoriesP = mulai(loadClinicItemCategories(supabase));
  // Seksi terpisah (izin Reza): barang yang tidak boleh jadi BMHP baru; kosong selama fitur Bahan Operasional Medis mati.
  const diblokirP = mulai(loadBmhpDiblokir(supabase));
  const compoundP = mulai(categoriesP.then((categories) => loadClinicCompoundSkus(supabase, categories)));
  const katalogP = mulai(loadKatalogRacikan());
  const bolehP = mulai(bolehRacikKhusus());
  // Paket (Grup) di daftar Obat. Gagal dibaca = paket tidak ditawarkan; form tetap jalan.
  const packagesP = mulai(loadClinicPackages(supabase).catch(() => []));
  // A5: izin "Koreksi visit rawat inap" (kolom alasan koreksi / form koreksi setelah pulang). Bukan otorisasi; database memeriksa ulang.
  const koreksiP = mode === "clinical" ? mulai(bacaBolehKoreksiVisit(supabase)) : null;

  const [{ data: { user } }, { data: rec }] = await Promise.all([userP, recP]);
  if (!rec) notFound();
  waktu.tandai("rawatInap");

  const visit = one(rec.visits as Rel<{ created_at: string; branch_id: string; doctor_id: string | null; pets: Rel<{ name: string; species: string | null; breed: string | null; photo_url: string | null }>; customers: Rel<{ name: string; phone: string; address: string | null }> }>);
  const pet = one(visit?.pets ?? null);
  const cust = one(visit?.customers ?? null);
  const branchId = visit?.branch_id ?? null;
  const [serviceStaff, stay, doctors, paramedics, categories, [itemRows, compoundIds, sku], katalogRacikan, bolehManual, groomingPolicy, packageRows, ubahDokterDibaca] = await Promise.all([
    loadServiceStaff(supabase, branchId),
    stayP,
    daftarDokter(supabase,{branchId:visit?.branch_id,role:'doctor'}),
    daftarDokter(supabase,{branchId:visit?.branch_id,role:'paramedic'}),
    categoriesP,
    Promise.all([masterP, compoundP]).then(async ([masterRows, compoundRows]) => {
      const rows = [...new Map<string, MasterRow | CompoundSkuRow>([...masterRows, ...compoundRows].map(item => [item.id, item])).values()];
      return [rows, new Set(compoundRows.map(item => item.id)), await loadClinicSkuDetails(supabase, rows.map((i) => i.id), branchId)] as const;
    }),
    katalogP,
    bolehP,
    visit?.branch_id ? loadBranchGroomingPolicy(supabase, visit.branch_id) : Promise.resolve(null),
    packagesP,
    // Tombol "Ubah dokter": izin dibaca bersamaan dengan bacaan lain (tanpa putaran tambahan); gagal baca = tersembunyi.
    bacaBolehUbahDokterPJ(supabase),
  ]);
  const diblokir = new Set(await diblokirP);
  const panelUbahDokter = rakitPanelUbahDokter(ubahDokterDibaca, serviceStaff, visit?.doctor_id ?? null);
  waktu.tandai("katalog");
  const petHotel = stay.types.get(id) === "pet_hotel";
  const { units: unitMap, prices: hargaMap } = sku;
  const items = itemRows.map((i) => ({
    id: i.id as string, code: "code" in i ? i.code as string | null : null, upc: "upc" in i ? i.upc as string | null : null, name: i.name as string, unit: (i.unit as string) ?? "pcs",
    sell_price: hargaCabang(hargaMap, i.id as string, i.unit as string, Number(i.sell_price)),
    stok: stokGudangKlinik(sku, i.id as string),
    is_compound_material: !!i.is_compound_material,
    item_type: i.item_type,
    category_id: i.category_id,
    ...(diblokir.has(i.id as string) ? { bmhp_diblokir: true as const } : {}),
    tindakan_kategori: i.tindakan_kategori,
    units: applyHargaCabang(
      unitOptions(
        { unit: (i.unit as string) ?? "pcs", sell_price: Number(i.sell_price) },
        unitMap.get(i.id as string) ?? [],
      ),
      i.id as string,
      hargaMap,
    ),
  }));
  const split = splitClinicItems(items, categories, compoundIds);
  // U07: satu salinan ringkas per barang, dipakai bersama oleh semua grup (barang yang
  // muncul di dua grup tetap dikirim sekali), tanpa kolom yang tidak dipakai form.
  const ringkas = new Map(items.map((item) => [item.id, itemUntukKlien(item)]));
  const keKlien = (list: typeof items) => list.map((item) => ringkas.get(item.id)!);
  // Paket tampil di daftar Obat: stoknya = berapa paket yang bisa dibuat dari stok isinya
  // (sama dengan Rekam Medis). Paket yang resepnya tidak utuh tidak ditawarkan.
  const stokPer = new Map(items.map(item => [item.id, item.stok]));
  const paketResep: Record<string, ResepPaket> = {};
  for (const option of packageRows) if (option.resep) paketResep[option.id] = option.resep;
  const paketItems = split.paket.filter(item => paketResep[item.id]).map(item => ({
    ...item, units: [], stok: stokPaket(paketResep[item.id], id => stokPer.get(id) ?? null),
  }));
  const paketById = new Map(paketItems.map(item => [item.id, item]));
  const obatIds = new Set(split.obat.map(item => item.id));
  const obatDanPaket = items.filter(item => obatIds.has(item.id) || paketById.has(item.id)).map(item => paketById.get(item.id) ?? item);
  const groups = { obat: obatDanPaket.map(item => paketById.has(item.id) ? itemUntukKlien(item) : ringkas.get(item.id)!), jasa: keKlien(split.jasa), tindakan: keKlien(split.tindakan), racikan: keKlien(split.racikan), bahan: keKlien(split.bahan) };

  const noRM = visit
    ? `R/${new Date(visit.created_at).getFullYear()}/${new Date(visit.created_at).toISOString().slice(5, 10).replace("-", "")}/${(rec.visit_id as string).slice(0, 3).toUpperCase()}`
    : "—";
  const tglMasuk = new Date(rec.admitted_at as string).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

  const groomingDoctorRequired = groomingPolicy?.doctorRequired ?? false;
  const koreksiDibaca = koreksiP ? await koreksiP : false;
  // Gagal baca izin: Owner tetap boleh (database memutuskan), peran lain tidak — perlu peran hanya pada kasus jarang itu.
  const bolehKoreksi = koreksiDibaca === null
    ? putuskanBolehKoreksiVisit(null, user ? (await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle()).data?.role : null)
    : koreksiDibaca;
  const setelahPulang = !!rec.discharged_at;
  // Tombol "Ubah dokter" (koreksi dokter PJ salah input); gagal baca apa pun = tombol tersembunyi.
  waktu.selesai();
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
        <Link href={`/klinik/rawat-inap/${id}`} className="back-btn"><i className="ti ti-arrow-left" /> Laporan Rawat Inap</Link>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className="ti ti-bed" style={{ fontSize: 22, color: "var(--posb)" }} />
        </div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>RAWAT INAP</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{mode === "billables" ? "OBAT KHUSUS · Tambah obat / BMHP ke tagihan pasien" : "Laporan Visit · Kondisi dan perawatan pasien inap"}</div>
        </div>
      </div>

      {panelUbahDokter.boleh && visit && (
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }} data-testid="ubah-dokter-baris">
          <span style={{ fontSize: 12.5, color: "var(--tm)" }}>Dokter PJ: <b>{rec.doctor_name ?? "belum tercatat"}</b></span>
          <UbahDokterPJ visitId={String(rec.visit_id)} dokterSekarang={rec.doctor_name ?? null} dokter={panelUbahDokter.dokter} />
        </div>
      )}
      {error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{error}</div>}
      {stay.failed && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>Tipe rawat inap belum dapat diverifikasi. Muat ulang sebelum mengisi catatan.</div>}

      {koreksi && !setelahPulang ? <div role="alert" className="p2ban">
        Pasien masih dirawat — catat visit lewat <Link href={`/klinik/rawat-inap/${id}/catatan`} className="btn-def">Tambah</Link> biasa
        (visit lebih dari 48 jam lalu: isi alasan koreksi di form itu).
      </div> : koreksi && !bolehKoreksi ? <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>
        Pasien sudah pulang. Koreksi visit setelah pulang hanya untuk Owner atau peran yang diberi izin Koreksi visit rawat inap di Akses Grup.
      </div> : <CatatanForm
        koreksiVisit={mode === "clinical" && bolehKoreksi}
        setelahPulang={koreksi && setelahPulang}
        mode={mode}
        key={`${user?.id ?? ""}:${id}`}
        tabAwal={tab}
        serviceStaff={serviceStaff}
        visitDoctorId={visit?.doctor_id ?? null}
        groomingDoctorRequired={groomingDoctorRequired}
        groomingApplies={groomingPolicy?.applies ?? false}
        recordId={id}
        petHotel={petHotel}
        requestKey={crypto.randomUUID()}
        draftUserId={user?.id ?? ""}
        backHref={`/klinik/rawat-inap/${id}`}
        items={groups.obat}
        paketResep={paketResep}
        jasaItems={groups.jasa}
        tindakanItems={groups.tindakan}
        racikanItems={groups.racikan}
        bahanItems={groups.bahan}
        katalogRacikan={katalogRacikan}
        bolehManual={bolehManual}
        doctors={doctors}
        paramedics={paramedics}
        patient={{
          name: pet?.name ?? "—",
          species: pet?.species ?? "—",
          breed: pet?.breed ?? null,
          noRM,
          owner: cust?.name ?? "—",
          phone: cust?.phone ?? "—",
          address: cust?.address ?? "—",
          tglMasuk,
          dokter: rec.doctor_name ?? "",
          kondisi: CONDITION_LABEL[rec.condition_status as Condition] ?? String(rec.condition_status),
          photo: pet?.photo_url ?? null,
        }}
      />}
    </>
  );
}
