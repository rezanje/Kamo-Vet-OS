import { NumberInput } from "@/components/NumberInput";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { asalKasbon, STATUS_KASBON_DICATAT } from "@/lib/beban-selisih-karyawan";
import { SubmitButton } from "@/components/SubmitButton";
import { PilihRekening, loadRekeningAktif } from "@/components/PilihRekening";
import { bolehKelolaMaster, bolehLihatGaji } from "@/lib/master-guard";
import { jadwalCicilan } from "@/lib/kasbon";
import { bacaAturanGaji } from "@/lib/payroll-aturan";
import { BUCKET_FOTO_ABSEN, KATEGORI_KOREKSI, linkGoogleMaps, teksJarak } from "@/lib/absensi-mandiri";
import { durasiLembur, jamWib, lemburLupaPulang } from "@/lib/absen-lembur";
import { bacaPayrollConfig } from "@/lib/penggajian/config";
import {
  setujuiKasbon, setujuiKoreksiAbsen, setujuiLembur, setujuiReimburse,
  tolakKasbon, tolakKoreksiAbsen, tolakLembur, tolakReimburse,
} from "./actions";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const tgl = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);
type Emp = { nama: string; jabatan: string | null };
type LemburMasuk = {
  id: string; tanggal: string; jam: number | null; alasan: string | null; status: string; employees: Rel<Emp>;
  waktu_mulai: string | null; waktu_selesai: string | null; foto_mulai: string | null; foto_selesai: string | null;
  lat_mulai: number | null; lng_mulai: number | null; jarak_mulai_m: number | null;
  lat_selesai: number | null; lng_selesai: number | null; jarak_selesai_m: number | null;
};

