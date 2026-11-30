// Kartu Dashboard "Ringkasan Transaksi & Pelanggan" (permintaan Andri, 29-30 Nov 2026). Hanya tampilan; angkanya dari
// lib/ringkasan-transaksi(-server). Tiap angka diberi satuan yang dihitungnya (per transaksi / per pemilik / per kedatangan)
// dan satuan tidak pernah dicampur dalam satu angka. Server component: filter = form GET biasa (tanpa JavaScript klien).
//
// Tata letak rapat (v2): satu baris Total gabungan, dua panel sejajar Petshop | Klinik (tinggi sama), lalu tabel per unit sejajar
// 5 teratas gabungan. Selisih ▲▼ hanya ditampilkan bila ada pembanding yang berarti (periode sebelumnya tidak kosong/nol);
// definisi panjang disimpan di <details> yang tertutup.
import Link from "next/link";
import type { KartuRingkasan } from "@/lib/ringkasan-transaksi-server";
import {
  BAGIAN_SEMUA, KANAL_SEMUA, LABEL_BAGIAN, LABEL_KANAL, LABEL_PERIODE, PERIODE, UNIT_BAGIAN, selisihPersen, turunan,
  type AngkaCakupan, type Bagian, type PelangganTeratas, type Ringkasan, type TurunanCakupan,
} from "@/lib/ringkasan-transaksi";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const rpOpsi = (n: number | null) => (n === null ? "—" : rp(n));
const bil = (n: number) => Math.round(n).toLocaleString("id-ID");
const desimal = (n: number | null) => (n === null ? "—" : n.toLocaleString("id-ID", { maximumFractionDigits: 1 }));
const persen = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

/** Selisih ▲▼ hanya bila bisa dibandingkan; tidak ada pembanding yang berarti = tidak ada elemen sama sekali (bukan "—"). */
function Selisih({ sekarang, sebelum, label }: { sekarang: number | null; sebelum: number | null | undefined; label: string }) {
  const s = selisihPersen(sekarang, sebelum ?? null);
  if (s === null) return null;
  const naik = s >= 0;
  return (
    <span data-selisih={naik ? "naik" : "turun"} title={`Dibanding ${label}`} style={{ fontSize: 10, fontWeight: 600, color: naik ? "#15803d" : "#b91c1c", whiteSpace: "nowrap" }}>
      {naik ? "▲" : "▼"} {Math.abs(Math.round(s * 10) / 10).toLocaleString("id-ID")}%
    </span>
  );
}

/** Satu angka dalam kotak kecil. `sub` (teks satu baris) hanya ditulis bila memang ada isinya. */
function Angka({ label, nilai, sub, selisih }: { label: string; nilai: string; sub?: string; selisih?: React.ReactNode }) {
  return (
    <div data-angka={label} style={{ minWidth: 0, border: ".5px solid var(--bd)", borderRadius: 6, padding: "4px 8px", background: "var(--sf1, #f8fafc)" }}>
      <div style={{ fontSize: 10, lineHeight: 1.25, color: "var(--tm)" }}>{label}</div>
      <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
        <span style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.3 }}>{nilai}</span>
        {selisih}
      </div>
      {sub ? <div data-satuan style={{ fontSize: 9.5, lineHeight: 1.25, color: "var(--td)" }}>{sub}</div> : null}
    </div>
  );
}

/** Satu baris kotak angka dengan satuannya sebagai keterangan satu baris di atasnya. */
function Baris({ judul, satuan, children }: { judul: string; satuan: string; children: React.ReactNode }) {
  return (
    <div data-kelompok={judul} style={{ minWidth: 0 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 5, margin: "0 0 3px" }}>
        <span style={{ fontSize: 10.5, fontWeight: 700 }}>{judul}</span>
        <span style={{ fontSize: 9.5, color: "var(--tm)" }}>{satuan}</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(112px, 100%), 1fr))", gap: 5 }}>{children}</div>
    </div>
  );
}

