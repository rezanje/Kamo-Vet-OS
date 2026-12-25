import { atribusiPenjual } from "@/lib/laporan-tenaga-penjual";
import { hariIniWIB } from "@/lib/tanggal";
import {
  cocokkanDokter, hitungInsentifDokter, TAMPIL_INSENTIF,
  type HasilInsentif, type TampilInsentif,
} from "@/lib/insentif-dokter";
import { ringkasInsentifUntukGaji, type InsentifGaji } from "@/lib/insentif-dokter-gaji";
import { ambilOpsiFilterPenjual, ambilTenagaPenjual } from "../../penjual/data";

// Insentif Dokter memakai lapisan data laporan Penjualan per Tenaga Penjual apa adanya (baris, atribusi Dokter, netto,
// retur/refund, kepala paket), jadi omset per dokter per cabang sama dengan laporan itu.

export type ParamInsentif = { dari?: string; sampai?: string; cabang_id?: string; dokter?: string; tampilkan?: string; tampil?: string; versi?: string; rincian?: string };

export type DataInsentifSiap = {
  dari: string;
  sampai: string;
  cabangId: string;
  cabangNama: string;
  dokterId: string;
  dokterNama: string;
  tampilkan: TampilInsentif;
  cabangOptions: { id: string; name: string }[];
  dokterOptions: { id: string; label: string }[];
  hasil: HasilInsentif | null;
  pesanError: string;
};

const awalBulan = () => hariIniWIB().slice(0, 8) + "01";

export function bacaTampilkan(nilai: string | undefined): TampilInsentif {
  return (TAMPIL_INSENTIF as readonly string[]).includes(nilai ?? "") ? (nilai as TampilInsentif) : "semua";
}

export async function bacaInsentif(sp: ParamInsentif, siap: boolean): Promise<DataInsentifSiap> {
  const dari = sp.dari || awalBulan();
  const sampai = sp.sampai || hariIniWIB();
  const opsi = await ambilOpsiFilterPenjual();
  const karyawan = [...opsi.namaKaryawan.entries()].map(([id, nama]) => ({ id, nama }));
  const cocok = cocokkanDokter(karyawan);
  const dokterOptions = [...cocok.perKaryawan.entries()]
    .map(([id, dokter]) => ({ id, label: `${opsi.namaKaryawan.get(id) ?? dokter.nama} (kategori ${dokter.kategori})` }))
    .sort((a, b) => a.label.localeCompare(b.label, "id", { sensitivity: "base", numeric: true }));
  const cabangId = opsi.cabangOptions.some((c) => c.id === sp.cabang_id) ? sp.cabang_id! : "";
  const dokterId = dokterOptions.some((d) => d.id === sp.dokter) ? sp.dokter! : "";
  const dasar = {
    dari, sampai, cabangId, dokterId, tampilkan: bacaTampilkan(sp.tampilkan),
    cabangNama: cabangId ? opsi.cabangOptions.find((c) => c.id === cabangId)?.name ?? cabangId : "Semua cabang yang dapat diakses",
    dokterNama: dokterId ? dokterOptions.find((d) => d.id === dokterId)?.label ?? dokterId : "Semua dokter berkategori",
    cabangOptions: opsi.cabangOptions, dokterOptions,
  };
  if (!siap) return { ...dasar, hasil: null, pesanError: opsi.pesanError };
  const data = await ambilTenagaPenjual({ dari, sampai, cabangId });
  if (data.pesanError) return { ...dasar, hasil: null, pesanError: data.pesanError };
  const hasil = hitungInsentifDokter({
    atribusi: atribusiPenjual(data.rows).filter((a) => !cabangId || a.baris.cabangId === cabangId),
    karyawan, dokterId: dokterId || undefined,
  });
  return { ...dasar, hasil, pesanError: "" };
}

/**
 * Insentif dokter untuk penggajian: rentang satu periode gaji, SEMUA cabang, semua dokter berkategori — hitungan yang
 * sama dengan laporan ini. Sumber yang gagal dibaca dilempar sebagai galat (penggajian tidak boleh menganggapnya nol).
 * Penggajian hanya dijalankan OWNER, jadi seluruh cabang terbaca.
 */
export async function insentifDokterUntukGaji(dari: string, sampai: string): Promise<Map<string, InsentifGaji>> {
  const opsi = await ambilOpsiFilterPenjual();
  if (opsi.pesanError) throw new Error(`Insentif dokter belum dapat dihitung: ${opsi.pesanError}`);
  const karyawan = [...opsi.namaKaryawan.entries()].map(([id, nama]) => ({ id, nama }));
  const data = await ambilTenagaPenjual({ dari, sampai });
  if (data.pesanError) throw new Error(`Insentif dokter belum dapat dihitung: ${data.pesanError}`);
  return ringkasInsentifUntukGaji(hitungInsentifDokter({ atribusi: atribusiPenjual(data.rows), karyawan }));
}
