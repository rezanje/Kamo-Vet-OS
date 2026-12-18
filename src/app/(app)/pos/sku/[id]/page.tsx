import { ActivityHistoryLink } from "@/components/ActivityHistoryLink";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { notFound } from "next/navigation";
import { BarangForm } from "../BarangForm";
import { siapkanFormBarang, loadBarang } from "../data";
import { adalahIndukRacikan, hrefRiwayatIndukRacikan } from "@/lib/riwayat-induk-racikan";
import { BomStatusControl } from "@/app/(app)/klinik/bahan-operasional/BomStatusControl";
import { loadBomStatusBarang } from "@/lib/bahan-operasional-medis-server";

export default async function BarangDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ id }, { error }] = await Promise.all([params, searchParams]);
  const { supabase, categories, brands, units, suppliers, barangLain, kandidatGrup } = await siapkanFormBarang();

  const barang = await loadBarang(supabase, id);
  if (!barang) notFound();

  // Kontrol "Bahan Operasional Medis" (Owner, barang Persediaan). Gagal baca (migrasi belum terpasang) = bagian disembunyikan.
  let bomStatus: Awaited<ReturnType<typeof loadBomStatusBarang>> | null = null;
  if (barang.item_type === "Persediaan") {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { data: profil } = user ? await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle() : { data: null };
      if ((profil as { role?: string } | null)?.role === "OWNER") bomStatus = await loadBomStatusBarang(supabase, id);
    } catch { bomStatus = null; }
  }

  return (
    <>
      <ActivityHistoryLink entity="items" id={id} />
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
        <BackLink href="/pos/sku" className="back-btn"><i className="ti ti-arrow-left" /> Barang & Jasa</BackLink>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className="ti ti-package" style={{ fontSize: 22, color: "#2563eb" }} />
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>{barang.name}</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>
            {barang.item_type} · kode {barang.code || "—"}
            {barang.is_active ? "" : " · nonaktif"}
          </div>
        </div>
        {/* I09: induk racikan nonstok tidak punya kartu stok; riwayatnya virtual. */}
        {adalahIndukRacikan(barang, categories) && (
          <Link href={hrefRiwayatIndukRacikan(id)} className="btn-def" style={{ textDecoration: "none" }}>
            <i className="ti ti-history" /> Riwayat racikan
          </Link>
        )}
      </div>

      {error && <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {error}</div>}

      <BarangForm categories={categories} brands={brands} satuanMaster={units}
        suppliers={suppliers} barangLain={barangLain} kandidatGrup={kandidatGrup} editing={barang} />

      {bomStatus && (
        <div className="crm-sec" style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 6 }}>Bahan Operasional Medis</div>
          <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 8 }}>Barang yang dipakai untuk banyak pasien (sarung tangan, kasa, alkohol, dst.) dicatat lewat menu Klinik &gt; Bahan Operasional Medis, bukan per tindakan. Barang susulan cukup diatur di sini; tanpa kode baru.</div>
          <BomStatusControl itemId={id} status={bomStatus} />
        </div>
      )}
    </>
  );
}
