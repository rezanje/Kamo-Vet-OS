// Kartu Dashboard "Ringkasan Transaksi & Pelanggan" (permintaan Andri, 29 Nov 2026). Hanya tampilan; angkanya dari
// lib/ringkasan-transaksi(-server). Tiap angka diberi satuan yang dihitungnya (per transaksi / per pemilik / per kedatangan)
// dan satuan tidak pernah dicampur dalam satu angka. Server component: filter = form GET biasa (tanpa JavaScript klien).
import Link from "next/link";
import type { KartuRingkasan } from "@/lib/ringkasan-transaksi-server";
import {
  KANAL_SEMUA, LABEL_KANAL, LABEL_PERIODE, PERIODE, selisihPersen, turunan,
  type Ringkasan,
} from "@/lib/ringkasan-transaksi";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const rpOpsi = (n: number | null) => (n === null ? "—" : rp(n));
const bil = (n: number) => Math.round(n).toLocaleString("id-ID");
const desimal = (n: number | null) => (n === null ? "—" : n.toLocaleString("id-ID", { maximumFractionDigits: 1 }));
const persen = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

function Selisih({ sekarang, sebelum, label }: { sekarang: number | null; sebelum: number | null; label: string }) {
  const s = selisihPersen(sekarang, sebelum);
  if (s === null) return <span data-selisih="kosong" style={{ fontSize: 10, color: "var(--td)" }} title={`Belum bisa dibandingkan dengan ${label}`}>—</span>;
  const naik = s >= 0;
  return (
    <span data-selisih={naik ? "naik" : "turun"} title={`Dibanding ${label}`} style={{ fontSize: 10, fontWeight: 600, color: naik ? "#15803d" : "#b91c1c" }}>
      {naik ? "▲" : "▼"} {Math.abs(Math.round(s * 10) / 10).toLocaleString("id-ID")}%
    </span>
  );
}

/** Satu angka + satuannya (teks kecil) + selisih. `satuan` selalu diisi: itulah inti kartu ini. */
function Angka({ label, nilai, satuan, selisih, tebal = true }: {
  label: string; nilai: string; satuan: string; selisih?: React.ReactNode; tebal?: boolean;
}) {
  return (
    <div data-angka={label} style={{ minWidth: 0 }}>
      <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: tebal ? 17 : 14, fontWeight: 800, lineHeight: 1.25 }}>{nilai}</span>
        {selisih}
      </div>
      <div data-satuan style={{ fontSize: 9.5, color: "var(--td)" }}>{satuan}</div>
    </div>
  );
}

function Kelompok({ judul, satuan, children }: { judul: string; satuan: string; children: React.ReactNode }) {
  return (
    <div data-kelompok={judul} style={{ minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 6, paddingBottom: 4, borderBottom: ".5px solid var(--bd)" }}>
        <span style={{ fontSize: 11, fontWeight: 700 }}>{judul}</span>
        <span style={{ fontSize: 9.5, color: "var(--tm)", background: "var(--sf1, #f1f5f9)", borderRadius: 4, padding: "1px 5px" }}>{satuan}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(105px, 100%), 1fr))", gap: "7px 10px" }}>{children}</div>
    </div>
  );
}

