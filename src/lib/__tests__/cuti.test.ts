import { describe, expect, it } from "vitest";
import {
  jenisFotoDariPath, pathLampiranCuti, pesanCuti, ringkasSaldoCuti, tanggalTertutupCuti, type SaldoCuti,
} from "@/lib/cuti";
import { rekapAbsensiJadwal } from "@/lib/laporan-hris";
import { hitungGaji } from "@/lib/payroll";

const EMP = "11111111-1111-4111-8111-111111111111";

describe("tanggalTertutupCuti", () => {
  it("izin yang sebagian tidak tertutup jatah: tanggal Alfa tidak dimaafkan", () => {
    expect(tanggalTertutupCuti({
      employee_id: EMP, jenis: "Izin", tanggal_mulai: "2026-12-14", tanggal_selesai: "2026-12-16", tanggal_alfa: ["2026-12-16"],
    })).toEqual(["2026-12-14", "2026-12-15"]);
  });
  it("cuti, sakit, cuti khusus: seluruh rentang dimaafkan; data lama tanpa kolom alfa tetap jalan", () => {
    expect(tanggalTertutupCuti({ employee_id: EMP, jenis: "Sakit", tanggal_mulai: "2026-12-01", tanggal_selesai: null }))
      .toEqual(["2026-12-01"]);
    expect(tanggalTertutupCuti({ employee_id: EMP, jenis: "Cuti Khusus", tanggal_mulai: "2026-12-01", tanggal_selesai: "2026-12-03", tanggal_alfa: [] }))
      .toHaveLength(3);
  });
  it("lembur lama di tabel cuti bukan alasan tidak masuk", () => {
    expect(tanggalTertutupCuti({ employee_id: EMP, jenis: "Lembur", tanggal_mulai: "2026-12-01", tanggal_selesai: null })).toEqual([]);
  });
});

describe("penggajian & laporan membaca Alfa dari izin tanpa jatah", () => {
  const jadwal = ["2026-12-14", "2026-12-15", "2026-12-16"];
  const izin = { employee_id: EMP, jenis: "Izin", tanggal_mulai: "2026-12-14", tanggal_selesai: "2026-12-16", tanggal_alfa: ["2026-12-16"] };

  it("slip gaji: 1 hari Alfa dipotong, 2 hari tertutup jatah tidak", () => {
    const r = hitungGaji({
      gajiPokok: 1_000_000, jadwal: jadwal.map((tanggal) => ({ tanggal, isLibur: false, jamMasuk: "08:00" })), absen: [],
      tanggalCuti: tanggalTertutupCuti(izin), komponen: [], jamLembur: 0, kasbon: [], reimburse: 0, komisi: 0, penyesuaian: 0,
      aturan: { telat_mulai_menit: 0, telat_blok_menit: 0, telat_nominal_per_blok: 0, telat_maks: 0, bolos_per_hari: 50_000, lembur_per_jam: 0 },
    } as unknown as Parameters<typeof hitungGaji>[0]);
    expect(r.hariBolos).toBe(1);
    expect(r.potonganBolos).toBe(50_000);
  });

  it("laporan absensi: 2 hari izin, 1 hari Alpha", () => {
    const rekap = rekapAbsensiJadwal({
      jadwal: jadwal.map((tanggal) => ({ employee_id: EMP, tanggal, is_libur: false, jam_masuk: "08:00", jam_pulang: "17:00" })),
      absen: [], lembur: [], cuti: [izin], awal: "2026-12-01", akhir: "2026-12-31", hariIni: "2026-12-31", menitSekarang: 23 * 60, toleransiMenit: 0,
    }).get(EMP)!;
    expect(rekap.izin).toBe(2);
    expect(rekap.alpha).toBe(1);
  });
});

describe("lampiran & pesan", () => {
  it("path lampiran sesuai pola database", () => {
    const p = pathLampiranCuti(EMP, "surat", "22222222-2222-4222-8222-222222222222");
    expect(p).toBe(`${EMP}/surat-22222222-2222-4222-8222-222222222222.jpg`);
    expect(jenisFotoDariPath(p)).toBe("surat");
    expect(jenisFotoDariPath(`${EMP}/obat-x.jpg`)).toBe("obat");
  });
  it("pesan database ditampilkan tanpa kode", () => {
    expect(pesanCuti({ message: "CUTI_JATAH_KURANG: sisa jatah cuti 2 hari, pengajuan ini 3 hari." }))
      .toBe("Sisa jatah cuti 2 hari, pengajuan ini 3 hari.");
    expect(pesanCuti({ code: "PGRST202", message: "Could not find the function public.ajukan_cuti" })).toMatch(/sedang diperbarui/);
    expect(pesanCuti({ message: "boom" })).toBe("Pengajuan gagal disimpan, coba lagi.");
  });
});

describe("ringkasSaldoCuti", () => {
  const dasar: SaldoCuti = { employee_id: EMP, jatah_tahunan: 12, tgl_masuk: "2020-01-15", berlaku_mulai: "2021-01-15", hak: 12, terpakai: 5, menunggu: 2, sisa: 7 };
  it("menampilkan sisa dan yang menunggu", () => {
    expect(ringkasSaldoCuti(dasar, 2026)).toBe("Sisa cuti 2026: 7 hari dari 12 hari · 2 hari masih menunggu persetujuan.");
  });
  it("tanpa jatah diarahkan ke izin; belum genap setahun menyebut tanggal berlaku", () => {
    expect(ringkasSaldoCuti({ ...dasar, jatah_tahunan: 0 }, 2026)).toMatch(/ajukan Izin/);
    expect(ringkasSaldoCuti({ ...dasar, tgl_masuk: "2026-03-01", berlaku_mulai: "2027-03-01", hak: 0, terpakai: 0, menunggu: 0, sisa: 0 }, 2026))
      .toBe("Jatah cuti mulai berlaku 1 Mar 2027 (genap 1 tahun kerja).");
    expect(ringkasSaldoCuti({ ...dasar, tgl_masuk: null }, 2026)).toMatch(/belum diisi HR/);
  });
});
