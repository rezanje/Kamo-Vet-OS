import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { PengaturanPanel } from "@/components/followup-pipeline/PengaturanPanel";
import { HALAMAN_PIPELINE } from "@/lib/followup-pipeline";
import { muat, muatStatus } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";
import { aturanSetAksi, cabangAturAksi, petugasAturAksi, setelanAksi } from "../actions";

type Konf = { aturan: never[]; petugas: never[]; calon_petugas: never[]; cabang: never[] };

// Pengaturan: menu ON/OFF dan aturan angka (Owner), daftar petugas (Owner/Admin Umum). Tidak bergantung pada menu dinyalakan.
export default async function PengaturanPage() {
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  if (!st.ok || !st.data.boleh_kelola) return (<><Judul teks="Pengaturan Pipeline" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? "Pengaturan hanya untuk Owner dan Admin Umum." : st.pesan} /></>);
  const k = await muat<Konf>(supabase, "followup_konfigurasi");
  const s = st.data;
  return (
    <>
      <Judul teks="Pengaturan Pipeline" balik={HALAMAN_PIPELINE} />
      <PipelineTab aktif="pengaturan" manajer ringkasan={s.boleh_ringkasan} owner={s.level === "owner"} />
      {!k.ok && <Galat pesan={k.pesan} />}
      {k.ok && <PengaturanPanel aktif={s.aktif} izinWajib={s.izin_wajib} apiWaAktif={s.api_wa_aktif} kontrolPersen={s.kontrol_persen} owner={s.level === "owner"} aturan={k.data.aturan} petugas={k.data.petugas} calon={k.data.calon_petugas} cabang={k.data.cabang}
        setelan={setelanAksi} petugasAtur={petugasAturAksi} cabangAtur={cabangAturAksi} aturanSet={aturanSetAksi} />}
    </>
  );
}