export default async function PengajuanPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; success?: string }>;
}) {
  const { error, success } = await searchParams;
  const supabase = await createClient();
  const [bolehKelola, lihatGaji] = await Promise.all([bolehKelolaMaster(), bolehLihatGaji()]);

  const [{ data: lemburData }, { data: kasbonData }, { data: reimData }, rekening, { aturan }, koreksiRes, config] = await Promise.all([
    supabase.from("overtime_requests")
      .select("id, tanggal, jam, alasan, status, waktu_mulai, waktu_selesai, foto_mulai, foto_selesai, lat_mulai, lng_mulai, jarak_mulai_m, lat_selesai, lng_selesai, jarak_selesai_m, employees(nama, jabatan)")
      .in("status", ["Menunggu", "Berjalan"]).order("tanggal"),
    supabase.from("cash_advances")
      .select("id, tanggal, jumlah, tenor_bulan, alasan, status, employees(nama, jabatan)")
      .eq("status", "Menunggu").order("tanggal"),
    supabase.from("reimbursements")
      .select("id, tanggal, kategori, jumlah, keterangan, status, employees(nama, jabatan)")
      .eq("status", "Menunggu").order("tanggal"),
    loadRekeningAktif(supabase),
    bacaAturanGaji(supabase),
    // C1: koreksi absen. Tabel belum ada (aplikasi rilis sebelum migrasi) = bagian ini disembunyikan.
    supabase.from("attendance_corrections")
      .select("id, tanggal, jam_masuk, jam_pulang, kategori, alasan, employees(nama, jabatan)")
      .eq("status", "Menunggu").order("tanggal"),
    bacaPayrollConfig(supabase),
  ]);
  const koreksi = (koreksiRes.error ? [] : koreksiRes.data ?? []) as unknown as {
    id: string; tanggal: string; jam_masuk: string | null; jam_pulang: string | null; kategori: string; alasan: string; employees: Rel<Emp>;
  }[];

  // Utang berjalan yang SUDAH disetujui — termasuk utang selisih kas yang lahir
  // otomatis saat tutup shift. Tanpa daftar ini, utang itu tidak terlihat oleh HR
  // maupun keuangan sama sekali: satu-satunya yang bisa melihatnya adalah
  // karyawannya sendiri di layar /me.
  // F2 (meeting 12 Nov 2026): utang beban selisih stok opname (status "Dicatat") ikut tampil, tapi TIDAK dipotong gaji
  // otomatis — penggajian hanya membaca status "Disetujui".
  const { data: berjalanData } = await supabase
    .from("cash_advances")
    .select("id, tanggal, jumlah, tenor_bulan, alasan, status, employees(nama, jabatan), cash_advance_installments(jumlah)")
    .in("status", ["Disetujui", STATUS_KASBON_DICATAT]).order("tanggal", { ascending: false });

  const lembur = (lemburData ?? []) as unknown as LemburMasuk[];
  const kasbon = (kasbonData ?? []) as unknown as { id: string; tanggal: string; jumlah: number; tenor_bulan: number; alasan: string | null; employees: Rel<Emp> }[];
  const reimburse = (reimData ?? []) as unknown as { id: string; tanggal: string; kategori: string; jumlah: number; keterangan: string | null; employees: Rel<Emp> }[];
  const sekarangMs = new Date().getTime();
  // Selfie lembur (bucket privat): tautan sementara 1 jam, hanya untuk yang berhak melihat.
  const pathFoto = lembur.flatMap((l) => [l.foto_mulai, l.foto_selesai]).filter((p): p is string => !!p);
  const urlFoto = new Map<string, string>();
  if (pathFoto.length > 0) {
    const { data: signed } = await supabase.storage.from(BUCKET_FOTO_ABSEN).createSignedUrls(pathFoto, 3600);
    for (const s of signed ?? []) if (s.path && s.signedUrl) urlFoto.set(s.path, s.signedUrl);
  }
  const total = lembur.filter((l) => l.status === "Menunggu" || (!!l.waktu_mulai && lemburLupaPulang(l.waktu_mulai, sekarangMs))).length + kasbon.length + reimburse.length + koreksi.length;

  const berjalan = ((berjalanData ?? []) as unknown as {
    id: string; tanggal: string; jumlah: number; tenor_bulan: number; alasan: string | null; status: string;
    employees: Rel<Emp>; cash_advance_installments: { jumlah: number }[] | null;
  }[]).map((k) => {
    const dibayar = (k.cash_advance_installments ?? []).reduce((a, i) => a + Number(i.jumlah), 0);
    return { ...k, dibayar, sisa: Math.max(0, Number(k.jumlah) - dibayar) };
  }).filter((k) => k.sisa > 0);
  const totalSisa = berjalan.reduce((a, k) => a + k.sisa, 0);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/hris" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Pengajuan Karyawan</span>
        <span className={`bge ${total > 0 ? "o" : "g"}`}>{total} menunggu</span>
      </div>

      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}
      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Keputusan tersimpan.
        </div>
      )}
      {!bolehKelola && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <i className="ti ti-lock" /> Hanya OWNER/ADMIN yang bisa menyetujui pengajuan.
        </div>
      )}

      {/* ── Koreksi absen (C1) ─────────────────────────────────── */}
      {!koreksiRes.error && (
        <div className="crm-sec">
          <SecHeader
            num="01" title="KOREKSI ABSEN"
            desc="Lupa absen / foto gagal / lokasi gagal. Disetujui = absen tercatat dengan sumber Koreksi & nama penyetuju."
          />
          {koreksi.length === 0 ? (
            <Kosong teks="Tidak ada pengajuan koreksi absen." />
          ) : koreksi.map((k) => (
            <form key={k.id} action={setujuiKoreksiAbsen} style={barisStyle}>
              <div style={{ flex: "1 1 240px" }}>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>{one(k.employees)?.nama ?? "—"}</div>
                <div style={{ fontSize: 10.5, color: "var(--tm)" }}>
                  {tgl(k.tanggal)} · masuk <b>{k.jam_masuk?.slice(0, 5) ?? "tetap"}</b> · pulang <b>{k.jam_pulang?.slice(0, 5) ?? "tetap"}</b>
                  {" · "}{KATEGORI_KOREKSI[k.kategori] ?? k.kategori} · {k.alasan}
                </div>
              </div>
              <input type="hidden" name="id" value={k.id} />
              <input className="fi" name="catatan" maxLength={300} placeholder="catatan (opsional)" style={{ width: 180, height: 28, fontSize: 10.5 }} />
              <Tombol bolehKelola={bolehKelola} tolak={tolakKoreksiAbsen} />
            </form>
          ))}
        </div>
      )}

      {/* ── Lembur (absen masuk & pulang lembur) ───────────────── */}
      <div className="crm-sec">
        <SecHeader
          num="02" title="LEMBUR"
          desc={!lihatGaji || config.lembur?.aktif
            ? "Jam dihitung dari absen masuk & pulang lembur. Yang disetujui masuk slip gaji sesuai pengaturan lembur."
            : aturan.lembur_per_jam > 0
              ? `Jam dihitung dari absen masuk & pulang lembur. Upah ${rp(aturan.lembur_per_jam)}/jam sesuai Aturan Gaji.`
              : "Upah lembur belum diatur, jadi lembur yang disetujui masih bernilai nol di slip. Atur dulu di Slip Gaji → Pengaturan → Lembur."}
        />
        {lembur.length === 0 ? (
          <Kosong teks="Tidak ada lembur yang menunggu." />
        ) : lembur.map((l) => {
          const berjalan = l.status === "Berjalan";
          const lupa = berjalan && !!l.waktu_mulai && lemburLupaPulang(l.waktu_mulai, sekarangMs);
          return (
            <form key={l.id} action={setujuiLembur} style={barisStyle}>
              <div style={{ flex: "1 1 260px" }}>
                <div style={{ fontSize: 11.5, fontWeight: 600 }}>{one(l.employees)?.nama ?? "—"}</div>
                <div style={{ fontSize: 10.5, color: "var(--tm)" }}>
                  {tgl(l.tanggal)}
                  {l.waktu_mulai && <> · <b>{jamWib(l.waktu_mulai)} - {jamWib(l.waktu_selesai) ?? "?"}</b></>}
                  {l.jam !== null && <> · <b>{durasiLembur(l.jam)}</b></>}
                  {l.jam !== null && lihatGaji && !config.lembur?.aktif && aturan.lembur_per_jam > 0 && <> · {rp(Number(l.jam) * aturan.lembur_per_jam)}</>}
                  {l.alasan ? ` · ${l.alasan}` : ""}
                </div>
                <div style={{ fontSize: 10.5, display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <Bukti label="Masuk" foto={urlFoto.get(l.foto_mulai ?? "")} lat={l.lat_mulai} lng={l.lng_mulai} jarak={l.jarak_mulai_m} />
                  <Bukti label="Pulang" foto={urlFoto.get(l.foto_selesai ?? "")} lat={l.lat_selesai} lng={l.lng_selesai} jarak={l.jarak_selesai_m} />
                </div>
              </div>
              {berjalan && !lupa ? <span className="bge b">Masih lembur</span> : (
                <>
                  <input type="hidden" name="id" value={l.id} />
                  {lupa && bolehKelola && (
                    <div>
                      <label className="flab">Lupa absen pulang, isi jam pulang</label>
                      <input className="fi" type="time" name="jam_pulang" style={{ width: 150, height: 28, fontSize: 10.5 }} />
                    </div>
                  )}
                  <input className="fi" name="catatan" maxLength={300} placeholder="catatan (opsional)" style={{ width: 180, height: 28, fontSize: 10.5 }} />
                  <Tombol bolehKelola={bolehKelola} tolak={tolakLembur} />
                </>
              )}
            </form>
          );
        })}
      </div>

      {/* ── Kasbon ─────────────────────────────────────────────── */}
      <div className="crm-sec">
        <SecHeader
          num="03" title="KASBON"
          desc="Disetujui = uang cair saat itu juga & tercatat sebagai piutang karyawan. Cicilan otomatis kepotong di slip gaji."
        />
        {kasbon.length === 0 ? (
          <Kosong teks="Tidak ada pengajuan kasbon." />
        ) : kasbon.map((k) => (
          <form key={k.id} action={setujuiKasbon} style={barisStyle}>
            <div style={{ flex: "1 1 220px" }}>
              <div style={{ fontSize: 11.5, fontWeight: 600 }}>{one(k.employees)?.nama ?? "—"}</div>
              <div style={{ fontSize: 10.5, color: "var(--tm)" }}>
                {tgl(k.tanggal)} · <b>{rp(Number(k.jumlah))}</b>
                {" · usul "}{k.tenor_bulan}× {rp(jadwalCicilan(Number(k.jumlah), k.tenor_bulan)[0] ?? 0)}/bln
                {k.alasan ? ` · ${k.alasan}` : ""}
              </div>
            </div>
            <input type="hidden" name="id" value={k.id} />
            <div>
              <label className="flab">Cicil (bulan)</label>
              <NumberInput className="fi" name="tenor_bulan" type="number" min={1} max={24} step={1}
                defaultValue={k.tenor_bulan} style={{ width: 90, height: 28, fontSize: 10.5 }} />
            </div>
            <PilihRekening rekening={rekening} label="Uang keluar dari" width={150} />
            <input className="fi" name="catatan" placeholder="catatan (opsional)" style={{ width: 150, height: 28, fontSize: 10.5 }} />
            <Tombol bolehKelola={bolehKelola} tolak={tolakKasbon} labelSetuju="Setujui &amp; cairkan" />
          </form>
        ))}
      </div>

      {/* ── Reimburse ──────────────────────────────────────────── */}
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <SecHeader
          num="04" title="REIMBURSE"
          desc="Yang disetujui dibayarkan bersama gaji periode berjalan."
        />
        {reimburse.length === 0 ? (
          <Kosong teks="Tidak ada pengajuan reimburse." />
        ) : reimburse.map((r) => (
          <form key={r.id} action={setujuiReimburse} style={barisStyle}>
            <div style={{ flex: "1 1 240px" }}>
              <div style={{ fontSize: 11.5, fontWeight: 600 }}>{one(r.employees)?.nama ?? "—"}</div>
              <div style={{ fontSize: 10.5, color: "var(--tm)" }}>
                {tgl(r.tanggal)} · {r.kategori} · <b>{rp(Number(r.jumlah))}</b>
                {r.keterangan ? ` · ${r.keterangan}` : ""}
              </div>
            </div>
            <input type="hidden" name="id" value={r.id} />
            <input className="fi" name="catatan" placeholder="catatan (opsional)" style={{ width: 180, height: 28, fontSize: 10.5 }} />
            <Tombol bolehKelola={bolehKelola} tolak={tolakReimburse} />
          </form>
        ))}
      </div>

      {/* ── Utang berjalan ─────────────────────────────────────── */}
      <div className="crm-sec" style={{ marginBottom: 0, marginTop: 14 }}>
        <SecHeader
          num="05" title="UTANG KARYAWAN BERJALAN"
          desc="Kasbon & selisih kas yang belum lunas dipotong otomatis dari gaji periode berikutnya. Beban selisih stok opname hanya dicatat (tidak dipotong gaji)."
        />
        {berjalan.length === 0 ? (
          <Kosong teks="Tidak ada utang karyawan yang berjalan." />
        ) : (
          <>
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 640 }}>
                <thead>
                  <tr>
                    <th>Karyawan</th>
                    <th style={{ width: 96 }}>Tanggal</th>
                    <th>Asal</th>
                    <th style={{ width: 110, textAlign: "right" }}>Jumlah</th>
                    <th style={{ width: 110, textAlign: "right" }}>Sudah dibayar</th>
                    <th style={{ width: 110, textAlign: "right" }}>Sisa</th>
                  </tr>
                </thead>
                <tbody>
                  {berjalan.map((k) => {
                    const asal = asalKasbon(k.status, k.alasan);
                    return (
                      <tr key={k.id}>
                        <td style={{ fontSize: 11.5, fontWeight: 600 }}>{one(k.employees)?.nama ?? "—"}</td>
                        <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{tgl(k.tanggal)}</td>
                        <td style={{ fontSize: 10.5 }}>
                          <span className={`bge ${asal === "kasbon" ? "b" : asal === "selisih-kas" ? "o" : "r"}`} style={{ fontSize: 9 }}>
                            {asal === "selisih-kas" ? "Selisih kas" : asal === "beban-opname" ? "Selisih stok · tidak potong gaji" : "Kasbon"}
                          </span>
                        </td>
                        <td style={{ textAlign: "right", fontSize: 11 }}>{rp(Number(k.jumlah))}</td>
                        <td style={{ textAlign: "right", fontSize: 11, color: "var(--tm)" }}>{rp(k.dibayar)}</td>
                        <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 700 }}>{rp(k.sisa)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={5} style={{ fontSize: 11.5, fontWeight: 800 }}>TOTAL SISA</td>
                    <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 800 }}>{rp(totalSisa)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8 }}>
              Utang bertanda <b>Selisih kas</b> lahir otomatis saat tutup shift dan tidak
              menghalangi karyawan mengajukan kasbon sendiri. Utang <b>Selisih stok</b> dicatat Owner/Finance dari hasil stok
              opname: tidak dipotong gaji otomatis dan tidak menghalangi pengajuan kasbon.
            </div>
          </>
        )}
      </div>
    </>
  );
}

