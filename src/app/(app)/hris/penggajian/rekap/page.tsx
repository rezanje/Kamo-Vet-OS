import { NumberInput } from "@/components/NumberInput";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { SubmitButton } from "@/components/SubmitButton";
import { PilihRekening, loadRekeningAktif } from "@/components/PilihRekening";
import { bolehKelolaPayroll } from "@/lib/master-guard";
import { hariIniWIB } from "@/lib/tanggal";
import { bacaAturanGaji } from "@/lib/payroll-aturan";
import { gajiPokokKosong } from "@/lib/penggajian/susun-slip";
import { muatPeringatanAturanKomisi } from "@/lib/komisi-data";
import { jumlahInsentifDariRincian } from "@/lib/insentif-dokter-gaji";
import { hitungPenggajian, sahkanPenggajian, simpanKoreksi } from "../actions";

const rp = (n: number) => "Rp " + Math.round(Number(n)).toLocaleString("id-ID");

type Rel<T> = T | T[] | null;
const one = <T,>(r: Rel<T>): T | null => (Array.isArray(r) ? (r[0] ?? null) : r);

type Slip = {
  employee_id: string; gaji_pokok: number; tunjangan: number; total: number;
  hari_kerja: number; hari_hadir: number; hari_bolos: number; menit_telat: number;
  jam_lembur: number; upah_lembur: number; potongan_telat: number; potongan_bolos: number;
  cicilan_kasbon: number; reimburse: number; komisi: number; penyesuaian: number; catatan: string | null;
  potongan: number; dibayar_tunai: number;
  status: string; employees: Rel<{ nama: string; jabatan: string | null }>;
  component_breakdown: { source: string | null; amount: number }[] | null;
};

