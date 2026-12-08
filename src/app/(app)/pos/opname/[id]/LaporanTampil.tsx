import Link from "next/link";
import { SecHeader } from "@/components/SecHeader";
import { angka, LABEL_BENDERA, rupiah, type LaporanLengkap } from "@/lib/opname-laporan";
import { LaporanKelola } from "./LaporanKelola";

const fmtTgl = (d: string) => new Date(d.length === 10 ? d + "T00:00:00" : d).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
const fmtWaktu = (d: string) => new Date(d).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * Laporan SO sebagian (hanya laporan; tidak mengubah stok/jurnal). Kolom nilai (modal & harga jual) ADA hanya bila database mengirimkannya (Owner, Finance, Admin, Admin Umum; keputusan Andri 8 Des 2026);
 * layar tidak pernah menghitung atau menebak nilai sendiri. Tombol ubah/batal hanya untuk Owner (database tetap yang memutuskan).
 */
export function LaporanTampil({ data, kembali, bolehKelola, orderId }: { data: LaporanLengkap; kembali: "pos" | "kasir"; bolehKelola: boolean; orderId: string }) {
  const { laporan, revisi, baris, revisi_daftar: daftar, nilai_terlihat: nilai } = data;
  const basis = kembali === "kasir" ? "/kasir/opname" : "/pos/opname";
  const terbaru = revisi.nomor === laporan.revisi_terakhir;
  const q = revisi.ringkasan;
  const n = revisi.ringkasan_nilai ?? null;
  const batal = laporan.status === "batal";
  return (
    <div className="crm-sec" data-laporan-so>
      <SecHeader num="02" title={`LAPORAN SO SEBAGIAN ${laporan.no_bukti}`} desc="Hanya laporan: stok, jurnal, dan modal tidak berubah; selisih tidak ditagihkan ke karyawan." />
      {batal && (
        <div className="p2ban" role="alert" data-laporan-batal style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-ban" /> <strong>Laporan ini DIBATALKAN</strong> oleh {laporan.batal_oleh_nama ?? "Owner"}{laporan.batal_at ? ` pada ${fmtWaktu(laporan.batal_at)}` : ""}. Alasan: {laporan.batal_alasan}. Riwayat tetap tersimpan.
        </div>
      )}
      {!terbaru && (
        <div className="p2ban" role="note" data-revisi-lama style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
          <i className="ti ti-history" /> Ini revisi {revisi.nomor} (lama). Revisi terbaru adalah revisi {laporan.revisi_terakhir}. <Link href={`${basis}/${orderId}`} style={{ color: "var(--ac)" }}>Lihat revisi terbaru</Link>
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 10 }}>
        <div><div className="flab">Nomor bukti</div><div style={{ fontSize: 12, fontWeight: 600 }}>{laporan.no_bukti}</div></div>
        <div><div className="flab">Tanggal</div><div style={{ fontSize: 12 }}>{fmtTgl(laporan.tanggal)}</div></div>
        <div><div className="flab">Status</div><div style={{ fontSize: 12 }}><span className={`bge ${batal ? "r" : "g"}`}>{batal ? "Batal" : "Aktif"}</span> revisi {revisi.nomor} dari {laporan.revisi_terakhir}</div></div>
        <div><div className="flab">Disimpan oleh</div><div style={{ fontSize: 12 }}>{revisi.disimpan_oleh_nama ?? "—"}<br /><span style={{ fontSize: 10.5, color: "var(--tm)" }}>{fmtWaktu(revisi.disimpan_at)}</span></div></div>
      </div>

      <div data-ringkasan style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, marginBottom: 10 }}>
        <div><div className="flab">Barang dihitung</div><div style={{ fontSize: 13, fontWeight: 700 }}>{q.jumlah_dihitung} dari {q.jumlah_barang}</div></div>
        <div><div className="flab">Selisih kurang</div><div style={{ fontSize: 13, fontWeight: 700, color: "#b91c1c" }}>{q.jumlah_minus} barang · {angka(q.qty_minus)}</div></div>
        <div><div className="flab">Selisih lebih</div><div style={{ fontSize: 13, fontWeight: 700, color: "#15803d" }}>{q.jumlah_plus} barang · {angka(q.qty_plus)}</div></div>
        <div><div className="flab">Perlu dicek</div><div style={{ fontSize: 13, fontWeight: 700 }}>{q.jumlah_bendera} barang bertanda</div></div>
        {nilai && n && (
          <>
            <div data-nilai><div className="flab">Perkiraan modal kurang</div><div style={{ fontSize: 13, fontWeight: 700, color: "#b91c1c" }}>{rupiah(n.hpp_minus)}</div></div>
            <div data-nilai><div className="flab">Perkiraan modal lebih</div><div style={{ fontSize: 13, fontWeight: 700, color: "#15803d" }}>{rupiah(n.hpp_plus)}</div></div>
            <div data-nilai><div className="flab">Neto modal</div><div style={{ fontSize: 13, fontWeight: 700 }}>{rupiah(n.hpp_neto)}</div></div>
            <div data-nilai><div className="flab">Nilai jual neto</div><div style={{ fontSize: 13, fontWeight: 700 }}>{rupiah(n.jual_neto)}</div></div>
          </>
        )}
      </div>
      {nilai && (
        <div data-ket-nilai style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 8 }}>
          Nilai modal adalah PERKIRAAN pada saat laporan disimpan (aturan FIFO yang sama dengan penyesuaian stok), bukan pencatatan. Kolom nilai hanya terlihat oleh Owner, Finance, Admin, dan Admin Umum.
        </div>
      )}

      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ minWidth: nilai ? 980 : 720 }}>
          <thead>
            <tr>
              <th>Barang</th>
              <th style={{ textAlign: "right" }}>Sistem (saat kunci)</th>
              <th style={{ textAlign: "right" }}>Fisik</th>
              <th style={{ textAlign: "right" }}>Selisih</th>
              <th style={{ textAlign: "right" }}>Laku sejak kunci</th>
              <th style={{ textAlign: "right" }}>Masuk sejak kunci</th>
              <th style={{ textAlign: "right" }}>Stok saat simpan</th>
              {nilai && <th style={{ textAlign: "right" }}>Modal/sat</th>}
              {nilai && <th style={{ textAlign: "right" }}>Nilai modal</th>}
              {nilai && <th style={{ textAlign: "right" }}>Nilai jual</th>}
              <th>Catatan</th>
            </tr>
          </thead>
          <tbody>
            {baris.map((b) => (
              <tr key={b.item_id} data-baris={b.kode}>
                <td style={{ fontSize: 11.5 }}>{b.nama}<div style={{ fontSize: 10, color: "var(--tm)" }}>{b.kode} · {b.satuan ?? ""}</div></td>
                <td style={{ textAlign: "right" }}>{angka(b.qty_sistem)}</td>
                <td style={{ textAlign: "right" }}>{b.belum_dihitung ? "—" : angka(b.qty_fisik)}</td>
                <td style={{ textAlign: "right", fontWeight: 700, color: (b.selisih ?? 0) < 0 ? "#b91c1c" : (b.selisih ?? 0) > 0 ? "#15803d" : undefined }}>{b.belum_dihitung ? "—" : angka(b.selisih)}</td>
                <td style={{ textAlign: "right" }}>{angka(b.terjual_sejak_kunci)}</td>
                <td style={{ textAlign: "right" }}>{angka(b.masuk_sejak_kunci)}</td>
                <td style={{ textAlign: "right" }}>{angka(b.stok_saat_simpan)}</td>
                {nilai && <td style={{ textAlign: "right" }}>{b.belum_dihitung ? "—" : rupiah(b.hpp_satuan)}</td>}
                {nilai && <td style={{ textAlign: "right" }}>{b.belum_dihitung ? "—" : rupiah(b.nilai_hpp)}</td>}
                {nilai && <td style={{ textAlign: "right" }}>{b.belum_dihitung ? "—" : rupiah(b.nilai_jual)}</td>}
                <td style={{ fontSize: 10.5 }}>{b.bendera.map((x) => (
                  <span key={x} className="bge o" style={{ marginRight: 4 }}>{LABEL_BENDERA[x] ?? x}</span>
                ))}</td>
              </tr>
            ))}
            {baris.length === 0 && <tr><td colSpan={nilai ? 11 : 8} style={{ textAlign: "center", color: "var(--td)", padding: "16px 0", fontSize: 11 }}>Laporan tidak memuat barang.</td></tr>}
          </tbody>
        </table>
      </div>

      <div data-riwayat style={{ marginTop: 14 }}>
        <div className="flab" style={{ marginBottom: 4 }}>Riwayat revisi</div>
        <table className="tbl" style={{ minWidth: 520 }}>
          <thead><tr><th>Revisi</th><th>Waktu</th><th>Oleh</th><th>Keterangan</th><th /></tr></thead>
          <tbody>
            {[...daftar].sort((a, b) => b.nomor - a.nomor).map((r) => (
              <tr key={r.nomor} style={r.nomor === revisi.nomor ? { background: "#f0fdf4" } : undefined}>
                <td>{r.nomor}{r.nomor === laporan.revisi_terakhir ? " (terbaru)" : ""}</td>
                <td style={{ fontSize: 11 }}>{fmtWaktu(r.disimpan_at)}</td>
                <td style={{ fontSize: 11 }}>{r.disimpan_oleh_nama ?? "—"}</td>
                <td style={{ fontSize: 11 }}>{r.jenis === "simpan" ? "Disimpan pertama kali" : `Diubah Owner: ${r.alasan ?? ""}`}</td>
                <td>{r.nomor !== revisi.nomor && <Link href={`${basis}/${orderId}?revisi=${r.nomor}`} style={{ color: "var(--ac)", fontSize: 11 }}>Lihat</Link>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {bolehKelola && !batal && terbaru && <LaporanKelola orderId={orderId} laporanId={laporan.id} kembali={kembali} baris={baris.filter((b) => !b.belum_dihitung).map((b) => ({ item_id: b.item_id, kode: b.kode, nama: b.nama, satuan: b.satuan, qty_fisik: b.qty_fisik ?? 0 }))} />}
    </div>
  );
}