function Teratas({ daftar, kosong }: { daftar: PelangganTeratas[]; kosong: string }) {
  return (
    <div data-top-pelanggan>
      <div style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 2 }}>5 pelanggan teratas <span style={{ fontWeight: 400, color: "var(--tm)", fontSize: 9.5 }}>· per pemilik, total belanja</span></div>
      {daftar.length === 0 ? <div style={{ fontSize: 10.5, color: "var(--td)" }}>{kosong}</div> : daftar.map((p) => (
        <div key={p.customerId} style={{ display: "flex", gap: 8, padding: "1px 0", fontSize: 10.5, borderBottom: ".5px solid var(--bd)" }}>
          <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.nama} <span style={{ color: "var(--tm)", fontSize: 9.5 }}>· {bil(p.trx)} transaksi</span></span>
          <span style={{ fontWeight: 600, flexShrink: 0 }}>{rp(p.omzet)}</span>
        </div>
      ))}
    </div>
  );
}

type Banding = { a: AngkaCakupan; t: TurunanCakupan } | null;

/** Dua baris angka (transaksi, pelanggan) untuk satu bagian. */
function AngkaBagianView({ a, t, banding, label }: { a: AngkaCakupan; t: TurunanCakupan; banding: Banding; label: string }) {
  const sd = (x: number | null, y: number | null | undefined) => <Selisih sekarang={x} sebelum={y} label={label} />;
  return (
    <>
      <Baris judul="Transaksi" satuan="per invoice / struk">
        <Angka label="Jumlah transaksi" nilai={bil(a.trx)} selisih={sd(a.trx, banding?.a.trx)} />
        <Angka label="Omzet" nilai={rp(a.omzet)} sub="setelah retur" selisih={sd(a.omzet, banding?.a.omzet)} />
        <Angka label="Rata-rata nilai transaksi" nilai={rpOpsi(t.rataPerTrx)} selisih={sd(t.rataPerTrx, banding?.t.rataPerTrx)} />
        <Angka label="Transaksi tanpa pemilik / akun tampungan" nilai={bil(t.tampungan.trx)} sub={rp(t.tampungan.omzet)} />
      </Baris>
      <Baris judul="Pelanggan" satuan="per pemilik (bukan per hewan)">
        <Angka label="Pelanggan unik" nilai={bil(a.pelangganUnik)} selisih={sd(a.pelangganUnik, banding?.a.pelangganUnik)} />
        <Angka label="Pelanggan baru / lama" nilai={`${bil(a.pelangganBaru)} / ${bil(a.pelangganLama)}`} sub={`${persen(t.porsiBaru)} baru`} selisih={sd(a.pelangganBaru, banding?.a.pelangganBaru)} />
        <Angka label="Rata-rata belanja per pelanggan" nilai={rpOpsi(t.rataBelanjaPerPelanggan)} selisih={sd(t.rataBelanjaPerPelanggan, banding?.t.rataBelanjaPerPelanggan)} />
        <Angka label="Rata-rata transaksi per pelanggan" nilai={desimal(t.rataTrxPerPelanggan)} />
      </Baris>
    </>
  );
}

const panel: React.CSSProperties = { minWidth: 0, display: "flex", flexDirection: "column", gap: 6, border: ".5px solid var(--bd)", borderRadius: 8, padding: "7px 9px" };

