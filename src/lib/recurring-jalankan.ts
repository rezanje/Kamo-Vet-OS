// Daftar "Pilih transaksi berulang yang akan dijalankan".
// Hanya MEMBACA. Posting tetap lewat RPC per bulan yang mengunci jadwal dan menolak
// bulan ganda, sehingga daftar yang basi tidak bisa membuat jurnal dobel.
import { readCompleteList } from "./checked-list";
import { bulanSetelah, periodeTertinggal } from "./recurring";
import { recurringSourceDue, recurringSourceProgress, recurringSourceWindow } from "./recurring-source";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type ItemJalankan = {
  /** `${scheduleId}|${periode}` — nilai kotak centang. */
  key: string;
  scheduleId: string;
  nama: string;
  cabang: string;
  periode: string;
  tanggal: string;
  nilai: number | null;
  /** null = bisa dijalankan. */
  kendala: string | null;
};

type Jadwal = {
  id: string; nama: string; day_of_month: number; max_occurrences: number | null;
  last_posted: string | null; is_source_schedule: boolean;
  lines: { debit: number }[] | null; branches: { name: string } | null;
};
type Bukti = {
  id: string;
  source_snapshot: { lines?: { debit: number }[] } | null;
  config: { name: string; first_period: string; count: number } | null;
};

const MAKS_BULAN = 12;
const jumlahDebit = (lines: { debit: number }[] | null | undefined) =>
  Array.isArray(lines) ? lines.reduce((a, l) => a + (Number(l.debit) || 0), 0) : null;

/** Bulan yang sudah jatuh tempo, atau satu bulan berikutnya bila belum ada yang jatuh tempo. */
export function susunItem(
  jadwal: Jadwal, bukti: Bukti | undefined, sudahJalan: number | null, terkunciSampai: string | null, now: Date,
): ItemJalankan[] {
  let periodes: string[];
  let sisa = Infinity;
  let tinjau = false;
  let siap: string[];
  if (jadwal.is_source_schedule) {
    const config = bukti?.config;
    const progres = config ? recurringSourceProgress(config, jadwal.last_posted?.trim() || null) : null;
    // Tanpa bukti yang bisa dibaca akun ini, jadwal sumber tidak ditawarkan.
    if (!config || progres === null) return [];
    const halaman = Math.floor(progres / 24);
    periodes = [halaman, halaman + 1]
      .flatMap((p) => recurringSourceWindow(config, [], p)).map((p) => p.period)
      .slice(progres % 24).slice(0, MAKS_BULAN);
    siap = periodes.filter((p) => recurringSourceDue(p, jadwal.day_of_month, now));
  } else {
    if (jadwal.max_occurrences !== null) {
      if (sudahJalan === null) tinjau = true;
      else sisa = Math.max(0, jadwal.max_occurrences - sudahJalan);
    }
    siap = periodeTertinggal(jadwal.last_posted, now, jadwal.day_of_month);
    periodes = siap.length ? siap : [
      jadwal.last_posted ? bulanSetelah(jadwal.last_posted) : bulanBerikutJatuhTempo(now),
    ];
  }
  const dipakai = (siap.length ? siap : periodes.slice(0, 1)).slice(0, sisa);

  let tertahan = false;
  return dipakai.map((periode) => {
    const tanggal = `${periode}-${String(jadwal.day_of_month).padStart(2, "0")}`;
    let kendala: string | null = null;
    if (!siap.length) kendala = "Belum tanggalnya";
    else if (tinjau) kendala = "Riwayat perlu ditinjau";
    else if (terkunciSampai && tanggal <= terkunciSampai) { kendala = "Periode dikunci"; tertahan = true; }
    else if (tertahan) kendala = "Menunggu bulan sebelumnya";
    return {
      key: `${jadwal.id}|${periode}`, scheduleId: jadwal.id, periode, tanggal, kendala,
      nama: jadwal.is_source_schedule ? bukti!.config!.name : jadwal.nama,
      cabang: jadwal.branches?.name ?? "Pusat",
      nilai: jumlahDebit(jadwal.is_source_schedule ? bukti!.source_snapshot?.lines : jadwal.lines),
    };
  });
}

// Jadwal yang belum pernah jalan dan belum jatuh tempo pasti jatuh di bulan berjalan (WIB).
function bulanBerikutJatuhTempo(now: Date): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 7);
}

export async function daftarSiapDijalankan(supabase: AnyClient, now = new Date()): Promise<ItemJalankan[]> {
  const [jadwal, bukti, { data: kunci, error: kunciError }] = await Promise.all([
    readCompleteList<Jadwal>((from, to) => supabase.from("recurring_journals")
      .select("id, nama, day_of_month, max_occurrences, last_posted, is_source_schedule, lines, branches(name)", { count: "exact" })
      .eq("is_active", true).order("nama").order("id").range(from, to), "Jadwal transaksi berulang"),
    readCompleteList<Bukti>((from, to) => supabase.from("recurring_journal_sources")
      .select("id:schedule_id, source_snapshot, config", { count: "exact" })
      .order("schedule_id").range(from, to), "Rincian jadwal jurnal sumber"),
    supabase.from("accounting_locks").select("closed_until").eq("id", true).maybeSingle(),
  ]);
  if (kunciError) throw new Error("Status kunci periode belum dapat dibaca.");
  const terkunciSampai = (kunci?.closed_until as string | null | undefined) ?? null;
  const buktiById = new Map(bukti.map((b) => [b.id, b]));
  const hasil = await Promise.all(jadwal.map(async (j) => {
    let sudahJalan: number | null = 0;
    if (!j.is_source_schedule && j.max_occurrences !== null) {
      const { data, error } = await supabase.rpc("recurring_completed_occurrences", { p_recurring_id: j.id });
      sudahJalan = error || typeof data !== "number" ? null : data;
    }
    return susunItem(j, buktiById.get(j.id), sudahJalan, terkunciSampai, now);
  }));
  return hasil.flat();
}

