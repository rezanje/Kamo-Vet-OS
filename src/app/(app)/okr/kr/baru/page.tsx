import { createClient } from "@/lib/supabase/server";
import { OkrError, muatAkses, muatCabang, muatDetail, muatKatalog, muatPic } from "@/lib/okr-server";
import { adalahUuid, namaBulan } from "@/lib/okr";
import { Banner, FormItem, Galat, Kepala } from "@/components/okr/OkrUi";

// Key Result baru di bawah satu Objective (?objective=<id>).
export default async function KrBaruPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const akses = await muatAkses(supabase);
  const oid = sp.objective;
  if (!adalahUuid(oid)) return <><Kepala judul="Key Result baru" kembali="/okr" /><Galat pesan="Pilih Objective dulu dari halaman OKR." /></>;
  const kembali = `/okr/objective/${oid}`;
  if (!akses.kelola) return <><Kepala judul="Key Result baru" kembali={kembali} /><Galat pesan="Hanya pemegang hak “OKR — kelola” yang boleh menambah Key Result." /></>;
  try {
    const [d, katalog, cabang, pic] = await Promise.all([muatDetail(supabase, "objective", oid), muatKatalog(supabase), muatCabang(supabase), muatPic(supabase)]);
    return (
      <>
        <Kepala judul={`Key Result baru — ${d.item.nama} (${namaBulan(d.item.bulan)})`} kembali={kembali} />
        <Banner error={sp.error} />
        <div className="card" style={{ padding: "10px 12px" }}>
          <FormItem tipe="kr" item={null} bulan={d.item.bulan} induk={oid} katalog={katalog} cabang={cabang} pic={pic} kembali={`/okr/kr/baru?objective=${oid}`} kunci={crypto.randomUUID()} />
        </div>
      </>
    );
  } catch (e) {
    return <Galat pesan={e instanceof OkrError ? e.message : "Halaman belum dapat dimuat."} />;
  }
}
