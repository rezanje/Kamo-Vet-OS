import { NumberInput } from "@/components/NumberInput";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/SubmitButton";
import { loadRekeningAktif } from "@/components/PilihRekening";
import { bolehKelolaPayroll, bolehLihatGaji } from "@/lib/master-guard";
import { hariIniWIB } from "@/lib/tanggal";
import { bacaAturanGaji } from "@/lib/payroll-aturan";
import { gajiPokokKosong, type RincianHitung } from "@/lib/penggajian/susun-slip";
import { muatPeringatanAturanKomisi } from "@/lib/komisi-data";
import { jumlahInsentifDariRincian } from "@/lib/insentif-dokter-gaji";
import { hitungPenggajian, simpanKoreksi } from "../actions";
import { JalurBulan } from "../JalurBulan";
import { NAMA_TANPA_SLIP, TANPA_SLIP } from "../data";
import { TanpaAkses } from "../TanpaAkses";
import { BayarGaji, type SiapBayar } from "./BayarGaji";

const rp = (n: number) => "Rp " + Math.round(Number(n)).toLocaleString("id-ID");
const uang = (n: number) => (Number(n) ? rp(n) : "—");

type Rel<T> = T | T[] | null;
const namaPeriode = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", month: "long", year: "numeric" });

const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

type Slip = {
  employee_id: string; gaji_pokok: number; tunjangan: number; total: number;
  hari_kerja: number; hari_hadir: number; hari_bolos: number; menit_telat: number;
  jam_lembur: number; upah_lembur: number; potongan_telat: number; potongan_bolos: number;
  cicilan_kasbon: number; reimburse: number; komisi: number; penyesuaian: number; catatan: string | null;
  potongan: number; dibayar_tunai: number;
  status: string; employees: Rel<{ nama: string; jabatan: string | null }>;
  component_breakdown: { source: string | null; amount: number }[] | null;
  rincian_hitung: RincianHitung | null;
};