export default async function PenggajianPage({
  searchParams,
}: {
  searchParams: Promise<{ periode?: string; success?: string; error?: string; insentif_tanpa_slip?: string; komisi_dokter_dilewati?: string; insentif_minus?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  const {data:{user}} = await supabase.auth.getUser();
  const bolehKelola = await bolehKelolaPayroll();

  if (!bolehKelola) {
    return (
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <Link href="/hris" className="back-btn"><i className="ti ti-arrow-left" /> Kembali ke HRIS</Link>
        <div style={{ marginTop: 16, color: "var(--td)", fontSize: 13 }}>
          Penggajian hanya dapat diakses pemilik usaha selama masa pilot.
        </div>
      </div>
    );
  }

  const periode = /^\d{4}-\d{2}$/.test(sp.periode ?? "") ? sp.periode! : hariIniWIB().slice(0, 7);

  const [{ data: slipData }, { data: riwayatData }, rekening, { aturan, tersimpan: aturanTersimpan }, peringatanKomisi] = await Promise.all([
    supabase.from("payrolls")
      .select("employee_id, gaji_pokok, tunjangan, total, hari_kerja, hari_hadir, hari_bolos, menit_telat, jam_lembur, upah_lembur, potongan_telat, potongan_bolos, cicilan_kasbon, reimburse, komisi, penyesuaian, catatan, status, component_breakdown, potongan, dibayar_tunai, employees(nama, jabatan)")
      .eq("periode", periode),
    supabase.from("payrolls").select("periode, total, status").order("periode", { ascending: false }),
    loadRekeningAktif(supabase),
    bacaAturanGaji(supabase),
    muatPeringatanAturanKomisi(supabase),
  ]);

  const slip = ((slipData ?? []) as unknown as Slip[])
    .sort((a, b) => (one(a.employees)?.nama ?? "").localeCompare(one(b.employees)?.nama ?? ""));
  const final = slip.length > 0 && slip.every((s) => s.status === "final");

  const gajiKosong = final ? [] : slip.filter((s) => gajiPokokKosong(s.gaji_pokok)).map((s) => one(s.employees)?.nama ?? "Karyawan");

  const jml = (f: (s: Slip) => number) => slip.reduce((a, s) => a + Number(f(s)), 0);
  const totalNetto = jml((s) => s.total);
  const totalTunai = jml((s) => Math.min(Number(s.dibayar_tunai), Number(s.total)));

  const riwayat = new Map<string, { total: number; orang: number; final: boolean }>();
  for (const r of (riwayatData ?? []) as { periode: string; total: number; status: string }[]) {
    const cur = riwayat.get(r.periode) ?? { total: 0, orang: 0, final: true };
    cur.total += Number(r.total);
    cur.orang += 1;
    cur.final = cur.final && r.status === "final";
    riwayat.set(r.periode, cur);
  }

  const aturanKosong = aturan.telat_nominal_per_blok === 0 && aturan.bolos_per_hari === 0 && aturan.lembur_per_jam === 0;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href={`/hris/penggajian?periode=${periode}`} className="back-btn"><i className="ti ti-arrow-left" /> Kembali ke Payroll</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Rekap &amp; Pembayaran</span>
        {slip.length > 0 && <span className={`bge ${final ? "g" : "o"}`}>{final ? "Sudah disahkan" : "Draft"}</span>}
      </div>

      {sp.error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {sp.error}
        </div>
      )}
      {sp.success === "hitung" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-calculator" /> Perhitungan selesai. Periksa rinciannya, koreksi bila perlu, baru disahkan.
        </div>
      )}
      {sp.success === "hitung" && sp.insentif_tanpa_slip && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <i className="ti ti-alert-triangle" /> Insentif dokter berikut tidak masuk slip karena karyawannya tidak berstatus Aktif:{" "}
          {sp.insentif_tanpa_slip}. Aktifkan karyawannya lalu hitung ulang, atau bayarkan lewat koreksi/di luar penggajian.
        </div>
      )}
      {sp.success === "hitung" && sp.komisi_dokter_dilewati && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <i className="ti ti-alert-triangle" /> Komisi Penjual dokter berikut tidak dibayar karena dokter sudah menerima insentif dokter
          (supaya tidak dobel): {sp.komisi_dokter_dilewati}. Bila memang berhak keduanya, tambahkan lewat kolom Koreksi.
        </div>
      )}
      {sp.success === "hitung" && sp.insentif_minus && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <i className="ti ti-alert-triangle" /> Insentif dokter bulan ini minus (retur lebih besar dari penjualan) dan dibayar Rp 0,
          tidak memotong gaji: {sp.insentif_minus}.
        </div>
      )}
      {sp.success === "koreksi" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Koreksi tersimpan.
        </div>
      )}
      {sp.success === "sah" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-lock" /> Penggajian disahkan &amp; masuk pembukuan. Slip siap dicetak.
        </div>
      )}
      {peringatanKomisi.length > 0 && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <i className="ti ti-alert-triangle" /> Aturan komisi yang tidak membayar apa pun — periksa di{" "}
          <Link href="/penjualan/komisi" style={{ textDecoration: "underline" }}>Komisi Penjual</Link> sebelum menghitung gaji:
          <ul style={{ margin: "4px 0 0 18px" }}>{peringatanKomisi.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      {aturanKosong && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <i className="ti ti-alert-triangle" /> {aturanTersimpan
            ? "Aturan gaji masih nol semua — telat, bolos, dan lembur tidak akan berpengaruh."
            : "Aturan gaji belum pernah disimpan — tombol Hitung akan ditolak sampai OWNER menyimpannya."}{" "}
          Isi dulu di <Link href="/pengaturan/gaji" style={{ textDecoration: "underline" }}>Pengaturan → Aturan gaji</Link>.
        </div>
      )}

      <div className="crm-sec">
        <SecHeader
          num="01" title={`PENGGAJIAN ${periode}`}
          desc="Angka ditarik dari jadwal shift, absensi, cuti, lembur disetujui, komponen gaji, komisi, insentif dokter, kasbon, dan reimburse."
          action={
            <form method="get" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input className="fi" type="month" name="periode" defaultValue={periode} style={{ fontSize: 11, height: 30, width: 140 }} />
              <button type="submit" className="btn-def" style={{ height: 30, fontSize: 11 }}>Tampilkan</button>
            </form>
          }
        />

        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <Kartu label="Karyawan" nilai={String(slip.length)} />
          <Kartu label="Gaji pokok" nilai={rp(jml((s) => s.gaji_pokok))} />
          <Kartu label="Tunjangan + lembur" nilai={rp(jml((s) => s.tunjangan) + jml((s) => s.upah_lembur))} warna="#15803d" />
          <Kartu label="Komisi penjualan" nilai={rp(jml((s) => s.komisi))} warna="#15803d" />
          <Kartu label="Insentif dokter (dalam tunjangan)" nilai={rp(jml((s) => jumlahInsentifDariRincian(s.component_breakdown)))} warna="#15803d" />
          <Kartu label="Potongan" nilai={rp(jml((s) => s.potongan) - jml((s) => s.cicilan_kasbon))} warna="#b91c1c" />
          <Kartu label="Cicilan kasbon" nilai={rp(jml((s) => s.cicilan_kasbon))} warna="#b91c1c" />
          <Kartu label="Dibayarkan" nilai={rp(totalNetto)} tebal />
        </div>

        {gajiKosong.length > 0 && (
          <div className="p2ban" role="alert" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
            <i className="ti ti-alert-triangle" /> <b>{gajiKosong.length} karyawan gaji pokoknya masih Rp 0:</b>{" "}
            {gajiKosong.slice(0, 10).join(", ")}{gajiKosong.length > 10 ? `, dan ${gajiKosong.length - 10} lainnya` : ""}.
            {" "}Isi dulu di data karyawan lalu Hitung ulang. Slip yang sudah disahkan tidak bisa diubah.
          </div>
        )}

        {bolehKelola && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <form action={hitungPenggajian}>
              <input type="hidden" name="periode" value={periode} />
              <SubmitButton className="btn-acc" icon="ti-calculator" pendingText="Menghitung…" style={{ background: "var(--posb)" }} disabled={final}>
                {slip.length > 0 ? "Hitung ulang" : "Hitung"}
              </SubmitButton>
            </form>

            {slip.length > 0 && !final && (
              <TransactionForm userId={user?.id ?? ""} scope={`payroll-authorize:${periode}`} action={sahkanPenggajian} style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <input type="hidden" name="periode" value={periode} />
                <PilihRekening rekening={rekening} label={totalTunai > 0 ? `Transfer ${rp(totalNetto - totalTunai)} dari` : "Gaji dibayar dari"} width={170} />
                {totalTunai > 0 && <PilihRekening rekening={rekening} name="tunai_account_id" label={`Tunai ${rp(totalTunai)} dari`} width={170} />}
                {gajiKosong.length > 0 && (
                  <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11.5, maxWidth: 220 }}>
                    <input type="checkbox" name="setuju_gaji_kosong" value="1" required /> Tetap sahkan walau {gajiKosong.length} gaji pokok masih Rp 0
                  </label>
                )}
                <SubmitButton className="btn-acc" icon="ti-lock" pendingText="Mengesahkan…" style={{ background: "#16a34a" }}>
                  Sahkan &amp; bukukan
                </SubmitButton>
              </TransactionForm>
            )}

            {slip.length > 0 && (
              <Link href={`/hris/penggajian/slip?periode=${periode}`} className="btn-def">
                <i className="ti ti-printer" /> Cetak slip
              </Link>
            )}
          </div>
        )}
      </div>

      {slip.length > 0 && (
        <div className="crm-sec">
          <SecHeader
            num="02" title="RINCIAN PER KARYAWAN"
            desc={final
              ? "Sudah disahkan — angka terkunci."
              : "Kolom koreksi untuk penyesuaian manual (boleh minus). Tekan Simpan koreksi setelah mengubah."}
          />
          <TransactionForm userId={user?.id ?? ""} scope={`payroll-correction:${periode}`} action={simpanKoreksi}>
            <input type="hidden" name="periode" value={periode} />
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 1100 }}>
                <thead>
                  <tr>
                    <th style={{ minWidth: 150 }}>Karyawan</th>
                    <th style={{ width: 90 }}>Hadir</th>
                    <th style={{ width: 80 }}>Telat</th>
                    <th style={{ width: 70 }}>Lembur</th>
                    <th style={{ textAlign: "right" }}>Gaji pokok</th>
                    <th style={{ textAlign: "right" }}>Tunjangan</th>
                    <th style={{ textAlign: "right" }}>Lembur</th>
                    <th style={{ textAlign: "right" }}>Reimburse</th>
                    <th style={{ textAlign: "right" }}>Komisi</th>
                    <th style={{ textAlign: "right" }}>Potongan</th>
                    <th style={{ textAlign: "right" }}>Kasbon</th>
                    <th style={{ width: 120 }}>Koreksi</th>
                    <th style={{ textAlign: "right", width: 120 }}>Diterima</th>
                  </tr>
                </thead>
                <tbody>
                  {slip.map((s) => {
                    const emp = one(s.employees);
                    const potongan = Number(s.potongan) - Number(s.cicilan_kasbon);
                    return (
                      <tr key={s.employee_id}>
                        <td style={{ fontSize: 11.5, fontWeight: 600 }}>
                          {emp?.nama ?? "—"}
                          {emp?.jabatan && <div style={{ fontSize: 9.5, color: "var(--td)", fontWeight: 400 }}>{emp.jabatan}</div>}
                        </td>
                        <td style={{ fontSize: 10.5 }}>
                          {s.hari_hadir}/{s.hari_kerja} hr
                          {s.hari_bolos > 0 && <div style={{ color: "#b91c1c", fontSize: 9.5 }}>{s.hari_bolos} bolos</div>}
                        </td>
                        <td style={{ fontSize: 10.5, color: s.menit_telat > 0 ? "#b91c1c" : "var(--td)" }}>
                          {s.menit_telat > 0 ? `${s.menit_telat} mnt` : "—"}
                        </td>
                        <td style={{ fontSize: 10.5 }}>{Number(s.jam_lembur) > 0 ? `${Number(s.jam_lembur)} jam` : "—"}</td>
                        <td style={{ textAlign: "right", fontSize: 11 }}>{rp(s.gaji_pokok)}</td>
                        <td style={{ textAlign: "right", fontSize: 11 }}>
                          {Number(s.tunjangan) ? rp(s.tunjangan) : "—"}
                          {jumlahInsentifDariRincian(s.component_breakdown) !== 0 && (
                            <div style={{ fontSize: 9.5, color: "#15803d" }}>insentif dokter {rp(jumlahInsentifDariRincian(s.component_breakdown))}</div>
                          )}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 11 }}>{Number(s.upah_lembur) ? rp(s.upah_lembur) : "—"}</td>
                        <td style={{ textAlign: "right", fontSize: 11 }}>{Number(s.reimburse) ? rp(s.reimburse) : "—"}</td>
                        <td style={{ textAlign: "right", fontSize: 11, color: Number(s.komisi) ? "#15803d" : undefined }}>
                          {Number(s.komisi) ? rp(s.komisi) : "—"}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 11, color: potongan ? "#b91c1c" : undefined }}>
                          {potongan ? `- ${rp(potongan)}` : "—"}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 11, color: Number(s.cicilan_kasbon) ? "#b91c1c" : undefined }}>
                          {Number(s.cicilan_kasbon) ? `- ${rp(s.cicilan_kasbon)}` : "—"}
                        </td>
                        <td>
                          {final || !bolehKelola ? (
                            <span style={{ fontSize: 11 }}>{Number(s.penyesuaian) ? rp(s.penyesuaian) : "—"}</span>
                          ) : (
                            <>
                              <NumberInput className="fi" name={`adj_${s.employee_id}`} type="number" step="any"
                                defaultValue={Number(s.penyesuaian) || ""} placeholder="0"
                                style={{ width: 110, height: 26, fontSize: 10.5 }} />
                              <input className="fi" name={`note_${s.employee_id}`} defaultValue={s.catatan ?? ""}
                                placeholder="alasan" style={{ width: 110, height: 24, fontSize: 10, marginTop: 3 }} />
                            </>
                          )}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 12, fontWeight: 700 }}>{rp(s.total)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={12} style={{ textAlign: "right", fontSize: 11, fontWeight: 600 }}>Total dibayarkan</td>
                    <td style={{ textAlign: "right", fontSize: 13, fontWeight: 800 }}>{rp(totalNetto)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {bolehKelola && !final && (
              <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                <SubmitButton className="btn-def" icon="ti-device-floppy" pendingText="Menyimpan…">
                  Simpan koreksi
                </SubmitButton>
              </div>
            )}
          </TransactionForm>
        </div>
      )}

      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <SecHeader num="03" title="RIWAYAT PERIODE" desc="Penggajian yang pernah diproses." />
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 460 }}>
            <thead>
              <tr><th>Periode</th><th style={{ width: 110 }}>Karyawan</th><th style={{ textAlign: "right" }}>Total</th><th style={{ width: 110 }}>Status</th><th style={{ width: 70 }} /></tr>
            </thead>
            <tbody>
              {[...riwayat.entries()].map(([p, v]) => (
                <tr key={p}>
                  <td style={{ fontSize: 11.5, fontWeight: 600 }}>{p}</td>
                  <td style={{ fontSize: 11 }}>{v.orang} orang</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(v.total)}</td>
                  <td><span className={`bge ${v.final ? "g" : "o"}`}>{v.final ? "Disahkan" : "Draft"}</span></td>
                  <td><Link href={`/hris/penggajian/rekap?periode=${p}`} className="back-btn" style={{ fontSize: 11 }}>Buka</Link></td>
                </tr>
              ))}
              {riwayat.size === 0 && (
                <tr><td colSpan={5} style={{ textAlign: "center", color: "var(--td)", padding: "18px 0", fontSize: 11 }}>
                  Belum ada penggajian yang diproses.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function Kartu({ label, nilai, warna, tebal }: { label: string; nilai: string; warna?: string; tebal?: boolean }) {
  return (
    <div className="crm-sec" style={{ margin: 0, minWidth: 140, flex: "0 1 auto", padding: 12 }}>
      <div style={{ fontSize: 10, color: "var(--td)", textTransform: "uppercase", letterSpacing: ".04em" }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: tebal ? 800 : 700, color: warna ?? "var(--sb)", marginTop: 3 }}>{nilai}</div>
    </div>
  );
}