function Judul({ judul, chip }: { judul: string; chip: string }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", gap: 6, flexWrap: "wrap" }}>
      <span style={{ fontSize: 12, fontWeight: 800 }}>{judul}</span>
      <span style={{ fontSize: 9.5, color: "var(--tm)", background: "var(--sf1, #f1f5f9)", borderRadius: 4, padding: "1px 5px" }}>{chip}</span>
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
    <div data-hari-ini style={{ fontSize: 11, color: "var(--tm)", display: "flex", gap: "2px 12px", flexWrap: "wrap" }}>
      <b style={{ color: "var(--tx)" }}>Hari ini</b>
      <span>{bil(r.trx)} transaksi</span>
      <span>omzet {rp(r.omzet)}</span>
      <span>rata-rata {rpOpsi(t.rataPerTrx)} per transaksi</span>
      <span>{bil(r.pelangganUnik)} pelanggan (pemilik; Petshop {bil(r.bagian.Petshop.pelangganUnik)} · Klinik {bil(r.bagian.Klinik.pelangganUnik)})</span>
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

  const { sekarang: r, utama, pembanding } = data;
  // Pembanding yang berarti = ada dan punya transaksi. Periode sebelumnya kosong/nol: tidak ada selisih sama sekali (tidak ada tanda "—").
  const sebelum = data.sebelum && data.sebelum.trx > 0 ? data.sebelum : null;
  const t = turunan(r);
  const tb = sebelum ? turunan(sebelum) : null;
  const lbl = pembanding.label;
  const cabangNama = data.cabang ? data.cabangPilihan.find((c) => c.id === data.cabang)?.name ?? "Cabang terpilih" : "Semua cabang";
  const kosong = r.trx === 0 && r.kunjunganHewan === 0;
  const sd = (a: number | null, b: number | null | undefined) => <Selisih sekarang={a} sebelum={b} label={lbl} />;
  const bandingBagian = (b: Bagian): Banding => (sebelum && tb ? { a: sebelum.bagian[b], t: tb.bagian[b] } : null);

  return (
    <div className="card" data-ringkasan-transaksi style={{ marginBottom: 13 }}>
      {kepala}
      <div data-ringkasan-keterangan style={{ fontSize: 10.5, color: "var(--tm)", margin: "-4px 0 7px", display: "flex", gap: "1px 10px", flexWrap: "wrap" }}>
        <span>{utama.label} ({utama.dari === utama.sampai ? utama.dari : `${utama.dari} s/d ${utama.sampai}`}) · {cabangNama}{sebelum ? ` · selisih ▲▼ dibanding ${lbl}` : ""}</span>
        <span data-satuan-ringkas>Satuan: transaksi = invoice/struk · pelanggan = pemilik · kedatangan = pemilik + cabang + hari</span>
      </div>

      {kosong ? (
        <div data-ringkasan-kosong style={{ fontSize: 11, color: "var(--td)", padding: "10px 0", textAlign: "center" }}>
          Belum ada transaksi pada periode dan cabang ini.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <section data-bagian="Total gabungan" aria-label="Total gabungan Petshop dan Klinik" style={{ ...panel, gap: 5 }}>
            <Judul judul="Total gabungan" chip="Petshop + Klinik" />
            <div data-total-grid style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(128px, 100%), 1fr))", gap: 5 }}>
              <Angka label="Jumlah transaksi" nilai={bil(r.trx)} sub="per invoice / struk" selisih={sd(r.trx, sebelum?.trx)} />
              <Angka label="Omzet" nilai={rp(r.omzet)} sub="setelah retur" selisih={sd(r.omzet, sebelum?.omzet)} />
              <Angka label="Rata-rata nilai transaksi" nilai={rpOpsi(t.rataPerTrx)} sub="omzet ÷ transaksi" selisih={sd(t.rataPerTrx, tb?.rataPerTrx)} />
              <Angka label="Pelanggan unik" nilai={bil(r.pelangganUnik)} sub={`per pemilik · ${bil(r.pelangganKeduanya)} di antaranya belanja di keduanya`} selisih={sd(r.pelangganUnik, sebelum?.pelangganUnik)} />
              <Angka label="Pelanggan baru / lama" nilai={`${bil(r.pelangganBaru)} / ${bil(r.pelangganLama)}`} sub={`${persen(t.porsiBaru)} baru`} selisih={sd(r.pelangganBaru, sebelum?.pelangganBaru)} />
              <Angka label="Rata-rata belanja per pelanggan" nilai={rpOpsi(t.rataBelanjaPerPelanggan)} sub="omzet pemilik ÷ pelanggan" selisih={sd(t.rataBelanjaPerPelanggan, tb?.rataBelanjaPerPelanggan)} />
              <Angka label="Rata-rata transaksi per pelanggan" nilai={desimal(t.rataTrxPerPelanggan)} sub="transaksi pemilik ÷ pelanggan" />
              <Angka label="Transaksi tanpa pemilik / akun tampungan" nilai={bil(t.tampungan.trx)} sub={rp(t.tampungan.omzet)} />
            </div>
            <div data-catatan-tampungan style={{ fontSize: 9.5, color: "var(--td)" }}>
              CS KAMO PUSAT dan struk tanpa pemilik, tidak dihitung pelanggan; transaksi dan omzetnya tetap masuk jumlah transaksi, omzet, dan per unit.
              Omzet {rp(r.omzet)} = pelanggan {rp(r.omzetBerpemilik)} + tampungan/tanpa pemilik {rp(t.tampungan.omzet)}.
            </div>
          </section>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(360px, 100%), 1fr))", gap: 8, alignItems: "stretch" }}>
            <section data-bagian="Petshop" aria-label="Petshop" style={panel}>
              <Judul judul={LABEL_BAGIAN.Petshop} chip="Kasir (POS) + Online + Grosir" />
              <AngkaBagianView a={r.bagian.Petshop} t={t.bagian.Petshop} banding={bandingBagian("Petshop")} label={lbl} />
              <Baris judul="Unit Petshop" satuan="per invoice / struk">
                {UNIT_BAGIAN.Petshop.map((k) => (
                  <Angka key={k} label={LABEL_KANAL[k]} nilai={bil(r.kanal[k].trx)} sub={rp(r.kanal[k].omzet)} />
                ))}
              </Baris>
              <div style={{ marginTop: "auto" }}><Teratas daftar={r.bagian.Petshop.top} kosong="Belum ada pelanggan berkartu di Petshop." /></div>
            </section>
            <section data-bagian="Klinik" aria-label="Klinik" style={panel}>
              <Judul judul={LABEL_BAGIAN.Klinik} chip="Invoice klinik (termasuk grooming klinik)" />
              <AngkaBagianView a={r.bagian.Klinik} t={t.bagian.Klinik} banding={bandingBagian("Klinik")} label={lbl} />
              <Baris judul="Kunjungan klinik" satuan="per kedatangan (pemilik + cabang + hari)">
                <Angka label="Kedatangan klinik" nilai={bil(r.kunjunganKlinik)} sub={`dari ${bil(r.kunjunganHewan)} kunjungan hewan`} selisih={sd(r.kunjunganKlinik, sebelum?.kunjunganKlinik)} />
                <Angka label="Rata-rata nilai per kedatangan" nilai={rpOpsi(t.nilaiPerKedatangan)} selisih={sd(t.nilaiPerKedatangan, tb?.nilaiPerKedatangan)} />
                <Angka label="Invoice per kedatangan" nilai={desimal(t.tagihanPerKedatangan)} />
                <Angka label="Kunjungan hewan" nilai={bil(r.kunjunganHewan)} sub="per hewan (pembanding)" />
              </Baris>
              <div style={{ marginTop: "auto" }}><Teratas daftar={r.bagian.Klinik.top} kosong="Belum ada pelanggan berkartu di Klinik." /></div>
            </section>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))", gap: 8, alignItems: "stretch" }}>
            <div data-per-unit style={panel}>
              <div style={{ fontSize: 10.5, fontWeight: 700 }}>Per unit <span style={{ fontWeight: 400, color: "var(--tm)", fontSize: 9.5 }}>· per invoice / struk</span></div>
              <table className="tbl" style={{ width: "100%" }}>
                <thead>
                  <tr>
                    <th style={{ fontSize: 10, padding: "2px 6px" }}>Unit</th>
                    <th style={{ textAlign: "right", fontSize: 10, padding: "2px 6px" }}>Transaksi</th>
                    <th style={{ textAlign: "right", fontSize: 10, padding: "2px 6px" }}>Omzet</th>
                    <th style={{ textAlign: "right", fontSize: 10, padding: "2px 6px" }}>Rata-rata</th>
                  </tr>
                </thead>
                <tbody>
                  {KANAL_SEMUA.map((k) => (
                    <tr key={k} data-unit={k}>
                      <td style={{ fontSize: 10.5, padding: "2px 6px" }}>{LABEL_KANAL[k]} <span style={{ color: "var(--td)", fontSize: 9 }}>({BAGIAN_SEMUA.find((b) => UNIT_BAGIAN[b].includes(k))})</span></td>
                      <td style={{ textAlign: "right", fontSize: 10.5, padding: "2px 6px" }}>{bil(r.kanal[k].trx)}</td>
                      <td style={{ textAlign: "right", fontSize: 10.5, padding: "2px 6px" }}>{rp(r.kanal[k].omzet)}</td>
                      <td style={{ textAlign: "right", fontSize: 10.5, padding: "2px 6px", fontWeight: 600 }}>{rpOpsi(t.rataPerTrxKanal[k])}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: "auto" }}>Klinik sudah termasuk grooming klinik. Grooming yang dijual lewat kasir masuk Kasir (POS).</div>
            </div>
            <div data-top-semua style={panel}>
              <Teratas daftar={r.top} kosong="Belum ada pelanggan berkartu." />
              <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: "auto" }}>Semua bagian, tanpa CS KAMO PUSAT dan transaksi tanpa pemilik.</div>
            </div>
          </div>
        </div>
      )}

      <div style={{ marginTop: 8, paddingTop: 6, borderTop: ".5px solid var(--bd)", display: "flex", flexDirection: "column", gap: 3 }}>
        {data.hariIni && <BarisHariIni r={data.hariIni} />}
        {!data.sebelum && <div style={{ fontSize: 10, color: "#b45309" }}>Pembanding ({lbl}) belum dapat dibaca; selisih tidak ditampilkan.</div>}
        <details data-definisi style={{ fontSize: 9.5, color: "var(--td)", lineHeight: 1.5 }}>
          <summary style={{ cursor: "pointer", fontSize: 10.5, color: "var(--tm)" }}>Definisi</summary>
          <p style={{ margin: "3px 0 0" }}>
            Definisi sama dengan laporan{" "}
            <Link href="/laporan/transaksi-cabang" style={{ color: "#2563eb" }}>Transaksi per Cabang</Link>,{" "}
            <Link href="/laporan/pelanggan-harian" style={{ color: "#2563eb" }}>Pelanggan per Hari</Link> dan{" "}
            <Link href="/laporan/akuisisi" style={{ color: "#2563eb" }}>Akuisisi</Link>: transaksi = satu invoice/struk (dua hewan satu pemilik = dua transaksi,
            satu pelanggan, satu kedatangan); pelanggan baru gabungan = belum pernah bertransaksi di cabang mana pun sebelum periode ini.
            Petshop = Kasir (POS) + Online + faktur Grosir; Klinik = invoice klinik. Pelanggan unik gabungan bukan penjumlahan Petshop + Klinik:
            pemilik yang belanja di keduanya dihitung satu. Pelanggan baru di Petshop/Klinik = belum pernah bertransaksi di bagian itu sebelum periode ini.
            Akun tampungan CS KAMO PUSAT (kartu awal-awal) dan transaksi tanpa pemilik tidak dihitung pelanggan, pelanggan baru/lama, rata-rata belanja, maupun 5 teratas,
            tetapi tetap masuk jumlah transaksi, omzet, dan per unit; kunjungan kliniknya dihitung satu per satu. Karena itu hitungan pelanggan di sini bisa lebih kecil
            daripada laporan di atas, yang masih memuat CS KAMO PUSAT. 5 pelanggan teratas memakai omzet yang sama (setelah retur), jadi bisa berbeda dari laporan
            Pelanggan Teratas yang hanya memuat invoice klinik lunas.
          </p>
        </details>
      </div>
    </div>
  );
}
