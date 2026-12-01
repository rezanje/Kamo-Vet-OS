// Pembaca sisi server untuk Dashboard Marketing tahap 1 (HANYA BACA). Satu panggilan fungsi database per blok per periode (periode terpilih
// dan pembandingnya); tidak ada penarikan baris ke aplikasi. Galat satu blok tidak menjatuhkan blok lain maupun Dashboard.
import { fungsiBelumAda } from "./laporan-struk-kasir";
import { muatKartuMarketing, periksaAksesMarketing, type KartuMarketing } from "./marketing-followup-server";
import { FUNGSI_DAFTAR } from "./marketing-followup";
import { ADMIN_ONLINE } from "./admin-online";
import {
  BATAS_EXCEL, BATAS_RINCI, BATAS_TOP, FUNGSI_HASIL, FUNGSI_PELANGGAN, FUNGSI_PROMO, FUNGSI_TERLARIS, bacaHasilFollowUp, bacaPelanggan, bacaPromo, bacaTerlaris,
  bolehLihatUang, pesanGalatMarketing, periodeMarketing,
  type DetailPelanggan, type FilterMarketing, type HasilFollowUp, type Pelanggan, type Promo, type Terlaris,
} from "./marketing-dashboard";
import type { RentangBerlabel } from "./ringkasan-transaksi";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type CabangPilihan = { id: string; name: string };
export type Muat<T> = { galat: string } | { galat?: undefined; sekarang: T; sebelum: T | null };

export type DashboardMarketing = {
  /** false = peran tidak berhak melihat blok baru (Admin Online): hanya KPI lama. */
  tampil: boolean;
  filter: FilterMarketing;
  utama: RentangBerlabel; pembanding: RentangBerlabel;
  cabangPilihan: CabangPilihan[];
  lihatUang: boolean;
  /** Peran boleh membuka Follow up pelanggan (Owner / dicentang di Akses Grup): blok Hasil Follow Up dan kartu Perlu follow up. */
  aksesFollowUp: boolean;
  pelanggan: Muat<Pelanggan> | null;
  promo: Muat<Promo> | null;
  terlaris: { galat: string } | { galat?: undefined; sekarang: Terlaris };
  hasil: Muat<HasilFollowUp> | null;
};

async function panggil<T>(supabase: AnyClient, fungsi: string, args: Record<string, unknown>, baca: (d: unknown) => T | null): Promise<{ hasil: T } | { belumAda: true }> {
  const { data, error } = await supabase.rpc(fungsi, args);
  if (error) {
    if (fungsiBelumAda(error, fungsi)) return { belumAda: true };
    throw Object.assign(new Error(`${fungsi}: ${error.message}`), { code: error.code, message: error.message });
  }
  const hasil = baca(data);
  if (!hasil) throw new Error(`${fungsi}: bentuk hasil tidak dikenal`);
  return { hasil };
}

/** Utama + pembanding paralel; pembanding yang gagal = null (blok tetap tampil tanpa selisih). */
async function muatPasangan<T>(
  supabase: AnyClient, fungsi: string, baca: (d: unknown) => T | null, utama: RentangBerlabel, pembanding: RentangBerlabel, args: (r: { dari: string; sampai: string }) => Record<string, unknown>,
): Promise<Muat<T> | null> {
  try {
    const [a, b] = await Promise.all([
      panggil(supabase, fungsi, args(utama), baca),
      panggil(supabase, fungsi, args(pembanding), baca).catch(() => null),
    ]);
    if ("belumAda" in a) return null;
    return { sekarang: a.hasil, sebelum: b && "hasil" in b ? b.hasil : null };
  } catch (error) {
    console.error(`[dashboard-marketing] ${fungsi} gagal`, error);
    return { galat: pesanGalatMarketing(error as { code?: string; message?: string }) };
  }
}

const rinciPelanggan = (f: FilterMarketing): DetailPelanggan | null => (f.rinci && ["aktif", "baru", "lama", "tidur"].includes(f.rinci) ? (f.rinci as DetailPelanggan) : null);

