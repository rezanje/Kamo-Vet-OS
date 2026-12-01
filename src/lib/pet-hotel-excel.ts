// Unduh Excel Pet Hotel: tugas hari ini, laporan per cabang, hunian per hari. Data = yang sama dengan layar (dibaca ulang di server dengan sesi pengguna).
// Tanpa nomor HP pemilik/staf. Teks lewat teksSel (bukan rumus). Pustaka & gaya sama dengan unduhan lain (exceljs, kepala tebal, panes beku).
import ExcelJS from "exceljs";
import { FORMAT_BILANGAN, FORMAT_PERSEN, teksSel } from "@/lib/ringkasan-transaksi-excel";
import { LABEL_STATUS, labelFrekuensi, tanggalPendekWIB, type Laporan, type Papan } from "@/lib/pet-hotel";

export const NAMA_LEMBAR_PH = { papan: "Tugas", laporan: "Laporan per cabang", hunian: "Hunian per hari", keterangan: "Keterangan" } as const;
export const KOLOM_TUGAS = ["Cabang", "Hewan", "Pemilik", "Jam feeding", "Status", "Waktu dicatat", "Makanan", "Frekuensi", "Alergi"] as const;
export const KOLOM_LAPORAN = ["Cabang", "Tamu", "Hari inap", "Feeding terjadwal (jatuh tempo)", "Selesai", "Dilewati", "Tanpa catatan", "Kepatuhan", "Visit di luar jadwal", "Foto/video"] as const;

export function namaBerkasPetHotel(dari: string, sampai: string, tanggal: string): string {
  return `Pet-Hotel_${tanggal}_laporan-${dari}-sd-${sampai}.xlsx`.replace(/[^A-Za-z0-9._-]/g, "");
}

function kepala(sheet: ExcelJS.Worksheet) {
  sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
  sheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF16213E" } };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
}

export async function bangunExcelPetHotel(papan: Papan, laporan: Laporan, opsi: { cabangDipilih: string | null }): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const tugas = book.addWorksheet(NAMA_LEMBAR_PH.papan);
  tugas.addRow([...KOLOM_TUGAS]);
  kepala(tugas);
  for (const t of papan.tamu) {
    const dasar = [teksSel(t.branch_name), teksSel(t.pet_name ?? "—"), teksSel(t.owner_name ?? "—")];
    const info = [teksSel(t.makanan_dari ? `${t.makanan_dari === "klinik" ? "Dari klinik" : "Dari pemilik"}${t.merek ? ` · ${t.merek}` : ""}${t.porsi ? ` · ${t.porsi}` : ""}` : "Belum check-in"),
      teksSel(labelFrekuensi(t.feeding_jam)), t.alergi_ada ? "Ada (lihat check-in)" : "—"];
    if (t.slots.length === 0) tugas.addRow([...dasar, "—", t.ada_rencana ? "Tidak ada jadwal" : "Belum check-in", "—", ...info]);
    for (const s of t.slots) tugas.addRow([...dasar, s.jam, LABEL_STATUS[s.status], s.waktu ? new Date(s.waktu).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" }) : "—", ...info]);
  }
  [18, 18, 20, 12, 12, 22, 34, 28, 18].forEach((w, i) => { tugas.getColumn(i + 1).width = w; });

  const lap = book.addWorksheet(NAMA_LEMBAR_PH.laporan);
  lap.addRow([...KOLOM_LAPORAN]);
  kepala(lap);
  for (const c of laporan.per_cabang) {
    lap.addRow([teksSel(c.branch_name), c.tamu, c.hari_inap, c.jatuh_tempo, c.selesai, c.dilewati, c.tanpa_catatan, c.kepatuhan_pct === null ? null : c.kepatuhan_pct / 100, c.sesi_tambahan, c.media]);
  }
  lap.getColumn(8).numFmt = FORMAT_PERSEN;
  for (const k of [2, 3, 4, 5, 6, 7, 9, 10]) lap.getColumn(k).numFmt = FORMAT_BILANGAN;
  [24, 8, 10, 26, 10, 10, 14, 11, 20, 12].forEach((w, i) => { lap.getColumn(i + 1).width = w; });

  const hun = book.addWorksheet(NAMA_LEMBAR_PH.hunian);
  hun.addRow(["Tanggal", "Tamu menginap"]);
  kepala(hun);
  for (const h of laporan.per_hari) hun.addRow([tanggalPendekWIB(h.tanggal), h.hunian]);
  hun.getColumn(1).width = 16; hun.getColumn(2).width = 16;

  const ket = book.addWorksheet(NAMA_LEMBAR_PH.keterangan);
  ket.addRows([
    ["Pet Hotel"], ["Tanggal tugas", papan.tanggal], ["Periode laporan", `${laporan.dari} s.d. ${laporan.sampai}`], ["Cabang", opsi.cabangDipilih ? teksSel(opsi.cabangDipilih) : "Semua cabang yang boleh diakses"],
    ["Terlewat", `Slot feeding yang lewat lebih dari ${papan.terlewat_menit} menit dari jadwal dan belum dicatat`],
    ["Kepatuhan", "Feeding selesai dibagi feeding yang sudah jatuh tempo pada jam data diambil (yang belum waktunya tidak dihitung)"],
    ["Visit di luar jadwal", "Visit monitoring/bermain/jalan/mandi/obat dan feeding di luar jam jadwal"],
    ["Catatan", "Tanpa nomor HP. Penagihan tidak berubah oleh fitur Pet Hotel."],
  ].map((r) => r.map((v) => (typeof v === "string" ? teksSel(v) : v))));
  ket.getColumn(1).width = 22; ket.getColumn(2).width = 90;
  return Buffer.from(await book.xlsx.writeBuffer());
}
