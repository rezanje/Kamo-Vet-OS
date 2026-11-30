// Pembaca kartu "Ringkasan Transaksi & Pelanggan" di Dashboard (HANYA BACA). Satu panggilan fungsi database per periode
// (periode terpilih, pembandingnya, dan "hari ini"); tidak ada penarikan baris ke aplikasi. Galat tidak boleh menjatuhkan Dashboard.
import { fungsiBelumAda } from "./laporan-struk-kasir";
import {
  bacaPeriode, bacaRingkasan, bolehLihatRingkasan, FUNGSI_RINGKASAN, susunPeriode,
  type Periode, type RentangBerlabel, type Ringkasan,
} from "./ringkasan-transaksi";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type CabangPilihan = { id: string; name: string };

export type KartuRingkasan =
  | null // peran tidak berhak / fungsi belum terpasang: kartu tidak ditampilkan
  | { galat: string; periode: Periode; cabang: string; cabangPilihan: CabangPilihan[] }
  | {
      galat?: undefined;
      periode: Periode; cabang: string; cabangPilihan: CabangPilihan[];
      utama: RentangBerlabel; pembanding: RentangBerlabel;
      sekarang: Ringkasan;
      /** null = pembanding tidak dapat dibaca (kartu tetap tampil tanpa selisih). */
      sebelum: Ringkasan | null;
      /** null = periode terpilih sudah "hari ini", atau tidak dapat dibaca. */
      hariIni: Ringkasan | null;
    };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function panggil(supabase: AnyClient, dari: string, sampai: string, cabang: string): Promise<{ hasil: Ringkasan } | { belumAda: true }> {
  const { data, error } = await supabase.rpc(FUNGSI_RINGKASAN, { p_dari: dari, p_sampai: sampai, p_cabang: cabang || null });
  if (error) {
    if (fungsiBelumAda(error, FUNGSI_RINGKASAN)) return { belumAda: true };
    throw Object.assign(new Error(`Ringkasan transaksi gagal dibaca: ${error.message}`), { code: error.code });
  }
  return { hasil: bacaRingkasan(data) };
}

export async function muatRingkasanTransaksi(
  supabase: AnyClient,
  role: string | null | undefined,
  opsi: { periode?: string | string[] | null; cabang?: string | string[] | null; hariIni: string },
): Promise<KartuRingkasan> {
  if (!bolehLihatRingkasan(role) || typeof supabase?.rpc !== "function") return null;
  const periode = bacaPeriode(opsi.periode);
  const { utama, pembanding } = susunPeriode(periode, opsi.hariIni);

  // Pilihan cabang: hanya cabang aktif yang boleh dibaca peran ini (RLS); cabang di URL yang tidak ada di daftar = Semua cabang.
  let cabangPilihan: CabangPilihan[] = [];
  try {
    const { data } = await supabase.from("branches").select("id, name").eq("is_active", true).order("name");
    cabangPilihan = Array.isArray(data) ? (data as CabangPilihan[]) : [];
  } catch { cabangPilihan = []; }
  const mentah = String(Array.isArray(opsi.cabang) ? opsi.cabang[0] : opsi.cabang ?? "");
  const cabang = UUID.test(mentah) && cabangPilihan.some((c) => c.id === mentah) ? mentah : "";

  try {
    const [a, b, c] = await Promise.all([
      panggil(supabase, utama.dari, utama.sampai, cabang),
      panggil(supabase, pembanding.dari, pembanding.sampai, cabang).catch(() => null),
      periode === "hari-ini" ? Promise.resolve(null) : panggil(supabase, opsi.hariIni, opsi.hariIni, cabang).catch(() => null),
    ]);
    if ("belumAda" in a) return null; // migrasi belum dipasang: kartu disembunyikan, Dashboard tetap seperti semula
    return {
      periode, cabang, cabangPilihan, utama, pembanding, sekarang: a.hasil,
      sebelum: b && "hasil" in b ? b.hasil : null,
      hariIni: c && "hasil" in c ? c.hasil : null,
    };
  } catch (error) {
    console.error("[dashboard] ringkasan transaksi gagal dihitung", error);
    const kode = (error as { code?: string })?.code;
    return {
      galat: kode === "57014" ? "Perhitungan terlalu lama. Coba periode yang lebih pendek atau pilih satu cabang." : "Ringkasan transaksi belum dapat dihitung. Coba muat ulang halaman.",
      periode, cabang, cabangPilihan,
    };
  }
}
