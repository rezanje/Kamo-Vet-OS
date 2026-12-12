import Link from "next/link";
import { NumberInput } from "@/components/NumberInput";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { CutiForm } from "@/components/cuti/CutiForm";
import {
  BUCKET_LAMPIRAN_CUTI, LABEL_FOTO_CUTI, LABEL_JENIS_CUTI, jenisFotoDariPath, tanggalIndo, type SaldoCuti,
} from "@/lib/cuti";
import { hariIniWIB } from "@/lib/tanggal";
import { ajukanCuti, aturJatahCuti, setujuiCuti, tolakCuti } from "./actions";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

type LeaveRow = {
  id: string;
  jenis: string;
  kategori?: string | null;
  tanggal_mulai: string;
  tanggal_selesai: string | null;
  durasi: number | null;
  hari_kerja?: number | null;
  hari_jatah?: number | null;
  tanggal_alfa?: string[] | null;
  lampiran?: string[] | null;
  alasan: string | null;
  status: string;
  catatan_penyetuju?: string | null;
  created_at: string;
  employees: Rel<{ nama: string }>;
};

type EmployeeRow = { id: string; nama: string; jabatan: string | null; status: string };

const STATUS_BADGE: Record<string, string> = { Menunggu: "o", Disetujui: "g", Ditolak: "r" };
const BATAS_DAFTAR = 300;

const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

const PESAN_SUKSES: Record<string, string> = {
  "1": "Pengajuan berhasil disimpan, menunggu persetujuan.",
  setuju: "Pengajuan disetujui.",
  tolak: "Pengajuan ditolak.",
  jatah: "Jatah cuti tahunan tersimpan.",
};