const barisStyle: React.CSSProperties = {
  display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap",
  padding: "8px 0", borderBottom: ".5px solid var(--bd)",
};

function Bukti({ label, foto, lat, lng, jarak }: { label: string; foto?: string; lat: number | null; lng: number | null; jarak: number | null }) {
  const peta = linkGoogleMaps(lat, lng);
  if (!foto && !peta) return null;
  const teks = teksJarak(jarak);
  return (
    <span>
      {label}:{" "}
      {foto && <a href={foto} target="_blank" rel="noreferrer" style={{ color: "#2563eb" }}><i className="ti ti-photo" /> foto</a>}
      {foto && peta && " · "}
      {peta && <a href={peta} target="_blank" rel="noreferrer" style={{ color: "#2563eb" }}><i className="ti ti-map-pin" /> lokasi{teks ? ` (${teks} dari cabang)` : ""}</a>}
    </span>
  );
}

function Kosong({ teks }: { teks: string }) {
  return <div style={{ fontSize: 11, color: "var(--td)", padding: "6px 0" }}>{teks}</div>;
}

// Tombol "Tolak" memakai formAction sendiri — nama/value tombol submit tidak
// terkirim ke server action, jadi keputusan tidak boleh dititipkan ke sana.
function Tombol({
  bolehKelola, tolak, labelSetuju = "Setujui",
}: {
  bolehKelola: boolean;
  tolak: (formData: FormData) => Promise<void>;
  labelSetuju?: string;
}) {
  if (!bolehKelola) return null;
  return (
    <div style={{ display: "flex", gap: 6 }}>
      <SubmitButton className="btn-acc"
        style={{ background: "#16a34a", padding: "5px 10px", fontSize: 10.5 }} pendingText="…">
        {labelSetuju}
      </SubmitButton>
      <SubmitButton className="btn-def" formAction={tolak}
        style={{ padding: "5px 10px", fontSize: 10.5 }} pendingText="…">
        Tolak
      </SubmitButton>
    </div>
  );
}
