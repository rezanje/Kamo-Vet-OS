import { createClient } from "@/lib/supabase/server";
import { hariIniWIB } from "@/lib/tanggal";
import { bacaPeriodeOkr } from "@/lib/okr";
import { muatDaftarBulan, muatOkr, OkrError, periksaSesiOkr } from "@/lib/okr-server";
import { bacaTab, LayarOkr } from "@/components/okr/LayarOkr";

// Dashboard OKR & Task Manager (permintaan Aldi, 30 Nov 2026) — pengganti Google Sheet "OKR 2026". Hak: database (okr_boleh).
type Sp = Record<string, string | string[] | undefined>;
const satu = (v: string | string[] | undefined) => String(Array.isArray(v) ? v[0] ?? "" : v ?? "").slice(0, 200);

export default async function Page({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const sesi = await periksaSesiOkr(supabase);
  if (!sesi.ok) {
    return (
      <div className="card" role="alert">
        <div className="card-hd"><i className="ti ti-lock" /> Dashboard OKR</div>
        <p style={{ fontSize: 13 }}>Dashboard OKR hanya untuk Owner, Admin, Admin Umum, dan Finance.</p>
      </div>
    );
  }
  const hariIni = hariIniWIB();
  const { tahun, bulan } = bacaPeriodeOkr(satu(sp.tahun), satu(sp.bulan), hariIni);
  let muat: [Awaited<ReturnType<typeof muatOkr>>, Awaited<ReturnType<typeof muatDaftarBulan>>] | null = null;
  let kenal = false;
  try {
    muat = await Promise.all([muatOkr(supabase, sesi.role, tahun, bulan, hariIni), muatDaftarBulan(supabase)]);
  } catch (error) {
    console.error("[okr] halaman gagal dimuat", error);
    kenal = error instanceof OkrError;
  }
  if (!muat) {
    return (
      <div className="card" role="alert">
        <div className="card-hd"><i className="ti ti-alert-triangle" style={{ color: "#d97706" }} /> Dashboard OKR belum dapat dimuat</div>
        <p style={{ fontSize: 13 }}>{kenal ? "Data OKR belum bisa dibaca. Coba muat ulang halaman." : "Terjadi kesalahan. Coba muat ulang halaman."}</p>
      </div>
    );
  }
  const [data, daftarBulan] = muat;
  return (
    <LayarOkr
      data={data} tab={bacaTab(satu(sp.tab))} ubah={satu(sp.ubah)} hariIni={hariIni} daftarBulan={daftarBulan}
      saring={{ pic: satu(sp.pic), status: satu(sp.status), kr: satu(sp.kr) }}
      pesan={satu(sp.pesan)} galat={satu(sp.galat)}
    />
  );
}
