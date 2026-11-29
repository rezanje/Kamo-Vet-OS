// Blast pengingat tagihan lewat WhatsApp (29 Nov 2026). Bagian murni (tanpa database) supaya bisa dites tanpa server.
//
// Tagihan belum lunas memakai rumus yang SAMA dengan Keuangan → Piutang:
//   klinik/ranap : invoices tidak void, paid_status ≠ Lunas, sisa = total − dp_amount − Σ invoice_payments
//   reseller     : sales_invoices status ≠ batal, sisa = total − carried_paid − returned_ar − Σ sales_receipts
// Satu pesan per pelanggan per cabang (rekening per cabang), berisi tagihan yang jatuh tempo diingatkan hari itu.

export type SumberTagihan = "klinik" | "ranap" | "reseller";
export type Tagihan = {
  source: SumberTagihan; refId: string; refNo: string; tanggal: string | null; total: number; sisa: number;
  customerId: string; customerName: string; phone: string | null; branchId: string | null; branchName: string | null;
};
export type AturanBlast = {
  is_enabled: boolean; template: string | null; min_days_overdue: number | null; repeat_every_days: number | null;
  max_reminders: number | null; send_weekdays: number[] | null; min_amount: number | null;
  include_clinic: boolean; include_inpatient: boolean; include_reseller: boolean;
};
export type Rekening = { branch_id: string; bank: string; account_no: string; account_name: string; note: string | null };
export type RiwayatTagihan = { source: SumberTagihan; ref_id: string; reminded_on: string };
export type KelompokBlast = {
  customerId: string; customerName: string; phone: string; branchId: string; branchName: string;
  tagihan: Tagihan[]; totalSisa: number; message: string;
};
export type Lewati = { customerName: string; branchName: string; alasan: string; jumlahTagihan: number };

export const PLACEHOLDER_TAGIHAN = [
  ["{nama_pelanggan}", "Nama pelanggan"],
  ["{cabang}", "Nama cabang"],
  ["{daftar_tagihan}", "Daftar tagihan: nomor, tanggal, sisa (satu baris per tagihan)"],
  ["{jumlah_tagihan}", "Banyaknya tagihan dalam pesan"],
  ["{total_sisa}", "Total sisa semua tagihan, mis. Rp 150.000"],
  ["{bank}", "Nama bank rekening cabang"],
  ["{no_rekening}", "Nomor rekening cabang"],
  ["{atas_nama}", "Atas nama rekening cabang"],
  ["{catatan_rekening}", "Catatan rekening (boleh kosong)"],
] as const;

const HARI = ["", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];
export const NAMA_HARI = HARI;

export const rupiah = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const tanggalId = (iso: string | null) => iso
  ? new Date(`${iso}T00:00:00+07:00`).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" })
  : "tanpa tanggal";

/** Selisih hari kalender (YYYY-MM-DD). */
export function selisihHari(dari: string, sampai: string): number {
  return Math.round((Date.parse(`${sampai}T00:00:00Z`) - Date.parse(`${dari}T00:00:00Z`)) / 86_400_000);
}

