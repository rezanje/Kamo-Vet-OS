import { createClient } from "@/lib/supabase/server";
import { OkrError, muatAkses, muatCabang, muatKatalog, muatPic } from "@/lib/okr-server";
import { UNIT_OKR, awalBulan, bulanBerjalan, namaBulan, type UnitOkr } from "@/lib/okr";
import { hariIniWIB } from "@/lib/tanggal";
import { Banner, FormItem, Galat, Kepala } from "@/components/okr/OkrUi";

// Objective baru. Hanya pemegang okr.kelola (database memeriksa ulang).
export default async function ObjectiveBaruPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const akses = await muatAkses(supabase);
  const bulan = awalBulan(sp.bulan) ?? bulanBerjalan(hariIniWIB());
  const kembali = `/okr?bulan=${bulan.slice(0, 7)}`;
  if (!akses.kelola) return <><Kepala judul="Objective baru" kembali={kembali} /><Galat pesan="Hanya Owner, Admin, Admin Umum (atau akun yang diberi hak “OKR — kelola”) yang boleh menambah Objective." /></>;
  try {
    const [katalog, cabang, pic] = await Promise.all([muatKatalog(supabase), muatCabang(supabase), muatPic(supabase)]);
    const unit = (UNIT_OKR as readonly string[]).includes(sp.unit ?? "") ? (sp.unit as UnitOkr) : undefined;
    return (
      <>
        <Kepala judul={`Objective baru — ${namaBulan(bulan)}`} kembali={kembali} />
        <Banner error={sp.error} />
        <div className="card" style={{ padding: "10px 12px" }}>
          <FormItem tipe="objective" item={null} bulan={bulan} unit={unit} katalog={katalog} cabang={cabang} pic={pic} kembali={`/okr/baru?bulan=${bulan.slice(0, 7)}`} kunci={crypto.randomUUID()} />
        </div>
      </>
    );
  } catch (e) {
    return <Galat pesan={e instanceof OkrError ? e.message : "Halaman belum dapat dimuat."} />;
  }
}
