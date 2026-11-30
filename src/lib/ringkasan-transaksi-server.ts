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

// ── Unduh Excel "semua cabang": satu baris per cabang (permintaan Andri, 30 Nov 2026) ──────────────────────────────────
export type RingkasanCabang = { id: string; nama: string; hasil: Ringkasan };
export type KartuPerCabang =
  | null // peran tidak berhak / fungsi belum terpasang
  | { galat: string }
  | {
      galat?: undefined;
      /** Kartu "Semua cabang" untuk periode terpilih (satu panggilan terpisah: pelanggan unik lintas cabang, 5 teratas, hari ini). */
      kartu: Extract<NonNullable<KartuRingkasan>, { sekarang: unknown }>;
      /** Satu ringkasan per cabang AKTIF yang boleh dibaca peran ini (RLS), urut nama; cabang tanpa transaksi tetap ada dengan angka 0. */
      perCabang: RingkasanCabang[];
    };

const KONKUREN_CABANG = 6;

/** Jalankan `kerja` untuk tiap item dengan paling banyak `batas` panggilan bersamaan (hasil urut sama dengan masukan). */
async function paralelTerbatas<T, R>(daftar: readonly T[], batas: number, kerja: (item: T) => Promise<R>): Promise<R[]> {
  const hasil: R[] = new Array(daftar.length);
  let berikut = 0;
  const pekerja = Array.from({ length: Math.min(batas, daftar.length) }, async () => {
    while (berikut < daftar.length) { const i = berikut++; hasil[i] = await kerja(daftar[i]); }
  });
  await Promise.all(pekerja);
  return hasil;
}

/**
 * Periode terpilih untuk SEMUA cabang sekaligus: kartu "Semua cabang" + satu panggilan fungsi database per cabang (sesi pengguna, jadi
 * daftar cabang dan angkanya persis yang boleh dibaca peran itu). Satu cabang gagal = seluruh unduhan gagal (tidak ada berkas setengah jadi).
 */
export async function muatRingkasanPerCabang(
  supabase: AnyClient,
  role: string | null | undefined,
  opsi: { periode?: string | string[] | null; hariIni: string },
): Promise<KartuPerCabang> {
  const kartu = await muatRingkasanTransaksi(supabase, role, { periode: opsi.periode, cabang: null, hariIni: opsi.hariIni });
  if (!kartu) return null;
  if (kartu.galat !== undefined) return { galat: kartu.galat };
  try {
    const hasil = await paralelTerbatas(kartu.cabangPilihan, KONKUREN_CABANG, async (c) => ({ c, h: await panggil(supabase, kartu.utama.dari, kartu.utama.sampai, c.id) }));
    if (hasil.some((x) => "belumAda" in x.h)) return null;
    return { kartu, perCabang: hasil.map(({ c, h }) => ({ id: c.id, nama: c.name, hasil: (h as { hasil: Ringkasan }).hasil })) };
  } catch (error) {
    console.error("[dashboard] ringkasan per cabang gagal dihitung", error);
    const kode = (error as { code?: string })?.code;
    return { galat: kode === "57014" ? "Perhitungan semua cabang terlalu lama. Coba periode yang lebih pendek." : "Ringkasan per cabang belum dapat dihitung. Coba lagi sebentar lagi." };
  }
}
