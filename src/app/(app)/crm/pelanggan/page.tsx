import { readListPage } from "@/lib/checked-list";
import { ListLoadFailure } from "@/components/ListPagination";
import { createClient } from "@/lib/supabase/server";
import { filterCariPelanggan } from "@/lib/pelanggan-cari";
import { PelangganClient, type CustomerRow } from "./PelangganClient";
import { poinManualAllowed } from "@/lib/poin-manual";
import { bacaBulanRetensi, batasRetensi, muatTerakhirDatang, retensiBelumAktif } from "@/lib/retensi-pelanggan";
import { bacaPeriode, periodeBelumAktif, type TransaksiPeriode } from "@/lib/pelanggan-periode";

const KOLOM_PELANGGAN =
  "id, name, phone, email, dob, address, tier, kategori, category_id, points, total_spending, catatan, pekerjaan, sumber_info, created_at, " +
  "review_status_id, review_catatan, review_updated_at, " +
  "customer_categories(nama, diskon_persen), customer_review_statuses(nama, warna, nada), " +
  "pets(id, name, species, breed, gender, dob, weight, warna, sterilisasi, golongan_darah, status, created_at)";
// Penanda sembunyi (migrasi 20261107020000). Dibaca terpisah supaya halaman tetap
// terbuka bila migrasinya belum terpasang.
const KOLOM_SEMBUNYI = ", hidden_at, hidden_reason";
const TIER = ["Bronze", "Silver", "Gold", "Platinum"] as const;
const kolomSembunyiBelumAda = (error: { code?: string; message?: string } | null) =>
  !!error && (error.code === "42703" || error.code === "PGRST204" || /hidden_/.test(error.message ?? ""));

