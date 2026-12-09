import { FollowUpPelanggan } from "@/components/FollowUpPelanggan";
import { PipelineCRM } from "@/components/PipelineCRM";
import { bacaFilter } from "@/lib/marketing-followup";
import { MarketingError, muatDaftarMarketing, periksaAksesMarketing, type AksesMarketing } from "@/lib/marketing-followup-server";
import { TAB_PIPELINE, bacaFilterPipeline } from "@/lib/marketing-pipeline";
import { muatJumlahBaru, muatPapan, muatRiwayatPelanggan, muatTindak } from "@/lib/marketing-pipeline-server";
import { muatNaskahLama } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";
import type { HasilDaftar } from "@/lib/marketing-followup";
import { catatDihubungiAksi, pindahTahapAksi } from "./actions";

type SearchParams = Record<string, string | string[] | undefined>;
const GALAT_UMUM = "Daftar belum dapat dimuat. Muat ulang sebentar lagi.";

async function halamanPipeline(searchParams: SearchParams, akses: AksesMarketing) {
  // Naskah WhatsApp dari Template pesan (L_*); null = teks bawaan lama.
  const filter = bacaFilterPipeline(searchParams);
  const supabase = await createClient();
  try {
    const [papan, tindak, baru, riwayat, naskah] = await Promise.all([
      muatPapan(supabase, filter), muatTindak(supabase, filter), muatJumlahBaru(supabase),
      filter.riwayat ? muatRiwayatPelanggan(supabase, filter.riwayat, filter.hari) : Promise.resolve(null),
      muatNaskahLama(supabase),
    ]);
    return <PipelineCRM papan={papan} tindak={tindak} baru={baru} filter={filter} riwayat={riwayat} bolehUnduh={akses.bolehUnduh} catat={catatDihubungiAksi} pindah={pindahTahapAksi} naskah={naskah} />;
  } catch (e) {
    return <div className="p2ban" role="alert" style={{ color: "#b91c1c" }}>{e instanceof MarketingError ? e.message : GALAT_UMUM}</div>;
  }
}

// Follow up pelanggan (marketing): siapa yang perlu dihubungi + Pipeline tahap demi tahap. Hanya baca + catatan kontak + pindah tahap; tidak ada kirim otomatis.
export default async function FollowUpPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const akses = await periksaAksesMarketing(supabase);
  if (!akses.ok) {
    return <div className="p2ban" role="alert">Halaman ini berisi nomor HP pelanggan dan belum diizinkan untuk akun Anda. Minta Owner mencentang &quot;Follow up pelanggan&quot; di Akses Grup (CRM).</div>;
  }
  const tab = Array.isArray(sp.tab) ? sp.tab[0] : sp.tab;
  if (tab === TAB_PIPELINE) return halamanPipeline(sp, akses);
  const filter = bacaFilter(sp);
  let data: HasilDaftar | null = null;
  let galat = "";
  const naskah = await muatNaskahLama(supabase);
  try { data = await muatDaftarMarketing(supabase, filter); }
  catch (e) { galat = e instanceof MarketingError ? e.message : GALAT_UMUM; }
  if (!data) return <div className="p2ban" role="alert" style={{ color: "#b91c1c" }}>{galat}</div>;
  return <FollowUpPelanggan data={data} filter={filter} bolehUnduh={akses.bolehUnduh} catat={catatDihubungiAksi} naskah={naskah} />;
}