/** Centang bulan X = semua bulan sebelumnya di jadwal itu ikut; lepas X = bulan setelahnya ikut lepas. */
export function ubahPilihan(items: ItemJalankan[], dipilih: ReadonlySet<string>, key: string): Set<string> {
  const hasil = new Set(dipilih);
  const item = items.find((i) => i.key === key);
  if (!item || item.kendala) return hasil;
  const lepas = hasil.has(key);
  for (const lain of items) {
    if (lain.scheduleId !== item.scheduleId || lain.kendala) continue;
    if (lepas && lain.periode >= item.periode) hasil.delete(lain.key);
    if (!lepas && lain.periode <= item.periode) hasil.add(lain.key);
  }
  return hasil;
}

export type HasilJalankan = {
  scheduleId: string; nama: string; periode: string;
  status: "baru" | "sudah" | "gagal";
  entryId?: string; pesan?: string;
};

const KUNCI = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\|(\d{4}-(?:0[1-9]|1[0-2]))$/i;
const MAKS_ITEM = 200;

export async function jalankanTerpilih(supabase: AnyClient, keys: string[]): Promise<HasilJalankan[]> {
  const unik = [...new Set(keys)];
  if (unik.length === 0) throw new Error("Pilih minimal satu transaksi.");
  if (unik.length > MAKS_ITEM) throw new Error(`Maksimal ${MAKS_ITEM} transaksi sekali jalan.`);
  const perJadwal = new Map<string, string[]>();
  for (const key of unik) {
    const cocok = KUNCI.exec(key);
    if (!cocok) throw new Error("Pilihan tidak valid. Muat ulang halaman.");
    perJadwal.set(cocok[1], [...(perJadwal.get(cocok[1]) ?? []), cocok[2]]);
  }
  const { data, error } = await supabase.from("recurring_journals")
    .select("id, nama, is_source_schedule").in("id", [...perJadwal.keys()]);
  if (error) throw new Error("Jadwal belum dapat dibaca. Coba lagi.");
  const jadwalById = new Map(((data ?? []) as Jadwal[]).map((j) => [j.id, j]));
  const { data: bukti } = await supabase.from("recurring_journal_sources")
    .select("schedule_id, config").in("schedule_id", [...perJadwal.keys()]);
  const namaSumber = new Map(((bukti ?? []) as { schedule_id: string; config: { name?: string } | null }[])
    .map((b) => [b.schedule_id, b.config?.name]));

  const hasil: HasilJalankan[] = [];
  for (const [scheduleId, daftar] of perJadwal) {
    const jadwal = jadwalById.get(scheduleId);
    const nama = (jadwal?.is_source_schedule ? namaSumber.get(scheduleId) : jadwal?.nama) ?? "Transaksi berulang";
    let berhenti = !jadwal;
    for (const periode of daftar.sort()) {
      if (berhenti) {
        hasil.push({ scheduleId, nama, periode, status: "gagal",
          pesan: jadwal ? "Belum dijalankan karena bulan sebelumnya gagal." : "Jadwal tidak ditemukan." });
        continue;
      }
      const satu = await postingSatu(supabase, scheduleId, periode, jadwal!.is_source_schedule);
      hasil.push({ scheduleId, nama, periode, ...satu });
      if (satu.status === "gagal") berhenti = true;
    }
  }
  return hasil;
}

async function postingSatu(
  supabase: AnyClient, scheduleId: string, periode: string, sumber: boolean,
): Promise<Pick<HasilJalankan, "status" | "entryId" | "pesan">> {
  const panggil = async () => {
    try {
      return sumber
        ? await supabase.rpc("post_recurring_journal_source_period", { p_schedule_id: scheduleId, p_period: periode })
        : await supabase.rpc("post_recurring_journal_period", { p_recurring_id: scheduleId, p_periode: periode });
    } catch { return { data: null, error: { message: "" } }; }
  };
  let { data, error } = await panggil();
  // Koneksi putus: jurnal mungkin sudah masuk. RPC idempoten, jadi tanya sekali lagi.
  if (error && !/^[0-9A-Z]{5}$/.test(String(error.code ?? ""))) ({ data, error } = await panggil());
  const baris = (Array.isArray(data) ? data[0] : data) as { entry_id?: string; posted?: boolean } | null;
  if (error || !baris?.entry_id) {
    const pesan = String(error?.message ?? "").replace(/^[A-Z_]+:\s*/, "");
    return { status: "gagal", pesan: pesan || "Hasilnya belum pasti. Muat ulang halaman untuk memeriksa." };
  }
  return { status: baris.posted ? "baru" : "sudah", entryId: baris.entry_id };
}
