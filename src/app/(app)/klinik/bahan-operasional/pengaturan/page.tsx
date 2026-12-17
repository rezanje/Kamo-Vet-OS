import Link from "next/link";
import { ListLoadFailure } from "@/components/ListPagination";
import { SecHeader } from "@/components/SecHeader";
import { BOM_PATH } from "@/lib/bahan-operasional-medis";
import { loadAkunBeban, loadBomContext, loadBomKategoriIds, loadBomSetelan, loadSemuaKategori } from "@/lib/bahan-operasional-medis-server";
import { PengaturanBom } from "./PengaturanBom";

export default async function PengaturanBahanOperasionalPage() {
  let ctx, setelan, akun, kategori, terpilih;
  try {
    ctx = await loadBomContext(undefined);
    if (ctx.role === "OWNER") [setelan, akun, kategori, terpilih] = await Promise.all([
      loadBomSetelan(ctx.supabase), loadAkunBeban(ctx.supabase), loadSemuaKategori(ctx.supabase), loadBomKategoriIds(ctx.supabase),
    ]);
  } catch (error) {
    return <ListLoadFailure error={error} label="Pengaturan bahan operasional medis" />;
  }
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href={BOM_PATH} className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Pengaturan Bahan Operasional Medis</span>
      </div>
      {ctx.role !== "OWNER" || !setelan || !akun || !kategori || !terpilih ? (
        <div className="crm-sec" style={{ textAlign: "center", color: "var(--td)", fontSize: 12, padding: "24px 0" }}>Hanya Owner yang boleh membuka pengaturan ini.</div>
      ) : (
        <div className="crm-sec">
          <SecHeader num="01" title="SETELAN" desc="Fitur mati sampai Owner mengaktifkannya dan memilih akun beban." />
          <PengaturanBom setelan={setelan} akun={akun} kategori={kategori} terpilih={terpilih} />
        </div>
      )}
    </>
  );
}