/** Hari ISO (1 = Senin … 7 = Minggu) untuk tanggal YYYY-MM-DD. */
export function hariIso(tanggal: string): number {
  const d = new Date(`${tanggal}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Apa saja yang masih harus diisi sebelum blast boleh berjalan. Kosong = siap. */
export function kekuranganAturan(a: AturanBlast): string[] {
  const kurang: string[] = [];
  if (!a.template || a.template.trim().length < 10) kurang.push("Template pesan");
  if (a.template && !a.template.includes("{daftar_tagihan}") && !a.template.includes("{total_sisa}")) kurang.push("Template harus memuat {daftar_tagihan} atau {total_sisa}");
  if (a.min_days_overdue == null) kurang.push("Umur tagihan minimal (hari)");
  if (a.repeat_every_days == null) kurang.push("Ulangi pengingat tiap (hari)");
  if (a.max_reminders == null) kurang.push("Maksimal pengingat per tagihan");
  if (!a.send_weekdays?.length) kurang.push("Hari kirim");
  if (!a.include_clinic && !a.include_inpatient && !a.include_reseller) kurang.push("Minimal satu sumber tagihan");
  return kurang;
}

export function isiTemplate(template: string, nilai: Record<string, string>): string {
  return template.replace(/\{[a-z_]+\}/g, kunci => (kunci in nilai ? nilai[kunci] : kunci)).trim();
}

/**
 * Pilih tagihan yang diingatkan HARI INI dan susun pesannya. Tidak menyentuh database; `riwayat` = pengingat yang sudah tercatat.
 * Aturan per tagihan: sisa ≥ nominal minimal, umur ≥ minimal hari (tagihan tanpa tanggal dilewati), belum mencapai maksimal
 * pengingat, dan pengingat terakhir sudah ≥ "ulang tiap" hari yang lalu. Hari kirim yang tidak dipilih = tidak ada kiriman.
 */
export function susunBlastTagihan(input: {
  tagihan: Tagihan[]; aturan: AturanBlast; rekening: Rekening[]; riwayat: RiwayatTagihan[]; hariIni: string;
}): { kelompok: KelompokBlast[]; lewati: Lewati[]; bukanHariKirim: boolean; kurang: string[] } {
  const { aturan, hariIni } = input;
  const kurang = kekuranganAturan(aturan);
  if (kurang.length) return { kelompok: [], lewati: [], bukanHariKirim: false, kurang };
  if (!aturan.send_weekdays!.includes(hariIso(hariIni))) return { kelompok: [], lewati: [], bukanHariKirim: true, kurang };

  const jejak = new Map<string, { jumlah: number; terakhir: string }>();
  for (const r of input.riwayat) {
    const k = `${r.source}:${r.ref_id}`;
    const lama = jejak.get(k);
    jejak.set(k, { jumlah: (lama?.jumlah ?? 0) + 1, terakhir: !lama || r.reminded_on > lama.terakhir ? r.reminded_on : lama.terakhir });
  }
  const ikut = (t: Tagihan) => t.source === "klinik" ? aturan.include_clinic : t.source === "ranap" ? aturan.include_inpatient : aturan.include_reseller;
  const layak = input.tagihan.filter(t => {
    if (!ikut(t) || t.sisa <= 0 || t.sisa < (aturan.min_amount ?? 0) || !t.tanggal) return false;
    if (selisihHari(t.tanggal, hariIni) < aturan.min_days_overdue!) return false;
    const j = jejak.get(`${t.source}:${t.refId}`);
    if (j && (j.jumlah >= aturan.max_reminders! || selisihHari(j.terakhir, hariIni) < aturan.repeat_every_days!)) return false;
    return true;
  });

  const grup = new Map<string, Tagihan[]>();
  for (const t of layak) {
    const k = `${t.customerId}|${t.branchId ?? ""}`;
    grup.set(k, [...(grup.get(k) ?? []), t]);
  }
  const rekeningCabang = new Map(input.rekening.map(r => [r.branch_id, r]));
  const kelompok: KelompokBlast[] = [];
  const lewati: Lewati[] = [];
  for (const daftar of grup.values()) {
    const t0 = daftar[0];
    const dasar = { customerName: t0.customerName || "Pelanggan", branchName: t0.branchName ?? "Tanpa cabang", jumlahTagihan: daftar.length };
    const phone = nomorHp(t0.phone);
    if (!t0.branchId) { lewati.push({ ...dasar, alasan: "Tagihan tanpa cabang" }); continue; }
    if (!phone) { lewati.push({ ...dasar, alasan: "Nomor HP pelanggan kosong/tidak valid" }); continue; }
    const rek = rekeningCabang.get(t0.branchId);
    if (!rek) { lewati.push({ ...dasar, alasan: "Rekening cabang belum diisi" }); continue; }
    const urut = [...daftar].sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal)) || a.refNo.localeCompare(b.refNo));
    const totalSisa = urut.reduce((s, t) => s + t.sisa, 0);
    const message = isiTemplate(aturan.template!, {
      "{nama_pelanggan}": dasar.customerName, "{cabang}": dasar.branchName,
      "{daftar_tagihan}": urut.map(t => `- ${t.refNo} (${tanggalId(t.tanggal)}): sisa ${rupiah(t.sisa)}`).join("\n"),
      "{jumlah_tagihan}": String(urut.length), "{total_sisa}": rupiah(totalSisa),
      "{bank}": rek.bank, "{no_rekening}": rek.account_no, "{atas_nama}": rek.account_name, "{catatan_rekening}": rek.note ?? "",
    });
    kelompok.push({ customerId: t0.customerId, customerName: dasar.customerName, phone, branchId: t0.branchId, branchName: dasar.branchName, tagihan: urut, totalSisa, message });
  }
  kelompok.sort((a, b) => a.branchName.localeCompare(b.branchName) || a.customerName.localeCompare(b.customerName));
  return { kelompok, lewati, bukanHariKirim: false, kurang };
}

function nomorHp(phone: string | null): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "").replace(/^0/, "62");
  return /^628\d{7,12}$/.test(digits) ? digits : null;
}