export default async function PenggajianPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string; success?: string; error?: string; insentif_tanpa_slip?: string; komisi_dokter_dilewati?: string; insentif_minus?: string; pilih?: string; jumlah?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {data:{user}} = await supabase.auth.getUser();
  const [boleh, kelola] = await Promise.all([bolehLihatGaji(), bolehKelolaPayroll()]);

  if (!boleh) return <TanpaAkses />;

  const iniBulan = hariIniWIB().slice(0, 7);
  const periode = /^\d{4}-\d{2}$/.test(sp.periode ?? "") ? sp.periode! : iniBulan;

  const [{ data: slipData }, { data: riwayatData }, rekening, { aturan, tersimpan: aturanTersimpan }, peringatanKomisi] = await Promise.all([
    supabase.from("payrolls")
      .select("employee_id, gaji_pokok, tunjangan, total, hari_kerja, hari_hadir, hari_bolos, menit_telat, jam_lembur, upah_lembur, potongan_telat, potongan_bolos, cicilan_kasbon, reimburse, komisi, penyesuaian, catatan, status, component_breakdown, rincian_hitung, potongan, dibayar_tunai, employees(nama, jabatan)")
      .eq("periode", periode),
    supabase.from("payrolls").select("periode, total, status").order("periode", { ascending: false }),
    loadRekeningAktif(supabase),
    bacaAturanGaji(supabase),
    kelola ? muatPeringatanAturanKomisi(supabase) : [],
  ]);

  const slip = ((slipData ?? []) as unknown as Slip[])
    .sort((a, b) => (one(a.employees)?.nama ?? "").localeCompare(one(b.employees)?.nama ?? ""));
  const final = slip.length > 0 && slip.every((s) => s.status === "final");

  const draft = slip.filter((s) => s.status !== "final"), dibayar = slip.length - draft.length;
  const siap: SiapBayar[] = draft.map((s) => ({ id: s.employee_id, nama: one(s.employees)?.nama ?? "Karyawan", jabatan: one(s.employees)?.jabatan ?? null, total: Number(s.total), tunai: Number(s.dibayar_tunai),
    grup: s.rincian_hitung?.slip?.id ?? TANPA_SLIP, grupNama: s.rincian_hitung?.slip?.nama ?? NAMA_TANPA_SLIP, gajiKosong: gajiPokokKosong(s.gaji_pokok), tertahan: !!s.rincian_hitung?.peringatan?.some((p) => p.blokir) }));
  const diminta = new Set((sp.pilih ?? "").split(",")), dipilih = siap.filter((s) => diminta.has(s.id)).map((s) => s.id);
  const belumLewat = Math.max(0, ...draft.map((s) => s.rincian_hitung?.hariBelumLewat ?? 0));
  const gajiKosong = draft.filter((s) => gajiPokokKosong(s.gaji_pokok)).map((s) => one(s.employees)?.nama ?? "Karyawan");

  const jml = (f: (s: Slip) => number) => slip.reduce((a, s) => a + Number(f(s)), 0);
  const totalNetto = jml((s) => s.total);

  const riwayat = new Map<string, { total: number; orang: number; dibayar: number }>();
  for (const r of (riwayatData ?? []) as { periode: string; total: number; status: string }[]) {
    const cur = riwayat.get(r.periode) ?? { total: 0, orang: 0, dibayar: 0 };
    cur.total += Number(r.total);
    cur.orang += 1;
    if (r.status === "final") cur.dibayar += 1;
    riwayat.set(r.periode, cur);
  }

  const aturanKosong = aturan.telat_nominal_per_blok === 0 && aturan.bolos_per_hari === 0 && aturan.lembur_per_jam === 0;

  return (
    <>
      <div className="gh-top">
        <Link href={`/hris/penggajian?periode=${periode}`} className="gh-btn kecil" aria-label="Kembali ke Payroll"><i className="ti ti-arrow-left" /></Link>
        <div><h1>Rekap &amp; Pembayaran</h1><p>{namaPeriode(periode)} · {slip.length} karyawan</p></div>
        {slip.length > 0 && <StatusBayar dibayar={dibayar} jumlah={slip.length} />}
        <div className="gh-kanan">
          {slip.length > 0 && <Link href={`/hris/penggajian/slip?periode=${periode}`} className="gh-btn"><i className="ti ti-printer" /> Cetak slip</Link>}
          {kelola && <form action={hitungPenggajian}>
            <input type="hidden" name="periode" value={periode} />
            <SubmitButton className="gh-btn garis" icon="ti-bolt" pendingText="Menghitung…" disabled={final}>{slip.length > 0 ? "Generate ulang" : "Generate Payroll"}</SubmitButton>
          </form>}
        </div>
      </div>

      {sp.error && (
        <div className="gh-pesan m" role="alert">
          <i className="ti ti-alert-circle" /> <span>{sp.error}</span>
        </div>
      )}
      {sp.success === "hitung" && (
        <div className="gh-pesan g" role="status">
          <i className="ti ti-calculator" /> <span>Perhitungan selesai. Periksa rinciannya, koreksi bila perlu, baru dibayar.</span>
        </div>
      )}
      {sp.success === "hitung" && sp.insentif_tanpa_slip && (
        <div className="gh-pesan">
          <i className="ti ti-alert-triangle" /> <span>Insentif dokter berikut tidak masuk slip karena karyawannya tidak berstatus Aktif:{" "}
          {sp.insentif_tanpa_slip}. Aktifkan karyawannya lalu hitung ulang, atau bayarkan lewat koreksi/di luar penggajian.</span>
        </div>
      )}
      {sp.success === "hitung" && sp.komisi_dokter_dilewati && (
        <div className="gh-pesan">
          <i className="ti ti-alert-triangle" /> <span>Komisi Penjual dokter berikut tidak dibayar karena dokter sudah menerima insentif dokter
          (supaya tidak dobel): {sp.komisi_dokter_dilewati}. Bila memang berhak keduanya, tambahkan lewat kolom Koreksi.</span>
        </div>
      )}
      {sp.success === "hitung" && sp.insentif_minus && (
        <div className="gh-pesan">
          <i className="ti ti-alert-triangle" /> <span>Insentif dokter bulan ini minus (retur lebih besar dari penjualan) dan dibayar Rp 0,
          tidak memotong gaji: {sp.insentif_minus}.</span>
        </div>
      )}
      {sp.success === "koreksi" && (
        <div className="gh-pesan g" role="status">
          <i className="ti ti-circle-check" /> <span>Koreksi tersimpan.</span>
        </div>
      )}
      {sp.success === "sah" && (
        <div className="gh-pesan g" role="status">
          <i className="ti ti-lock" /> <span>{sp.jumlah ? `Gaji ${sp.jumlah} karyawan dibayar` : "Gaji dibayar"} dan masuk pembukuan. Slipnya siap dicetak.{draft.length > 0 && ` Masih ada ${draft.length} karyawan yang belum dibayar.`}</span>
        </div>
      )}
      {peringatanKomisi.length > 0 && (
        <div className="gh-pesan">
          <i className="ti ti-alert-triangle" /> <span>Aturan komisi yang tidak membayar apa pun — periksa di{" "}
          <Link href="/penjualan/komisi" style={{ textDecoration: "underline" }}>Komisi Penjual</Link> sebelum menghitung gaji:
          <ul>{peringatanKomisi.map((w) => <li key={w}>{w}</li>)}</ul></span>
        </div>
      )}
      {kelola && aturanKosong && (
        <div className="gh-pesan">
          <i className="ti ti-alert-triangle" /> <span>{aturanTersimpan
            ? "Aturan gaji masih nol semua — telat, bolos, dan lembur tidak akan berpengaruh."
            : "Aturan gaji belum pernah disimpan — Generate Payroll akan ditolak sampai OWNER menyimpannya."}{" "}
          Isi dulu di <Link href="/pengaturan/gaji" style={{ textDecoration: "underline" }}>Pengaturan → Aturan gaji</Link>.</span>
        </div>
      )}

      <JalurBulan periode={periode} iniBulan={iniBulan} dasar="/hris/penggajian/rekap" />

      <div className="gh-tiga">
        <div className="k"><i className="ti ti-calendar" /><div><span>Periode</span><b>{namaPeriode(periode)}</b></div></div>
        <div className="u"><i className="ti ti-users" /><div><span>Total Karyawan</span><b>{slip.length}</b></div></div>
        <div className="h"><i className="ti ti-cash" /><div><span>Total Gaji</span><b>{rp(totalNetto)}</b></div></div>
      </div>
      {slip.length > 0 && (
        <div className="gh-ringkas">
          <div><span>Gaji pokok</span><b>{rp(jml((s) => s.gaji_pokok))}</b></div>
          <div><span>Tunjangan + lembur</span><b>{rp(jml((s) => s.tunjangan) + jml((s) => s.upah_lembur))}</b></div>
          <div><span>Komisi penjualan</span><b>{rp(jml((s) => s.komisi))}</b></div>
          <div><span>Insentif dokter (dalam tunjangan)</span><b>{rp(jml((s) => jumlahInsentifDariRincian(s.component_breakdown)))}</b></div>
          <div><span>Potongan</span><b>{rp(jml((s) => s.potongan) - jml((s) => s.cicilan_kasbon))}</b></div>
          <div><span>Cicilan kasbon</span><b>{rp(jml((s) => s.cicilan_kasbon))}</b></div>
        </div>
      )}

      {belumLewat > 0 && (
        <div className="gh-pesan" role="alert">
          <i className="ti ti-calendar-time" /> <span><b>Slip ini dihitung sebelum bulannya selesai.</b> Sampai {belumLewat} hari kerja belum lewat, jadi belum dihitung hadir atau tidak hadir. {kelola ? "Generate ulang setelah periodenya selesai supaya absennya lengkap." : "Minta HR generate ulang setelah periodenya selesai, baru dibayar."}</span>
        </div>
      )}
      {gajiKosong.length > 0 && (
        <div className="gh-pesan" role="alert">
          <i className="ti ti-alert-triangle" /> <span><b>{gajiKosong.length} karyawan gaji pokoknya masih Rp 0:</b>{" "}
          {gajiKosong.slice(0, 10).join(", ")}{gajiKosong.length > 10 ? `, dan ${gajiKosong.length - 10} lainnya` : ""}.
          {" "}{kelola ? "Isi dulu di data karyawan lalu Generate ulang." : "Tanyakan dulu ke HR sebelum dibayar."} Slip yang sudah dibayar tidak bisa diubah.</span>
        </div>
      )}

      {siap.length > 0 && <BayarGaji key={`${periode}:${siap.length}:${sp.pilih ?? ""}`} periode={periode} userId={user?.id ?? ""} rekening={rekening} slip={siap} awal={dipilih.length ? dipilih : null} />}

      <section className="gh-kartu">
        <h2>Rincian per Karyawan</h2>
        <p className="gh-sub">{final
          ? "Semua sudah dibayar, angka terkunci."
          : !kelola ? "Angka slip diisi dan dikoreksi oleh HR."
          : "Isi Koreksi untuk penyesuaian manual (boleh minus), lalu tekan Simpan koreksi."}</p>
        {slip.length === 0 ? <div className="gh-kosong"><i className="ti ti-inbox" />Belum ada slip di {namaPeriode(periode)}. {kelola ? "Tekan Generate Payroll untuk membuatnya." : "Slip dibuat oleh HR."}</div> : (
          <TransactionForm userId={user?.id ?? ""} scope={`payroll-correction:${periode}`} action={simpanKoreksi}>
            <input type="hidden" name="periode" value={periode} />
            <div className="gh-gulir">
              <table className="gh-tabel" style={{ minWidth: 960 }}>
                <thead>
                  <tr>
                    <th>Karyawan</th><th>Kehadiran</th><th className="ka">Gaji pokok</th><th className="ka">Tunjangan</th><th className="ka">Lembur</th>
                    <th className="ka">Komisi</th><th className="ka">Reimburse</th><th className="ka">Potongan</th><th>Koreksi</th><th className="ka">Diterima</th>
                  </tr>
                </thead>
                <tbody>
                  {slip.map((s) => {
                    const emp = one(s.employees), nama = emp?.nama ?? "Karyawan";
                    const potongan = Number(s.potongan) - Number(s.cicilan_kasbon), insentif = jumlahInsentifDariRincian(s.component_breakdown), tanpaPotong = s.rincian_hitung?.bolosPerShift ?? 0;
                    return (
                      <tr key={s.employee_id}>
                        <td><b>{emp?.nama ?? "—"}</b>{emp?.jabatan && <small>{emp.jabatan}</small>}</td>
                        <td style={{ whiteSpace: "nowrap" }}>
                          {s.hari_hadir}/{s.hari_kerja} hari
                          {s.hari_bolos > 0 && <small>{s.hari_bolos} tidak hadir{tanpaPotong > 0 && (tanpaPotong === s.hari_bolos ? ", tanpa potongan" : `, ${tanpaPotong} tanpa potongan`)}</small>}
                          {s.menit_telat > 0 && <small>Telat {s.menit_telat} menit</small>}
                        </td>
                        <td className="ka">{uang(s.gaji_pokok)}</td>
                        <td className="ka">{uang(s.tunjangan)}{insentif !== 0 && <small>insentif dokter {rp(insentif)}</small>}</td>
                        <td className="ka">{uang(s.upah_lembur)}{Number(s.jam_lembur) > 0 && <small>{Number(s.jam_lembur).toLocaleString("id-ID")} jam</small>}</td>
                        <td className="ka">{uang(s.komisi)}</td>
                        <td className="ka">{uang(s.reimburse)}</td>
                        <td className="ka">{uang(potongan + Number(s.cicilan_kasbon))}{Number(s.cicilan_kasbon) > 0 && <small>termasuk kasbon {rp(s.cicilan_kasbon)}</small>}</td>
                        <td>
                          {s.status === "final" || !kelola ? <>{uang(s.penyesuaian)}{s.catatan && <small>{s.catatan}</small>}</> : (
                            <>
                              <NumberInput className="gh-in kecil" name={`adj_${s.employee_id}`} type="number" step="any" aria-label={`Koreksi ${nama}`}
                                defaultValue={Number(s.penyesuaian) || ""} placeholder="0" style={{ width: 110 }} />
                              <input className="gh-in kecil" name={`note_${s.employee_id}`} defaultValue={s.catatan ?? ""} aria-label={`Alasan koreksi ${nama}`}
                                placeholder="Alasan" style={{ width: 110, marginTop: 4, display: "block" }} />
                            </>
                          )}
                        </td>
                        <td className="ka"><b>{rp(s.total)}</b>{s.status === "final" && <small>Sudah Bayar</small>}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot><tr><td colSpan={9} className="ka">Total</td><td className="ka"><b>{rp(totalNetto)}</b></td></tr></tfoot>
              </table>
            </div>
            {!final && kelola && (
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                <SubmitButton className="gh-btn utama" icon="ti-device-floppy" pendingText="Menyimpan…">Simpan koreksi</SubmitButton>
              </div>
            )}
          </TransactionForm>
        )}
      </section>

      <section className="gh-kartu" style={{ marginBottom: 0 }}>
        <h2>Riwayat Periode</h2>
        <p className="gh-sub">Penggajian yang pernah diproses.</p>
        {riwayat.size === 0 ? <div className="gh-kosong"><i className="ti ti-history" />Belum ada penggajian yang diproses.</div> : (
          <div className="gh-gulir">
            <table className="gh-tabel" style={{ minWidth: 460 }}>
              <thead><tr><th>Periode</th><th>Karyawan</th><th className="ka">Total</th><th>Status</th><th /></tr></thead>
              <tbody>
                {[...riwayat.entries()].map(([p, v]) => (
                  <tr key={p}>
                    <td><b>{namaPeriode(p)}</b></td>
                    <td>{v.orang} orang</td>
                    <td className="ka">{rp(v.total)}</td>
                    <td><StatusBayar dibayar={v.dibayar} jumlah={v.orang} /></td>
                    <td className="ka"><Link href={`/hris/penggajian/rekap?periode=${p}`} className="gh-btn kecil">Buka</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function StatusBayar({ dibayar, jumlah }: { dibayar: number; jumlah: number }) {
  return dibayar === jumlah ? <span className="gh-pill g">Sudah Bayar</span> : dibayar ? <span className="gh-pill c">{dibayar} dari {jumlah} dibayar</span> : <span className="gh-pill o">Siap Bayar</span>;
}