function Filter({ data, sudut }: { data: NonNullable<KartuRingkasan>; sudut: string }) {
  return (
    <form method="get" action="/" data-ringkasan-filter style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
      <input type="hidden" name="sudut" value={sudut} />
      <label style={{ fontSize: 10.5, color: "var(--tm)" }} htmlFor="rp-periode">Periode</label>
      <select id="rp-periode" name="rp" className="fi" defaultValue={data.periode} style={{ padding: "3px 6px", fontSize: 11, width: "auto" }}>
        {PERIODE.map((p) => <option key={p} value={p}>{LABEL_PERIODE[p]}</option>)}
      </select>
      <label style={{ fontSize: 10.5, color: "var(--tm)" }} htmlFor="rp-cabang">Cabang</label>
      <select id="rp-cabang" name="rc" className="fi" defaultValue={data.cabang} style={{ padding: "3px 6px", fontSize: 11, width: "auto", maxWidth: 190 }}>
        <option value="">Semua cabang</option>
        {data.cabangPilihan.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button type="submit" className="btn-def" style={{ padding: "3px 10px", fontSize: 11 }}>Terapkan</button>
    </form>
  );
}

function BarisHariIni({ r }: { r: Ringkasan }) {
  const t = turunan(r);
  return (
    <div data-hari-ini style={{ fontSize: 11, color: "var(--tm)", display: "flex", gap: 12, flexWrap: "wrap" }}>
      <b style={{ color: "var(--tx)" }}>Hari ini</b>
      <span>{bil(r.trx)} transaksi</span>
      <span>omzet {rp(r.omzet)}</span>
      <span>rata-rata {rpOpsi(t.rataPerTrx)} per transaksi</span>
      <span>{bil(r.pelangganUnik)} pelanggan (pemilik)</span>
      <span>{bil(r.kunjunganKlinik)} kedatangan klinik</span>
    </div>
  );
}

export function KartuRingkasanTransaksi({ data, sudut = "keuangan" }: { data: KartuRingkasan; sudut?: string }) {
  if (!data) return null;
  const kepala = (
    <div className="card-hd" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
      <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <i className="ti ti-report-analytics" style={{ color: "var(--acc)" }} /> Ringkasan Transaksi &amp; Pelanggan
      </span>
      <Filter data={data} sudut={sudut} />
    </div>
  );
  if (data.galat !== undefined) {
    return (
      <div className="card" role="alert" data-ringkasan-transaksi-galat style={{ marginBottom: 13 }}>
        {kepala}
        <p style={{ fontSize: 11.5, margin: 0, color: "var(--tm)" }}>{data.galat}</p>
      </div>
    );
  }

  const { sekarang: r, sebelum, utama, pembanding } = data;
  const t = turunan(r);
  const tb = sebelum ? turunan(sebelum) : null;
  const lbl = pembanding.label;
  const cabangNama = data.cabang ? data.cabangPilihan.find((c) => c.id === data.cabang)?.name ?? "Cabang terpilih" : "Semua cabang";
  const kosong = r.trx === 0 && r.kunjunganHewan === 0;
  const sd = (a: number | null, b: number | null | undefined) => <Selisih sekarang={a} sebelum={b ?? null} label={lbl} />;

  return (
    <div className="card" data-ringkasan-transaksi style={{ marginBottom: 13 }}>
      {kepala}
      <div style={{ fontSize: 10.5, color: "var(--tm)", margin: "-4px 0 8px" }}>
        {utama.label} ({utama.dari === utama.sampai ? utama.dari : `${utama.dari} s/d ${utama.sampai}`}) · {cabangNama} · selisih ▲▼ dibanding {lbl}
      </div>

      {kosong ? (
        <div data-ringkasan-kosong style={{ fontSize: 11, color: "var(--td)", padding: "14px 0", textAlign: "center" }}>
          Belum ada transaksi pada periode dan cabang ini.
        </div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(240px, 100%), 1fr))", gap: 14 }}>
            <Kelompok judul="Transaksi" satuan="per invoice / struk">
              <Angka label="Jumlah transaksi" nilai={bil(r.trx)} satuan="invoice + struk (batal tidak dihitung)" selisih={sd(r.trx, sebelum?.trx)} />
              <Angka label="Rata-rata nilai transaksi" nilai={rpOpsi(t.rataPerTrx)} satuan="omzet ÷ jumlah transaksi" selisih={sd(t.rataPerTrx, tb?.rataPerTrx)} />
              <Angka label="Omzet" nilai={rp(r.omzet)} satuan="setelah retur" selisih={sd(r.omzet, sebelum?.omzet)} tebal={false} />
              <Angka label="Transaksi tanpa pemilik" nilai={bil(r.trxTanpaPemilik)} satuan={`per struk · ${rp(r.omzetTanpaPemilik)} · tidak dihitung pelanggan`} tebal={false} />
            </Kelompok>

            <Kelompok judul="Pelanggan" satuan="per pemilik (bukan per hewan)">
              <Angka label="Pelanggan unik" nilai={bil(r.pelangganUnik)} satuan="pemilik berbeda yang bertransaksi" selisih={sd(r.pelangganUnik, sebelum?.pelangganUnik)} />
              <Angka label="Rata-rata belanja per pelanggan" nilai={rpOpsi(t.rataBelanjaPerPelanggan)} satuan="omzet pemilik ÷ pelanggan unik" selisih={sd(t.rataBelanjaPerPelanggan, tb?.rataBelanjaPerPelanggan)} />
              <Angka label="Pelanggan baru" nilai={bil(r.pelangganBaru)} satuan={`pemilik · ${persen(t.porsiBaru)} dari pelanggan unik`} selisih={sd(r.pelangganBaru, sebelum?.pelangganBaru)} tebal={false} />
              <Angka label="Pelanggan lama" nilai={bil(r.pelangganLama)} satuan="pemilik yang sudah pernah bertransaksi" selisih={sd(r.pelangganLama, sebelum?.pelangganLama)} tebal={false} />
              <Angka label="Rata-rata transaksi per pelanggan" nilai={desimal(t.rataTrxPerPelanggan)} satuan="transaksi berpemilik ÷ pelanggan unik" tebal={false} />
            </Kelompok>

            <Kelompok judul="Kunjungan klinik" satuan="per kedatangan (pemilik + cabang + hari)">
              <Angka label="Kedatangan klinik" nilai={bil(r.kunjunganKlinik)} satuan={`dari ${bil(r.kunjunganHewan)} kunjungan hewan`} selisih={sd(r.kunjunganKlinik, sebelum?.kunjunganKlinik)} />
              <Angka label="Rata-rata nilai per kedatangan" nilai={rpOpsi(t.nilaiPerKedatangan)} satuan="omzet klinik ÷ kedatangan" selisih={sd(t.nilaiPerKedatangan, tb?.nilaiPerKedatangan)} />
              <Angka label="Invoice per kedatangan" nilai={desimal(t.tagihanPerKedatangan)} satuan="invoice klinik ÷ kedatangan" tebal={false} />
              <Angka label="Kunjungan hewan" nilai={bil(r.kunjunganHewan)} satuan="per hewan (pembanding, bukan kedatangan)" tebal={false} />
            </Kelompok>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(300px, 100%), 1fr))", gap: 14, marginTop: 12 }}>
            <div data-per-unit style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 4 }}>Per unit <span style={{ fontWeight: 400, color: "var(--tm)", fontSize: 9.5 }}>· per invoice / struk</span></div>
              <table className="tbl" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th style={{ fontSize: 10 }}>Unit</th>
                    <th style={{ textAlign: "right", fontSize: 10 }}>Transaksi</th>
                    <th style={{ textAlign: "right", fontSize: 10 }}>Omzet</th>
                    <th style={{ textAlign: "right", fontSize: 10 }}>Rata-rata</th>
                  </tr>
                </thead>
                <tbody>
                  {KANAL_SEMUA.map((k) => (
                    <tr key={k} data-unit={k}>
                      <td style={{ fontSize: 11 }}>{LABEL_KANAL[k]}</td>
                      <td style={{ textAlign: "right", fontSize: 11 }}>{bil(r.kanal[k].trx)}</td>
                      <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.kanal[k].omzet)}</td>
                      <td style={{ textAlign: "right", fontSize: 11, fontWeight: 600 }}>{rpOpsi(t.rataPerTrxKanal[k])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 3 }}>Klinik sudah termasuk grooming klinik. Grooming yang dijual lewat kasir masuk Kasir (POS).</div>
            </div>

            <div data-top-pelanggan style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 4 }}>5 pelanggan teratas <span style={{ fontWeight: 400, color: "var(--tm)", fontSize: 9.5 }}>· per pemilik, total belanja</span></div>
              {r.top.length === 0 ? <div style={{ fontSize: 11, color: "var(--td)" }}>Belum ada pelanggan berkartu.</div> : r.top.map((p) => (
                <div key={p.customerId} style={{ display: "flex", gap: 8, padding: "3px 0", fontSize: 11, borderBottom: ".5px solid var(--bd)" }}>
                  <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.nama} <span style={{ color: "var(--tm)", fontSize: 10 }}>· {bil(p.trx)} transaksi</span></span>
                  <span style={{ fontWeight: 600, flexShrink: 0 }}>{rp(p.omzet)}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <div style={{ marginTop: 10, paddingTop: 8, borderTop: ".5px solid var(--bd)", display: "flex", flexDirection: "column", gap: 3 }}>
        {data.hariIni && <BarisHariIni r={data.hariIni} />}
        {!sebelum && <div style={{ fontSize: 10, color: "#b45309" }}>Pembanding ({lbl}) belum dapat dibaca; selisih tidak ditampilkan.</div>}
        <div style={{ fontSize: 9.5, color: "var(--td)", lineHeight: 1.5 }}>
          Definisi sama dengan laporan{" "}
          <Link href="/laporan/transaksi-cabang" style={{ color: "#2563eb" }}>Transaksi per Cabang</Link>,{" "}
          <Link href="/laporan/pelanggan-harian" style={{ color: "#2563eb" }}>Pelanggan per Hari</Link> dan{" "}
          <Link href="/laporan/akuisisi" style={{ color: "#2563eb" }}>Akuisisi</Link>: transaksi = satu invoice/struk (dua hewan satu pemilik = dua transaksi,
          satu pelanggan, satu kedatangan); pelanggan baru = belum pernah bertransaksi di cabang mana pun sebelum periode ini.
          5 pelanggan teratas memakai omzet yang sama (setelah retur), jadi bisa berbeda dari laporan Pelanggan Teratas yang hanya memuat invoice klinik lunas.
        </div>
      </div>
    </div>
  );
}