export default async function CutiPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; success?: string; n?: string }>;
}) {
  const { error, success, n } = await searchParams;
  const supabase = await createClient();
  const tahun = Number(hariIniWIB().slice(0, 4));

  const { data: empRaw } = await supabase
    .from("employees")
    .select("id, nama, jabatan, status")
    .eq("status", "Aktif")
    .order("nama");
  const employees = (empRaw ?? []) as unknown as EmployeeRow[];

  // Kolom paket cuti baru ada setelah migrasi 20261226100000 — sebelum itu dibaca tanpa kolom tersebut.
  const pilihBaru = "id, jenis, kategori, tanggal_mulai, tanggal_selesai, durasi, hari_kerja, hari_jatah, tanggal_alfa, lampiran, alasan, status, catatan_penyetuju, created_at, employees(nama)";
  const pilihLama = "id, jenis, tanggal_mulai, tanggal_selesai, durasi, alasan, status, created_at, employees(nama)";
  const baru = await supabase.from("leave_requests").select(pilihBaru).order("created_at", { ascending: false }).limit(BATAS_DAFTAR);
  const leavesResult = baru.error
    ? await supabase.from("leave_requests").select(pilihLama).order("created_at", { ascending: false }).limit(BATAS_DAFTAR)
    : baru;
  const leaves = (leavesResult.data ?? []) as unknown as LeaveRow[];

  const paths = leaves.flatMap((l) => l.lampiran ?? []);
  const urlFoto = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await supabase.storage.from(BUCKET_LAMPIRAN_CUTI).createSignedUrls(paths, 3600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) urlFoto.set(s.path, s.signedUrl);
  }

  const { data: saldoRaw, error: saldoError } = await supabase.rpc("saldo_cuti", { p_tahun: tahun });
  const saldoPer = new Map(((saldoRaw ?? []) as SaldoCuti[]).map((s) => [s.employee_id, s]));
  const saldoBaris = employees.filter((e) => saldoPer.has(e.id));

  const counts = { Menunggu: 0, Disetujui: 0, Ditolak: 0 };
  for (const l of leaves) {
    if (l.status in counts) counts[l.status as keyof typeof counts]++;
  }
  const pesanSukses = success === "alfa"
    ? `Pengajuan disetujui. ${n ?? "Sebagian"} hari tidak tertutup jatah cuti, dihitung Alfa (potong gaji).`
    : success ? PESAN_SUKSES[success] : null;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/hris" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Cuti / Izin / Sakit</span>
      </div>

      {error && (
        <div role="alert" className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}
      {pesanSukses && (
        <div role="status" className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {pesanSukses}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 10, marginBottom: 14 }}>
        {([
          { label: "Menunggu", val: counts.Menunggu, color: "#b55a35", bg: "#fdf0ea", icon: "ti-clock" },
          { label: "Disetujui", val: counts.Disetujui, color: "#15803d", bg: "#e8f5ee", icon: "ti-circle-check" },
          { label: "Ditolak", val: counts.Ditolak, color: "#b91c1c", bg: "#fef2f2", icon: "ti-x" },
        ] as const).map((c) => (
          <div key={c.label} className="card" style={{ padding: "11px 13px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
              <div style={{ width: 30, height: 30, borderRadius: 8, background: c.bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                <i className={`ti ${c.icon}`} style={{ color: c.color, fontSize: 15 }} />
              </div>
              <div>
                <div style={{ fontSize: 20, fontWeight: 700, color: "#141413", lineHeight: 1 }}>{c.val}</div>
                <div style={{ fontSize: 9.5, color: "var(--tm)", marginTop: 2 }}>{c.label}</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* 01 DAFTAR PENGAJUAN */}
      <div className="crm-sec">
        <SecHeader
          num="01"
          title="DAFTAR PENGAJUAN"
          desc="Cuti tahunan memotong jatah. Izin memakai sisa jatah; hari yang tidak tertutup jatah dihitung Alfa (potong gaji). Sakit & cuti khusus tidak memotong jatah."
        />
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 980 }}>
            <thead>
              <tr>
                <th>Karyawan</th>
                <th>Jenis</th>
                <th>Tanggal</th>
                <th style={{ textAlign: "right" }}>Hari</th>
                <th>Alasan</th>
                <th>Foto</th>
                <th>Status</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {leaves.map((l) => {
                const emp = one(l.employees);
                const alfa = l.tanggal_alfa?.length ?? 0;
                return (
                  <tr key={l.id}>
                    <td style={{ fontWeight: 500, fontSize: 12 }}>{emp?.nama ?? "—"}</td>
                    <td style={{ fontSize: 11 }}>
                      {LABEL_JENIS_CUTI[l.jenis] ?? l.jenis}
                      {l.kategori && <div style={{ fontSize: 10, color: "var(--tm)" }}>{l.kategori}</div>}
                    </td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>
                      {fmtDate(l.tanggal_mulai)}
                      {l.tanggal_selesai && l.tanggal_selesai !== l.tanggal_mulai && <> – {fmtDate(l.tanggal_selesai)}</>}
                    </td>
                    <td style={{ fontSize: 11, color: "var(--tm)", textAlign: "right" }}>{l.hari_kerja ?? l.durasi ?? "—"}</td>
                    <td style={{ fontSize: 11, color: "var(--tm)", maxWidth: 180 }}>{l.alasan ?? "—"}</td>
                    <td style={{ fontSize: 10.5 }}>
                      {(l.lampiran ?? []).length === 0 ? <span style={{ color: "var(--td)" }}>—</span> : (
                        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                          {(l.lampiran ?? []).map((p, i) => urlFoto.get(p)
                            ? <a key={p} href={urlFoto.get(p)} target="_blank" rel="noreferrer"><i className="ti ti-photo" /> {LABEL_FOTO_CUTI[jenisFotoDariPath(p)]} {i + 1}</a>
                            : <span key={p} style={{ color: "var(--td)" }}>{LABEL_FOTO_CUTI[jenisFotoDariPath(p)]} {i + 1}</span>)}
                        </div>
                      )}
                    </td>
                    <td>
                      <span className={`bge ${STATUS_BADGE[l.status] ?? "x"}`}>{l.status}</span>
                      {l.status === "Disetujui" && (l.hari_jatah ?? 0) > 0 && <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>potong jatah {l.hari_jatah} hari</div>}
                      {l.status === "Disetujui" && alfa > 0 && <div style={{ fontSize: 10, color: "#b91c1c", marginTop: 2 }}>{alfa} hari Alfa (potong gaji)</div>}
                      {l.catatan_penyetuju && <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>{l.catatan_penyetuju}</div>}
                    </td>
                    <td>
                      {l.status === "Menunggu" ? (
                        <form action={setujuiCuti} style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 150 }}>
                          <input type="hidden" name="id" value={l.id} />
                          <input className="fi" name="catatan" maxLength={300} placeholder="Catatan (opsional)" style={{ fontSize: 10.5, padding: "4px 6px" }} />
                          <div style={{ display: "flex", gap: 5 }}>
                            <button type="submit" className="btn-acc" style={{ padding: "4px 10px", fontSize: 10.5 }}>
                              Setujui
                            </button>
                            <button type="submit" formAction={tolakCuti} className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5, color: "#b91c1c" }}>
                              Tolak
                            </button>
                          </div>
                        </form>
                      ) : (
                        <span style={{ fontSize: 10, color: "var(--td)" }}>—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {leaves.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                    Belum ada pengajuan cuti / izin / sakit.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {leaves.length === BATAS_DAFTAR && (
          <p style={{ fontSize: 10.5, color: "var(--tm)" }}>Menampilkan {BATAS_DAFTAR} pengajuan terbaru.</p>
        )}
      </div>

      {/* 02 AJUKAN ATAS NAMA KARYAWAN */}
      <div className="crm-sec">
        <SecHeader
          num="02"
          title="AJUKAN ATAS NAMA KARYAWAN"
          desc="Untuk karyawan yang tidak bisa mengajukan sendiri. Aturannya sama: sakit wajib foto surat & obat. Lembur lewat menu Pengajuan."
        />
        <CutiForm aksi={ajukanCuti} karyawan={employees} />
      </div>

      {/* 03 SALDO CUTI */}
      <div className="crm-sec" id="saldo">
        <SecHeader
          num="03"
          title={`SALDO CUTI TAHUNAN ${tahun}`}
          desc="Isi jatah setahun penuh per karyawan (dokter 15, office 12, lainnya 0). Baru berhak setelah genap 1 tahun kerja; tahun pertama dihitung proporsional."
        />
        {saldoError ? (
          <p role="alert" style={{ fontSize: 11 }}>Saldo cuti belum dapat dimuat. Muat ulang halaman.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 880 }}>
              <thead>
                <tr>
                  <th>Karyawan</th>
                  <th>Tgl masuk</th>
                  <th>Jatah setahun</th>
                  <th>Berhak mulai</th>
                  <th style={{ textAlign: "right" }}>Hak {tahun}</th>
                  <th style={{ textAlign: "right" }}>Terpakai</th>
                  <th style={{ textAlign: "right" }}>Menunggu</th>
                  <th style={{ textAlign: "right" }}>Sisa</th>
                </tr>
              </thead>
              <tbody>
                {saldoBaris.map((e) => {
                  const s = saldoPer.get(e.id)!;
                  return (
                    <tr key={e.id}>
                      <td style={{ fontSize: 12, fontWeight: 500 }}>
                        <Link href={`/hris/karyawan/${e.id}`}>{e.nama}</Link>
                        {e.jabatan && <div style={{ fontSize: 10, color: "var(--tm)", fontWeight: 400 }}>{e.jabatan}</div>}
                      </td>
                      <td style={{ fontSize: 11 }}>
                        {s.tgl_masuk ? tanggalIndo(s.tgl_masuk) : (
                          <Link href={`/hris/karyawan/${e.id}?edit=1`} style={{ color: s.jatah_tahunan > 0 ? "#b91c1c" : "var(--tm)" }}>Belum diisi</Link>
                        )}
                      </td>
                      <td>
                        <form action={aturJatahCuti} style={{ display: "flex", gap: 4, alignItems: "center" }}>
                          <input type="hidden" name="employee_id" value={e.id} />
                          <NumberInput className="fi" name="jatah" type="number" min={0} max={30} step={1} defaultValue={s.jatah_tahunan}
                            aria-label={`Jatah cuti setahun ${e.nama}`} style={{ width: 64, padding: "3px 6px", fontSize: 11 }} />
                          <button type="submit" className="btn-def" style={{ padding: "3px 8px", fontSize: 10.5 }}>Simpan</button>
                        </form>
                      </td>
                      <td style={{ fontSize: 11, color: "var(--tm)" }}>{s.jatah_tahunan > 0 && s.berlaku_mulai ? tanggalIndo(s.berlaku_mulai) : "—"}</td>
                      <td style={{ fontSize: 11, textAlign: "right" }}>{s.hak}</td>
                      <td style={{ fontSize: 11, textAlign: "right" }}>{s.terpakai}</td>
                      <td style={{ fontSize: 11, textAlign: "right" }}>{s.menunggu || "—"}</td>
                      <td style={{ fontSize: 12, textAlign: "right", fontWeight: 700 }}>{s.jatah_tahunan > 0 ? s.sisa : "—"}</td>
                    </tr>
                  );
                })}
                {saldoBaris.length === 0 && (
                  <tr>
                    <td colSpan={8} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>Belum ada karyawan aktif.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