/** Muat seluruh blok Dashboard Marketing untuk filter terpilih. `unduh` = batas baris Excel (tanpa pembanding). */
export async function muatDashboardMarketing(
  supabase: AnyClient, role: string | null | undefined, filter: FilterMarketing, hariIni: string,
): Promise<DashboardMarketing> {
  const { utama, pembanding } = periodeMarketing(filter, hariIni);
  const basis = { filter, utama, pembanding, lihatUang: bolehLihatUang(role), cabangPilihan: [] as CabangPilihan[] };
  if (!role || role.toUpperCase() === ADMIN_ONLINE || typeof supabase?.rpc !== "function") {
    return { ...basis, tampil: false, aksesFollowUp: false, pelanggan: null, promo: null, terlaris: { galat: "—" }, hasil: null };
  }
  let cabangPilihan: CabangPilihan[] = [];
  try {
    const { data } = await supabase.from("branches").select("id, name").eq("is_active", true).order("name");
    cabangPilihan = Array.isArray(data) ? (data as CabangPilihan[]) : [];
  } catch { cabangPilihan = []; }
  const cabang = cabangPilihan.some((c) => c.id === filter.cabang) ? filter.cabang : "";
  const f: FilterMarketing = { ...filter, cabang };
  const p_cabang = cabang || null;
  const rinci = rinciPelanggan(f);
  const akses = await periksaAksesMarketing(supabase).catch(() => ({ ok: false }));

  const [pelanggan, promo, terlaris, hasil] = await Promise.all([
    muatPasangan(supabase, FUNGSI_PELANGGAN, bacaPelanggan, utama, pembanding, (r) => ({
      p_dari: r.dari, p_sampai: r.sampai, p_cabang, p_tidur: f.tidur, p_detail: r === utama ? rinci : null, p_limit: r === utama && rinci ? BATAS_RINCI : 0, p_hari_ini: hariIni,
    })),
    muatPasangan(supabase, FUNGSI_PROMO, bacaPromo, utama, pembanding, (r) => ({
      p_dari: r.dari, p_sampai: r.sampai, p_cabang, p_limit: r === utama && f.rinci && ["promo", "voucher", "kampanye"].includes(f.rinci) ? BATAS_RINCI : BATAS_TOP, p_hari_ini: hariIni,
    })),
    (async () => {
      try {
        const r = await panggil(supabase, FUNGSI_TERLARIS, { p_dari: utama.dari, p_sampai: utama.sampai, p_cabang, p_bagian: f.bagian, p_limit: f.rinci === "terlaris" ? BATAS_RINCI : BATAS_TOP }, bacaTerlaris);
        return "belumAda" in r ? ({ galat: pesanGalatMarketing({ code: "42883" }) } as const) : ({ sekarang: r.hasil } as const);
      } catch (error) {
        console.error("[dashboard-marketing] terlaris gagal", error);
        return { galat: pesanGalatMarketing(error as { code?: string; message?: string }) } as const;
      }
    })(),
    akses.ok
      ? muatPasangan(supabase, FUNGSI_HASIL, bacaHasilFollowUp, utama, pembanding, (r) => ({
        p_dari: r.dari, p_sampai: r.sampai, p_cabang, p_hari: f.hari, p_limit: r === utama && (f.rinci === "hasil" || f.rinci === "klinik") ? BATAS_RINCI : 0, p_hari_ini: hariIni,
      }))
      : Promise.resolve(null),
  ]);
  return { ...basis, filter: f, cabangPilihan, tampil: true, aksesFollowUp: akses.ok === true, pelanggan, promo, terlaris, hasil };
}

