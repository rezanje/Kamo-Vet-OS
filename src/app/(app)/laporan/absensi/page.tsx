import { completeReportQuery } from "@/lib/report-query";
import { createClient } from "@/lib/supabase/server";
import { LaporanPage, KartuAngka, TabelKosong } from "@/components/LaporanPage";
import { geserHari, hariIniWIB } from "@/lib/tanggal";
import {
  rekapAbsensiJadwal, rekapKosongJadwal, jamMenit, JAM_KERJA_DEFAULT,
  type AbsenLaporan, type CutiLaporan, type JadwalLaporan, type LemburLaporan,
} from "@/lib/laporan-hris";
import { laporanDiminta } from "@/lib/report-gate";
import { menitSekarangWIB } from "@/lib/absensi-shift";

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

export default async function LaporanAbsensiPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string; cabang?: string; tampil?: string }>;
}) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const periode = sp.periode || hariIniWIB().slice(0, 7);   // YYYY-MM
  const cabang = sp.cabang || "";

  const supabase = await createClient();

  // Rentang satu bulan penuh (tanggal terakhir inklusif; new Date(th, bl, 0) = hari terakhir bulan itu,
  // termasuk Desember → tidak ada "bulan 13").
  const [th, bl] = periode.split("-").map(Number);
  const awal = `${periode}-01`;
  const akhirInklusif = `${periode}-${String(new Date(th, bl, 0).getDate()).padStart(2, "0")}`;

  // A1 (meeting 12 Nov 2026): absensi & karyawan baru dibaca setelah Tampilkan
  // ditekan. Jam kerja standar dan daftar cabang tetap dibaca (ringan, untuk filter).
  // Bila cabang dipilih, saring langsung di query; saringan di memori tetap jadi pengaman.
  const kosong = Promise.resolve({ data: [] as unknown[] });
  const bacaAbsen = () => {
    const query = supabase.from("attendance")
      .select(`id, employee_id, tanggal, status, jam_masuk, jam_pulang${cabang ? ", employees!inner(branches!employees_branch_id_fkey!inner(name))" : ""}`, { count: "exact" })
      .gte("tanggal", awal).lte("tanggal", akhirInklusif);
    return completeReportQuery(cabang ? query.eq("employees.branches.name", cabang) : query);
  };
  const bacaKaryawan = () => {
    const query = supabase.from("employees")
      .select(`id, nama, jabatan, status, branches!employees_branch_id_fkey${cabang ? "!inner" : ""}(name)`, { count: "exact" });
    return completeReportQuery((cabang ? query.eq("branches.name", cabang) : query).order("nama"));
  };
  // C1: telat/pulang cepat dihitung dari JADWAL SHIFT masing-masing (sama dengan penggajian),
  // bukan jam kerja standar perusahaan. Hari terjadwal tanpa absen & tanpa cuti disetujui = Alpha.
  const bacaJadwal = () => completeReportQuery(supabase.from("employee_schedules")
    .select("id, employee_id, tanggal, work_shifts(is_libur, jam_masuk, jam_pulang)", { count: "exact" })
    .gte("tanggal", awal).lte("tanggal", akhirInklusif));
  const bacaCuti = () => completeReportQuery(supabase.from("leave_requests")
    .select("id, employee_id, jenis, tanggal_mulai, tanggal_selesai, tanggal_alfa", { count: "exact" })
    // Cuti yang mulai ≤ 6 bulan sebelum periode; yang sudah selesai sebelum periode diabaikan di rekap.
    .eq("status", "Disetujui").gte("tanggal_mulai", geserHari(awal, -186)).lte("tanggal_mulai", akhirInklusif));
  // Lembur = absen lembur (sejak 28 Des 2026), sumber yang sama dengan penggajian. Yang ditolak tidak dibaca.
  const bacaLembur = () => completeReportQuery(supabase.from("overtime_requests")
    .select("id, employee_id, tanggal, jam, status", { count: "exact" })
    .in("status", ["Disetujui", "Menunggu", "Berjalan"]).gte("tanggal", awal).lte("tanggal", akhirInklusif));
  const [{ data: absen }, { data: karyawan }, { data: jadwalRaw }, { data: cutiRaw }, { data: lemburRaw }, { data: setting }, { data: cabangList }] = await Promise.all([
    siap ? bacaAbsen() : kosong,
    siap ? bacaKaryawan() : kosong,
    siap ? bacaJadwal() : kosong,
    siap ? bacaCuti() : kosong,
    siap ? bacaLembur() : kosong,
    supabase.from("company_settings")
      .select("toleransi_telat_menit").maybeSingle(),
    completeReportQuery(supabase.from("branches").select("id, name", { count: "exact" }).eq("is_active", true).order("name")),
  ]);

  const toleransiMenit = setting ? Number(setting.toleransi_telat_menit) || 0 : JAM_KERJA_DEFAULT.toleransiMenit;
  type ShiftRel = { is_libur: boolean; jam_masuk: string | null; jam_pulang: string | null };
  const jadwal: JadwalLaporan[] = ((jadwalRaw ?? []) as unknown as { employee_id: string; tanggal: string; work_shifts: Rel<ShiftRel> }[])
    .flatMap((j) => {
      const sh = one(j.work_shifts);
      return sh ? [{ employee_id: j.employee_id, tanggal: j.tanggal, is_libur: sh.is_libur, jam_masuk: sh.jam_masuk, jam_pulang: sh.jam_pulang }] : [];
    });
  const rekap = rekapAbsensiJadwal({
    jadwal,
    absen: (absen ?? []) as unknown as AbsenLaporan[],
    cuti: (cutiRaw ?? []) as unknown as CutiLaporan[],
    lembur: (lemburRaw ?? []) as unknown as LemburLaporan[],
    awal, akhir: akhirInklusif,
    hariIni: hariIniWIB(),
    menitSekarang: menitSekarangWIB(),
    toleransiMenit,
  });

  type Emp = { id: string; nama: string; jabatan: string | null; status: string; branches: Rel<{ name: string }> };
  const rows = ((karyawan ?? []) as unknown as Emp[])
    .filter((e) => !cabang || one(e.branches)?.name === cabang)
    .map((e) => ({
      ...e,
      cabangNama: one(e.branches)?.name ?? "—",
      r: rekap.get(e.id) ?? rekapKosongJadwal(e.id),
    }));

  const totalTelat = rows.reduce((a, r) => a + r.r.telat, 0);
  const totalAlpha = rows.reduce((a, r) => a + r.r.alpha, 0);
  const totalLembur = rows.reduce((a, r) => a + r.r.menitLembur, 0);
  const totalLemburMenunggu = rows.reduce((a, r) => a + r.r.lemburMenunggu, 0);
  const totalPulangCepat = rows.reduce((a, r) => a + r.r.pulangCepat, 0);

  return (
    <LaporanPage
      siap={siap}
      icon="ti-clock-check" title="REKAP ABSENSI"
      desc={`Telat, pulang cepat, dan bolos per karyawan dihitung dari jadwal shift masing-masing (toleransi telat ${toleransiMenit} menit). Lembur dihitung dari absen lembur yang sudah disetujui. Keduanya sama dengan penggajian.`}
      filter={
        <>
          <div>
            <label className="flab">Periode</label>
            <input className="fi" type="month" name="periode" defaultValue={periode} />
          </div>
          <div style={{ minWidth: 200 }}>
            <label className="flab">Cabang</label>
            <select className="fi" name="cabang" defaultValue={cabang}>
              <option value="">Semua cabang</option>
              {(cabangList ?? []).map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
          </div>
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={
        <KartuAngka items={[
          { label: "Karyawan", nilai: `${rows.length} orang` },
          { label: "Total hari telat", nilai: `${totalTelat} hari`, warna: totalTelat ? "#b45309" : undefined },
          { label: "Total pulang cepat", nilai: `${totalPulangCepat} hari`, warna: totalPulangCepat ? "#b45309" : undefined },
          { label: "Total bolos (alpha)", nilai: `${totalAlpha} hari`, warna: totalAlpha ? "#b91c1c" : undefined },
          { label: "Total lembur", nilai: jamMenit(totalLembur), warna: "#15803d" },
          ...(totalLemburMenunggu ? [{ label: "Lembur belum disetujui", nilai: `${totalLemburMenunggu}x`, warna: "#b45309" }] : []),
        ]} />
      }
    >
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1080 }}>
            <thead>
              <tr>
                <th style={{ width: 30 }}>No.</th><th>Karyawan</th><th style={{ width: 150 }}>Cabang</th>
                <th style={{ width: 60, textAlign: "center" }}>Hadir</th>
                <th style={{ width: 60, textAlign: "center" }}>Terjadwal</th>
                <th style={{ width: 90, textAlign: "center" }}>Telat</th>
                <th style={{ width: 90, textAlign: "center" }}>Pulang cepat</th>
                <th style={{ width: 60, textAlign: "center" }}>Izin</th>
                <th style={{ width: 60, textAlign: "center" }}>Sakit</th>
                <th style={{ width: 60, textAlign: "center" }}>Cuti</th>
                <th style={{ width: 60, textAlign: "center" }}>Alpha</th>
                <th style={{ width: 110, textAlign: "right" }}>Lembur</th>
                <th style={{ width: 70, textAlign: "center" }}>Tanpa jadwal</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e, i) => (
                <tr key={e.id} style={{ opacity: e.status === "Aktif" ? 1 : 0.55 }}>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{i + 1}</td>
                  <td style={{ fontSize: 11.5, fontWeight: 600 }}>
                    {e.nama}
                    <div style={{ fontSize: 9.5, color: "var(--td)" }}>{e.jabatan ?? "—"}</div>
                  </td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{e.cabangNama}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{e.r.hadir}</td>
                  <td style={{ textAlign: "center", fontSize: 11, color: "var(--tm)" }}>{e.r.hariTerjadwal || "—"}</td>
                  <td style={{ textAlign: "center", fontSize: 11, color: e.r.telat ? "#b45309" : "var(--td)" }}>
                    {e.r.telat ? `${e.r.telat}x · ${jamMenit(e.r.menitTelat)}` : "—"}
                  </td>
                  <td style={{ textAlign: "center", fontSize: 11, color: e.r.pulangCepat ? "#b45309" : "var(--td)" }}>
                    {e.r.pulangCepat ? `${e.r.pulangCepat}x · ${jamMenit(e.r.menitPulangCepat)}` : "—"}
                  </td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{e.r.izin || "—"}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{e.r.sakit || "—"}</td>
                  <td style={{ textAlign: "center", fontSize: 11 }}>{e.r.cuti || "—"}</td>
                  <td style={{ textAlign: "center", fontSize: 11, color: e.r.alpha ? "#b91c1c" : "var(--td)", fontWeight: e.r.alpha ? 700 : 400 }}>
                    {e.r.alpha || "—"}
                  </td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>
                    {jamMenit(e.r.menitLembur)}
                    {e.r.lemburMenunggu > 0 && (
                      <div style={{ fontSize: 9.5, color: "#b45309" }}>
                        {e.r.lemburMenunggu}x menunggu{e.r.menitLemburMenunggu > 0 ? ` · ${jamMenit(e.r.menitLemburMenunggu)}` : ""}
                      </div>
                    )}
                  </td>
                  <td style={{ textAlign: "center", fontSize: 11, color: e.r.tanpaJadwal ? "#92400e" : "var(--td)" }}>{e.r.tanpaJadwal || "—"}</td>
                </tr>
              ))}
              {rows.length === 0 && <TabelKosong kolom={13} pesan="Belum ada karyawan di cabang ini." />}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8 }}>
          Jadwal diisi di HRIS → Jadwal Shift. Hari terjadwal tanpa absen dan tanpa cuti/izin/sakit yang disetujui dihitung Alpha
          (hari ini baru dihitung setelah jam shift selesai). &quot;Tanpa jadwal&quot; = hadir di hari yang tidak dijadwalkan masuk — telatnya tidak dihitung.
          Toleransi telat diatur di Pengaturan perusahaan.
          Lembur hanya dari absen masuk &amp; pulang lembur yang disetujui di HRIS → Pengajuan; pulang lewat jam shift tanpa absen lembur tidak dihitung.
          &quot;Menunggu&quot; = belum disetujui atau belum absen pulang lembur, jadi belum masuk gaji. Absen lembur baru ada sejak 28 Desember 2026, sebelum itu kolomnya kosong.
          Batas minimal durasi di pengaturan lembur baru dipotong di slip gaji.
        </div>
      </div>
    </LaporanPage>
  );
}
