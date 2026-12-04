import { PetugasPicker, type KategoriPilihan } from "@/components/PetugasPicker";
import { labelPeran, type CalonPetugas, type PetugasInfo } from "@/lib/opname-petugas";
import { SecHeader } from "@/components/SecHeader";

/**
 * Panel "Petugas" pada detail SO (tampilan murni; data dan aksi dari halaman). Menampilkan petugas akun (aktif lebih dulu, yang dicabut abu-abu),
 * jumlah baris yang dikunci tiap orang beserta jam pertama/terakhir, status sakelar "wajib petugas", dan - hanya bila database mengizinkan
 * (boleh_atur) dan SO masih Terbuka - formulir tambah / cabut / sakelar. Teks bebas "Dikerjakan oleh" tidak dihapus; tampil di kartu perintah.
 */
type Aksi = (formData: FormData) => void | Promise<void>;
const fmtJam = (iso: string | null) => (iso ? new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

export function PetugasPanelView({
  info, orderId, terbuka, kembali, calon, kategori, tugaskan, cabut, atur, nomor = "03",
}: {
  info: PetugasInfo;
  orderId: string;
  terbuka: boolean;
  kembali: "pos" | "kasir";
  calon: CalonPetugas[];
  kategori: KategoriPilihan[];
  tugaskan: Aksi;
  cabut: Aksi;
  atur: Aksi;
  nomor?: string;
}) {
  const aktif = info.petugas.filter((p) => p.status === "aktif");
  const dicabut = info.petugas.filter((p) => p.status === "dicabut");
  const bolehUbah = info.boleh_atur && terbuka;
  const bolehSakelar = info.boleh_sakelar === true && terbuka;
  const riwayat = info.riwayat_sakelar ?? [];
  return (
    <div className="crm-sec" data-panel-petugas>
      <SecHeader num={nomor} title="PETUGAS SO"
        desc="Akun yang ditugaskan menghitung SO ini. Wajib petugas mati = siapa pun yang berhak menghitung boleh mengunci (hanya dicatat); menyala = hanya petugas yang ditugaskan (dan Owner)." />
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <span className={`bge ${info.wajib ? "g" : "b"}`} data-wajib-badge>{info.wajib ? "Wajib petugas: MENYALA" : "Wajib petugas: mati"}</span>
        {bolehSakelar && (
          <form action={atur} style={{ display: "inline" }}>
            <input type="hidden" name="order_id" value={orderId} />
            <input type="hidden" name="kembali" value={kembali} />
            <input type="hidden" name="wajib" value={info.wajib ? "0" : "1"} />
            <button type="submit" className="btn-def" style={{ padding: "3px 10px", fontSize: 10.5 }}>{info.wajib ? "Matikan" : "Nyalakan"}</button>
          </form>
        )}
      </div>
      {riwayat.length > 0 && (
        <div data-riwayat-sakelar style={{ fontSize: 10.5, color: "var(--td)", marginBottom: 8 }}>
          Riwayat sakelar:{" "}
          {riwayat.slice(0, 5).map((r, i) => (
            <span key={i}>{i > 0 ? " · " : ""}{fmtJam(r.at)} {r.oleh_nama ?? "Sistem / database"} {r.baru ? "menyalakan" : "mematikan"}</span>
          ))}
          {riwayat.length > 5 ? ` · +${riwayat.length - 5} lebih lama` : ""}
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ minWidth: 640 }}>
          <thead>
            <tr><th>Nama</th><th>Peran akun</th><th>Lingkup</th><th style={{ textAlign: "right" }}>Baris dikunci</th><th>Kunci pertama</th><th>Kunci terakhir</th><th>Ditugaskan oleh</th>{bolehUbah && <th />}</tr>
          </thead>
          <tbody>
            {aktif.map((p) => (
              <tr key={p.id} data-petugas-aktif>
                <td style={{ fontWeight: 500, fontSize: 11.5 }}>{p.nama}</td>
                <td style={{ fontSize: 11 }}>{labelPeran(p.peran_akun)}</td>
                <td style={{ fontSize: 11 }}>{p.kategori ? `Kategori: ${p.kategori}` : "Semua barang"}</td>
                <td style={{ textAlign: "right", fontSize: 11.5 }}>{p.baris_terkunci}</td>
                <td style={{ fontSize: 10.5 }}>{fmtJam(p.kunci_pertama)}</td>
                <td style={{ fontSize: 10.5 }}>{fmtJam(p.kunci_terakhir)}</td>
                <td style={{ fontSize: 10.5 }}>{p.ditugaskan_oleh_nama ?? "—"}</td>
                {bolehUbah && (
                  <td>
                    {p.boleh_cabut === false ? (
                      <span data-petugas-dilindungi style={{ fontSize: 10.5, color: "var(--td)" }}>Dipilih Owner/Admin: hanya mereka yang bisa mencabut</span>
                    ) : (
                    <form action={cabut} style={{ display: "flex", gap: 4 }}>
                      <input type="hidden" name="order_id" value={orderId} />
                      <input type="hidden" name="kembali" value={kembali} />
                      <input type="hidden" name="petugas_id" value={p.id} />
                      <input className="fi" name="alasan" placeholder="Alasan (opsional)" aria-label={`Alasan mencabut ${p.nama}`} style={{ width: 130, fontSize: 10.5 }} />
                      <button type="submit" className="btn-def" style={{ padding: "3px 8px", fontSize: 10.5 }}>Cabut</button>
                    </form>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {aktif.length === 0 && (
              <tr><td colSpan={bolehUbah ? 8 : 7} style={{ textAlign: "center", color: "var(--td)", padding: "14px 0", fontSize: 11 }}>Belum ada petugas akun. Kolom teks bebas &quot;Dikerjakan oleh&quot; (bila diisi) tetap berlaku.</td></tr>
            )}
            {dicabut.map((p) => (
              <tr key={p.id} data-petugas-dicabut style={{ color: "var(--td)", textDecoration: "line-through" }}>
                <td style={{ fontSize: 11 }}>{p.nama}</td>
                <td style={{ fontSize: 10.5 }}>{labelPeran(p.peran_akun)}</td>
                <td style={{ fontSize: 10.5 }}>{p.kategori ? `Kategori: ${p.kategori}` : "Semua barang"}</td>
                <td colSpan={bolehUbah ? 5 : 4} style={{ fontSize: 10.5 }}>dicabut {fmtJam(p.dicabut_at)}{p.dicabut_alasan ? ` · ${p.dicabut_alasan}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {bolehUbah && (
        <form action={tugaskan} style={{ marginTop: 10 }}>
          <input type="hidden" name="order_id" value={orderId} />
          <input type="hidden" name="kembali" value={kembali} />
          <PetugasPicker calon={calon} kategori={kategori} judul="Tambah petugas" tombol="Pilih petugas" />
          <button type="submit" className="btn-acc" style={{ marginTop: 6 }}>Simpan petugas</button>
        </form>
      )}
      {!info.boleh_atur && terbuka && (
        <div style={{ fontSize: 10.5, color: "var(--td)", marginTop: 6 }}>Menambah atau mencabut petugas hanya untuk Owner, Admin, Admin Umum, atau pembuat SO ini.</div>
      )}
      {info.boleh_atur && !info.boleh_sakelar && terbuka && (
        <div style={{ fontSize: 10.5, color: "var(--td)", marginTop: 6 }}>Menyalakan atau mematikan wajib petugas hanya untuk Owner, Admin, atau Admin Umum.</div>
      )}
    </div>
  );
}