/** Untuk unduhan Excel: satu blok, batas baris besar, tanpa pembanding. Gerbang peran diperiksa pemanggil. */
export async function muatBlokUnduh(
  supabase: AnyClient, blok: "promo" | "pelanggan" | "terlaris" | "hasil", filter: FilterMarketing, hariIni: string,
): Promise<{ galat: string } | { galat?: undefined; pelanggan?: Pelanggan[]; promo?: Promo; terlaris?: Terlaris; hasil?: HasilFollowUp; utama: RentangBerlabel }> {
  const { utama } = periodeMarketing(filter, hariIni);
  const p_cabang = filter.cabang || null;
  try {
    if (blok === "pelanggan") {
      const hasil: Pelanggan[] = [];
      for (const detail of ["aktif", "baru", "lama", "tidur"] as const) {
        const r = await panggil(supabase, FUNGSI_PELANGGAN, { p_dari: utama.dari, p_sampai: utama.sampai, p_cabang, p_tidur: filter.tidur, p_detail: detail, p_limit: BATAS_EXCEL, p_hari_ini: hariIni }, bacaPelanggan);
        if ("belumAda" in r) return { galat: pesanGalatMarketing({ code: "42883" }) };
        hasil.push(r.hasil);
      }
      return { pelanggan: hasil, utama };
    }
    if (blok === "promo") {
      const r = await panggil(supabase, FUNGSI_PROMO, { p_dari: utama.dari, p_sampai: utama.sampai, p_cabang, p_limit: BATAS_EXCEL, p_hari_ini: hariIni }, bacaPromo);
      return "belumAda" in r ? { galat: pesanGalatMarketing({ code: "42883" }) } : { promo: r.hasil, utama };
    }
    if (blok === "terlaris") {
      const r = await panggil(supabase, FUNGSI_TERLARIS, { p_dari: utama.dari, p_sampai: utama.sampai, p_cabang, p_bagian: "semua", p_limit: BATAS_EXCEL }, bacaTerlaris);
      return "belumAda" in r ? { galat: pesanGalatMarketing({ code: "42883" }) } : { terlaris: r.hasil, utama };
    }
    const r = await panggil(supabase, FUNGSI_HASIL, { p_dari: utama.dari, p_sampai: utama.sampai, p_cabang, p_hari: filter.hari, p_limit: BATAS_EXCEL, p_hari_ini: hariIni }, bacaHasilFollowUp);
    return "belumAda" in r ? { galat: pesanGalatMarketing({ code: "42883" }) } : { hasil: r.hasil, utama };
  } catch (error) {
    console.error("[dashboard-marketing] unduh gagal", error);
    return { galat: pesanGalatMarketing(error as { code?: string; message?: string }) };
  }
}

/**
 * Kartu "Perlu follow up" menurut cabang dan ambang tidur yang dipilih di Dashboard Marketing (tautan ke /crm/follow-up membawa saringan yang sama,
 * jadi angka kartu == total daftar yang dibuka). Tanpa cabang dan ambang bawaan = pembaca kartu lama.
 */
export async function muatKartuFollowUpTersaring(client: AnyClient, opsi: { cabang: string; hari: number }): Promise<KartuMarketing> {
  if (!opsi.cabang && opsi.hari === 90) return muatKartuMarketing(client);
  const akses = await periksaAksesMarketing(client);
  if (!akses.ok) return null;
  try {
    const hitung = async (tab: string) => {
      const { data, error } = await client.rpc(FUNGSI_DAFTAR, {
        p_tab: tab, p_hari: tab === "lama" ? opsi.hari : 90, p_cabang: opsi.cabang || null, p_cabang_kosong: false, p_status: "belum", p_cari: null,
        p_interval: 30, p_depan: 0, p_cooldown: 14, p_limit: 0,
      });
      if (error) throw error;
      const total = (data as { total?: unknown } | null)?.total;
      if (typeof total !== "number" || !Number.isFinite(total)) throw new Error("total tidak dikenal");
      return total;
    };
    const [lama, grooming, hariIni] = await Promise.all([hitung("lama"), hitung("grooming"), hitung("hari_ini")]);
    return { lama, grooming, hariIni };
  } catch (error) {
    console.error("[dashboard-marketing] kartu follow up gagal", error);
    return { galat: "Angka follow up belum dapat dihitung. Muat ulang sebentar lagi." };
  }
}