export default async function PelangganPage({ searchParams }: {
  searchParams: Promise<{ cari?: string; hal?: string; success?: string; error?: string; tersembunyi?: string; tidak_datang?: string; dari?: string; sampai?: string; pilih?: string }>;
}) {
  // `cari` datang dari kotak cari halaman ini atau pencarian global di topbar.
  const { cari, hal, success, error: pesanError, tersembunyi, tidak_datang, dari, sampai, pilih } = await searchParams;
  // D2: ?tidak_datang=N -> hanya pelanggan yang terakhir datang lebih dari N bulan lalu (fungsi database lintas cabang).
  // ?dari=&sampai= -> hanya pelanggan yang bertransaksi pada periode itu. Dua saringan ini berlawanan arah, jadi periode yang menang.
  const periode = bacaPeriode(dari, sampai);
  const periodeStatus = { aktif: periode !== null };
  const transaksiPeriode: Record<string, TransaksiPeriode> = {};
  const bulanRetensi = periode ? null : bacaBulanRetensi(tidak_datang);
  const retensiStatus = { aktif: bulanRetensi !== null };
  const hanyaTersembunyi = tersembunyi === "1";
  const supabase = await createClient();
  const filter = cari ? filterCariPelanggan(cari) : null;

  // Dulu SEMUA pelanggan (10.000+, beserta anabulnya) dimuat lalu disaring di browser —
  // halaman ini & kasir jadi lambat (1 Nov 2026). Sekarang: ringkasan dihitung database,
  // daftar dimuat per halaman (50 baris), pencarian dijalankan di server.
  const hitung = (tier?: string) => {
    let q = supabase.from("customers").select("id", { count: "exact", head: true });
    if (tier) q = q.eq("tier", tier);
    return q.then(({ count, error }) => { if (error || typeof count !== "number") throw new Error("count"); return count; });
  };
  const hitungMember = async () => {
    const { data, error } = await supabase.from("customer_categories").select("id").eq("nama", "Member");
    if (error) throw new Error("count");
    const ids = (data ?? []).map((row) => row.id as string);
    if (!ids.length) return 0;
    const { count, error: countError } = await supabase.from("customers").select("id", { count: "exact", head: true }).in("category_id", ids);
    if (countError || typeof count !== "number") throw new Error("count");
    return count;
  };

  let customers: CustomerRow[];
  let total: number;
  let pageInfo: { page: number; from: number; totalPages: number };
  let stats: { total: number; member: number; tierCounts: Record<string, number> };
  try {
    const [daftar, semua, member, ...perTier] = await Promise.all([
      readListPage<CustomerRow>(async (from, to) => {
        if (periodeStatus.aktif && periode) {
          // Urutan, pencarian, dan halaman dihitung dari ringkasan periode; kartu pelanggannya dibaca menyusul untuk baris di layar saja.
          let q = supabase.rpc("pelanggan_transaksi_periode", { p_dari: periode.dari, p_sampai: periode.sampai }, { count: "exact" })
            .select("id, jumlah, total, terakhir");
          if (filter) q = q.or(filter);
          if (hanyaTersembunyi) q = q.not("hidden_at", "is", null);
          const ringkas = await q.order("jumlah", { ascending: false }).order("total", { ascending: false }).order("id").range(from, to);
          if (!periodeBelumAktif(ringkas.error)) {
            if (ringkas.error) return { data: null, count: null, error: ringkas.error };
            const baris = (ringkas.data ?? []) as { id: string; jumlah: number; total: number; terakhir: string }[];
            if (!baris.length) return { data: [], count: ringkas.count, error: null };
            const ids = baris.map((b) => b.id);
            let kartu = await supabase.from("customers").select(KOLOM_PELANGGAN + KOLOM_SEMBUNYI).in("id", ids);
            if (kolomSembunyiBelumAda(kartu.error)) kartu = await supabase.from("customers").select(KOLOM_PELANGGAN).in("id", ids);
            if (kartu.error) return { data: null, count: null, error: kartu.error };
            const perId = new Map((kartu.data as unknown as CustomerRow[]).map((c) => [c.id, c]));
            for (const b of baris) transaksiPeriode[b.id] = { jumlah: Number(b.jumlah), total: Number(b.total), terakhir: b.terakhir };
            return { data: ids.flatMap((id) => perId.get(id) ?? []), count: ringkas.count, error: null };
          }
          periodeStatus.aktif = false; // fungsi belum terpasang: daftar biasa + pesan, jangan gagal total.
        }
        const baca = (denganSembunyi: boolean) => {
          const kolom = KOLOM_PELANGGAN + (denganSembunyi ? KOLOM_SEMBUNYI : "");
          let q = retensiStatus.aktif && bulanRetensi !== null
            ? supabase.rpc("pelanggan_tidak_datang", { p_bulan: bulanRetensi }, { count: "exact" }).select(kolom)
            : supabase.from("customers").select(kolom, { count: "exact" });
          if (filter) q = q.or(filter);
          if (denganSembunyi && hanyaTersembunyi) q = q.not("hidden_at", "is", null);
          return q.order("total_spending", { ascending: false }).order("id").range(from, to);
        };
        let result = await baca(true);
        // Fungsi retensi belum terpasang: tampilkan daftar biasa + pesan, jangan gagal total.
        if (retensiStatus.aktif && retensiBelumAktif(result.error as { code?: string; message?: string } | null)) { retensiStatus.aktif = false; result = await baca(true); }
        if (kolomSembunyiBelumAda(result.error)) result = await baca(false);
        return { ...result, data: result.data as unknown as CustomerRow[] | null };
      }, "Pelanggan", hal),
      hitung(), hitungMember(), ...TIER.map((tier) => hitung(tier)),
    ]);
    customers = daftar.rows;
    total = daftar.count;
    pageInfo = daftar.pageInfo;
    stats = { total: semua, member, tierCounts: Object.fromEntries(TIER.map((tier, i) => [tier, perTier[i]])) };
  } catch (error) { return <ListLoadFailure error={error} label="Pelanggan" />; }
  const { data: { user } } = await supabase.auth.getUser();
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
  const isAdmin = !!me && ["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role);
  const bolehPoinManual = await poinManualAllowed(supabase);
  const terakhirDatang = retensiStatus.aktif ? await muatTerakhirDatang(supabase, customers.map((c) => c.id)) : {};
  const retensi = bulanRetensi === null ? null
    : { bulan: bulanRetensi, aktif: retensiStatus.aktif, batas: batasRetensi(bulanRetensi), terakhir: terakhirDatang };

  const saringanPeriode = periode && { ...periode, aktif: periodeStatus.aktif, transaksi: transaksiPeriode };

  // Kartu anabul hasil pembersihan duplikat (status 'Digabung', migrasi 0076)
  // riwayatnya sudah dipindah ke kartu induk — jangan ditampilkan lagi supaya
  // daftar anabul tidak kelihatan dobel. Disaring di sini, bukan di query,
  // karena filter pada tabel bersarang akan ikut membuang pelanggan tanpa anabul.
  const enriched = customers.map((c) => ({
    ...c,
    pets: (c.pets ?? []).filter((p) => p.status === "Aktif"),
    purchases: [], ledger: [], stat: null,
  }));

  // Golongan aktif untuk dropdown; diskonnya ditampilkan biar admin sadar dampaknya.
  const [{ data: katData }, { data: ulasanData }] = await Promise.all([
    supabase.from("customer_categories").select("id, nama, diskon_persen").eq("is_active", true).order("nama"),
    supabase.from("customer_review_statuses").select("id, nama, warna, nada").eq("is_active", true).order("nama"),
  ]);
  const categories = (katData ?? []).map((k) => ({ ...k, diskon_persen: Number(k.diskon_persen) }));
  const statusUlasan = (ulasanData ?? []) as { id: string; nama: string; warna: string; nada: string }[];

  return (
    <>
      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success}
        </div>
      )}
      {pesanError && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {pesanError}
        </div>
      )}
      <PelangganClient
        cariAwal={cari ?? ""} pilihAwal={pilih} customers={enriched} isAdmin={isAdmin} bolehPoinManual={bolehPoinManual} retensi={retensi} periode={saringanPeriode} hanyaTersembunyi={hanyaTersembunyi}
        categories={categories} statusUlasan={statusUlasan}
        total={total} stats={stats} halaman={pageInfo}
      />
    </>
  );
}
