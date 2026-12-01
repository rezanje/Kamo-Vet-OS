// Dashboard Marketing tahap 1 (permintaan Andri, 1 Des 2026): tampilan saja; angka dari lib/marketing-dashboard(-server).
// Server component: filter = form GET biasa / tautan (tanpa JavaScript klien, kecuali tombol Unduh Excel). Blok: Perlu follow up,
// Efektivitas promo & voucher, Pelanggan, Produk & layanan terlaris, Hasil Follow Up (HasilFollowUp.tsx).
import Link from "next/link";
import { KartuFollowUpDashboard } from "./KartuFollowUp";
import { HasilFollowUpBlok } from "./HasilFollowUp";
import { TombolUnduhMarketing } from "./TombolUnduhMarketing";
import { Galat, KepalaBlok, Pilihan, Selisih, catatan, td, tdNama, th } from "./MarketingUi";
import type { KartuMarketing } from "@/lib/marketing-followup-server";
import type { DashboardMarketing as Data, Muat } from "@/lib/marketing-dashboard-server";
import {
  AMBANG_TIDUR, BAGIAN_TERLARIS, JENIS_PROMO, LABEL_JENIS_PROMO, bilangan, persenTeks, retensiPelanggan, rupiahOpsi, tautanDashboard, tautanFollowUp, tautanUnduh,
  type BagianTerlaris, type BarisPromo, type BarisTerlaris, type BlokPromo, type FilterMarketing, type Pelanggan, type Promo, type RinciBlok, type Terlaris,
} from "@/lib/marketing-dashboard";
import { LABEL_PERIODE, PERIODE } from "@/lib/ringkasan-transaksi";

const sel: React.CSSProperties = { padding: "3px 6px", fontSize: 11, width: "auto" };

function Filter({ data }: { data: Data }) {
  return (
    <form method="get" action="/" data-marketing-filter className="card" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", padding: "7px 10px", marginBottom: 11 }}>
      <input type="hidden" name="sudut" value="marketing" />
      <label style={{ fontSize: 10.5, color: "var(--tm)" }} htmlFor="mk-periode">Periode</label>
      <select id="mk-periode" name="rp" className="fi" defaultValue={data.filter.periode} style={sel}>
        {PERIODE.map((p) => <option key={p} value={p}>{LABEL_PERIODE[p]}</option>)}
      </select>
      <label style={{ fontSize: 10.5, color: "var(--tm)" }} htmlFor="mk-cabang">Cabang</label>
      <select id="mk-cabang" name="rc" className="fi" defaultValue={data.filter.cabang} style={{ ...sel, maxWidth: 190 }}>
        <option value="">Semua cabang</option>
        {data.cabangPilihan.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      {data.filter.tidur !== 90 && <input type="hidden" name="tidur" value={data.filter.tidur} />}
      {data.filter.hari !== 14 && <input type="hidden" name="n" value={data.filter.hari} />}
      <button type="submit" className="btn-def" style={{ padding: "3px 10px", fontSize: 11 }}>Terapkan</button>
      <span style={{ fontSize: 10, color: "var(--tm)" }}>
        {data.utama.label}: {data.utama.dari === data.utama.sampai ? data.utama.dari : `${data.utama.dari} s/d ${data.utama.sampai}`} · pembanding: {data.pembanding.label}
      </span>
    </form>
  );
}

const WARNA_STATUS: Record<string, string> = { aktif: "#15803d", terjadwal: "#2563eb", kadaluarsa: "#b45309", nonaktif: "var(--td)", terhapus: "#b91c1c" };

// ───────────── Efektivitas promo & voucher ─────────────
function TabelPromo({ judul, blok, uang, sebelum, labelBanding, penuh }: { judul: string; blok: BlokPromo; uang: boolean; sebelum: BlokPromo | null; labelBanding: string; penuh: boolean }) {
  return (
    <div data-blok-promo={judul} style={{ marginBottom: 10 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "baseline", flexWrap: "wrap", margin: "2px 0 3px" }}>
        <b style={{ fontSize: 11.5 }}>{judul}</b>
        <span style={{ fontSize: 10.5, color: "var(--tm)" }}>
          {bilangan(blok.jumlah)} {judul.toLowerCase()} terpakai · {bilangan(blok.dipakai)} dokumen <Selisih sekarang={blok.dipakai} sebelum={sebelum?.dipakai} label={labelBanding} />
          {uang && <> · omzet {rupiahOpsi(blok.omzet)} <Selisih sekarang={blok.omzet} sebelum={sebelum?.omzet} label={labelBanding} /> · potongan {rupiahOpsi(blok.diskon)}</>}
        </span>
      </div>
      {blok.baris.length === 0 ? <div style={{ fontSize: 10.5, color: "var(--td)", padding: "4px 0" }}>Belum ada pemakaian pada periode ini.</div> : (
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ width: "100%", minWidth: uang ? 560 : 360 }}>
            <thead>
              <tr>
                <th style={{ ...th, textAlign: "left" }}>{judul}</th><th style={th}>Status</th><th style={th}>Kali dipakai</th>
                {uang && <><th style={th}>Omzet dokumen</th><th style={th}>Potongan</th><th style={th}>Rata-rata nilai</th></>}
              </tr>
            </thead>
            <tbody>
              {blok.baris.map((b: BarisPromo) => (
                <tr key={b.kunci}>
                  <td style={tdNama}>{b.nama}</td>
                  <td style={{ ...td, color: WARNA_STATUS[b.status] ?? "var(--tm)", fontWeight: 600 }}>{b.status}</td>
                  <td style={{ ...td, fontWeight: 700 }}>{bilangan(b.dipakai)}</td>
                  {uang && <><td style={td}>{rupiahOpsi(b.omzet)}</td><td style={td}>{rupiahOpsi(b.diskon)}</td><td style={td}>{rupiahOpsi(b.rata)}</td></>}
                </tr>
              ))}
              <tr style={{ background: "var(--sf1, #f8fafc)" }} data-baris-total>
                <td style={{ ...tdNama, fontWeight: 700 }}>Total {penuh ? "(semua)" : `(top ${blok.baris.length} dari ${bilangan(blok.jumlah)})`}</td><td style={td} />
                <td style={{ ...td, fontWeight: 700 }}>{bilangan(blok.dipakai)}</td>
                {uang && <><td style={{ ...td, fontWeight: 700 }}>{rupiahOpsi(blok.omzet)}</td><td style={{ ...td, fontWeight: 700 }}>{rupiahOpsi(blok.diskon)}</td><td style={{ ...td, fontWeight: 700 }}>{rupiahOpsi(blok.rata)}</td></>}
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function BlokPromoView({ m, f, data }: { m: Muat<Promo>; f: FilterMarketing; data: Data }) {
  if (m.galat !== undefined) return <Galat judul="Efektivitas promo & voucher" pesan={m.galat} />;
  const p = m.sekarang;
  const uang = p.lihatOmzet;
  const penuh = f.rinci === "promo" || f.rinci === "voucher" || f.rinci === "kampanye";
  return (
    <div className="card" data-blok="promo" style={{ marginBottom: 13 }}>
      <KepalaBlok ikon="ti-discount-2" warna="#d97706" judul="Efektivitas promo & voucher"
        kanan={<TombolUnduhMarketing blok="promo" href={tautanUnduh("promo", f)} />} />
      <div style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 6 }}>
        {bilangan(p.dokumen)} dokumen kasir + klinik pada periode · {bilangan(p.aktifTanpaPakai.promo)} promo aktif dan {bilangan(p.aktifTanpaPakai.voucher)} voucher aktif belum terpakai sama sekali.
      </div>
      {JENIS_PROMO.map((j) => (
        <TabelPromo key={j} judul={LABEL_JENIS_PROMO[j]} blok={p.blok[j]} uang={uang} sebelum={m.sebelum ? m.sebelum.blok[j] : null} labelBanding={data.pembanding.label}
          penuh={penuh} />
      ))}
      <p style={catatan}>
        Kali dipakai = jumlah struk kasir selesai + invoice klinik tidak batal yang memakainya (satu dokumen dihitung sekali per promo). Omzet = total dokumen setelah retur/refund; potongan promo
        = potongan per baris yang tercatat; potongan voucher/kampanye = diskon dokumen di luar diskon baris (batas atas, menyatu dengan diskon manual).{" "}
        {!penuh && <Link href={tautanDashboard(f, { rinci: "promo" })} data-rinci="promo">Lihat semua (sampai 200 baris)</Link>}
        {penuh && <Link href={tautanDashboard(f, { rinci: null })}>Tutup rincian</Link>}
      </p>
    </div>
  );
}

// ───────────── Pelanggan ─────────────
const WARNA_BAR = "#2563eb";

export function TrenBar({ tren, mingguan, uang }: { tren: Pelanggan["tren"]; mingguan: boolean; uang: boolean }) {
  const maks = Math.max(1, ...tren.map((t) => t.aktif));
  const lebar = 600, tinggi = 110, n = Math.max(1, tren.length), g = lebar / n;
  const judul = `Pelanggan aktif per ${mingguan ? "minggu" : "hari"}, ${tren.length} ${mingguan ? "minggu" : "hari"}; tertinggi ${maks}`;
  return (
    <div data-tren>
      <svg role="img" aria-label={judul} viewBox={`0 0 ${lebar} ${tinggi + 16}`} style={{ width: "100%", height: "auto", maxHeight: 150 }}>
        <title>{judul}</title>
        {tren.map((t, i) => {
          const h = (t.aktif / maks) * tinggi, hb = (Math.min(t.baru, t.aktif) / maks) * tinggi;
          return (
            <g key={t.t}>
              <title>{`${t.t}: ${t.aktif} aktif, ${t.baru} baru, ${t.trx} transaksi`}</title>
              <rect x={i * g + g * 0.12} y={tinggi - h} width={Math.max(1, g * 0.76)} height={h} fill={WARNA_BAR} opacity={0.35} />
              <rect x={i * g + g * 0.12} y={tinggi - hb} width={Math.max(1, g * 0.76)} height={hb} fill={WARNA_BAR} />
            </g>
          );
        })}
        <text x={0} y={tinggi + 12} style={{ fontSize: 9, fill: "var(--tm)" }}>{tren[0]?.t.slice(5) ?? ""}</text>
        <text x={lebar} y={tinggi + 12} textAnchor="end" style={{ fontSize: 9, fill: "var(--tm)" }}>{tren[tren.length - 1]?.t.slice(5) ?? ""}</text>
      </svg>
      <div style={{ fontSize: 9.5, color: "var(--tm)" }}>
        <span style={{ display: "inline-block", width: 8, height: 8, background: WARNA_BAR, opacity: 0.35, marginRight: 4 }} />pelanggan aktif
        <span style={{ display: "inline-block", width: 8, height: 8, background: WARNA_BAR, margin: "0 4px 0 10px" }} />di antaranya baru · per {mingguan ? "minggu (mulai Senin)" : "hari"}
      </div>
      <details style={{ marginTop: 4 }}>
        <summary style={{ fontSize: 10.5, cursor: "pointer", color: "var(--tm)" }}>Lihat angka per {mingguan ? "minggu" : "hari"}</summary>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 300 }}>
            <thead><tr><th style={{ ...th, textAlign: "left" }}>{mingguan ? "Minggu mulai" : "Tanggal"}</th><th style={th}>Aktif</th><th style={th}>Baru</th><th style={th}>Transaksi</th>{uang && <th style={th}>Omzet</th>}</tr></thead>
            <tbody>{tren.map((t) => (
              <tr key={t.t}><td style={tdNama}>{t.t}</td><td style={td}>{bilangan(t.aktif)}</td><td style={td}>{bilangan(t.baru)}</td><td style={td}>{bilangan(t.trx)}</td>{uang && <td style={td}>{rupiahOpsi(t.omzet)}</td>}</tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

function Angka({ label, nilai, sub, selisih, href, id }: { label: string; nilai: string; sub?: string; selisih?: React.ReactNode; href?: string; id: string }) {
  const isi = (
    <>
      <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{label}</div>
      <div style={{ display: "flex", gap: 5, alignItems: "baseline" }}><span style={{ fontSize: nilai.length > 12 ? 15 : 18, fontWeight: 800 }}>{nilai}</span>{selisih}</div>
      {sub ? <div style={{ fontSize: 9.5, color: "var(--td)" }}>{sub}</div> : null}
    </>
  );
  const gaya: React.CSSProperties = { display: "block", textDecoration: "none", color: "inherit", border: ".5px solid var(--bd)", borderRadius: 8, padding: "6px 9px", minWidth: 0 };
  return href ? <Link href={href} data-angka={id} style={gaya}>{isi}</Link> : <div data-angka={id} style={gaya}>{isi}</div>;
}

const KOLOM_RINCI = "Nama";

function RinciPelanggan({ p, uang, f }: { p: Pelanggan; uang: boolean; f: FilterMarketing }) {
  return (
    <div data-rinci-pelanggan={p.detailJenis} style={{ marginTop: 8 }}>
      <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>
        Rincian {p.detailJenis}: {bilangan(p.detailTotal)} pelanggan{p.detailTotal > p.detail.length ? ` (${p.detail.length} pertama; unduh Excel untuk semuanya)` : ""}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ width: "100%", minWidth: 480 }}>
          <thead><tr><th style={{ ...th, textAlign: "left" }}>{KOLOM_RINCI}</th><th style={th}>Transaksi</th>{uang && <th style={th}>Omzet</th>}<th style={th}>Pertama</th><th style={th}>Terakhir</th><th style={th}>Hari diam</th><th style={{ ...th, textAlign: "left" }}>Cabang pertama</th></tr></thead>
          <tbody>{p.detail.map((r) => (
            <tr key={r.customerId}>
              <td style={tdNama}>{r.nama}</td><td style={td}>{bilangan(r.trx)}</td>{uang && <td style={td}>{rupiahOpsi(r.omzet)}</td>}
              <td style={td}>{r.pertama ?? "—"}</td><td style={td}>{r.terakhir ?? "—"}</td><td style={td}>{bilangan(r.hariDiam)}</td><td style={tdNama}>{r.cabang ?? "—"}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p style={catatan}>
        <Link href={tautanDashboard(f, { rinci: null })}>Tutup rincian</Link>
        {p.detailJenis === "tidur" && <> · Nomor HP dan pesan WhatsApp ada di <Link href={tautanFollowUp("lama", { hari: f.tidur, cabang: f.cabang })}>CRM › Follow Up (Lama tidak balik)</Link>.</>}
      </p>
    </div>
  );
}

function BlokPelangganView({ m, f, data }: { m: Muat<Pelanggan>; f: FilterMarketing; data: Data }) {
  if (m.galat !== undefined) return <Galat judul="Pelanggan" pesan={m.galat} />;
  const p = m.sekarang, b = m.sebelum;
  const uang = p.lihatOmzet;
  const r = retensiPelanggan(p);
  const lbl = data.pembanding.label;
  const sd = (x: number | null, y: number | null | undefined) => <Selisih sekarang={x} sebelum={y} label={lbl} />;
  const rb = (k: RinciBlok) => tautanDashboard(f, { rinci: f.rinci === k ? null : k });
  return (
    <div className="card" data-blok="pelanggan" style={{ marginBottom: 13 }}>
      <KepalaBlok ikon="ti-users" warna="#2563eb" judul="Pelanggan" kanan={<TombolUnduhMarketing blok="pelanggan" href={tautanUnduh("pelanggan", f)} />} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(135px, 1fr))", gap: 7 }}>
        <Angka id="aktif" label="Aktif" nilai={bilangan(p.aktif)} sub="bertransaksi di periode · per pemilik" selisih={sd(p.aktif, b?.aktif)} href={rb("aktif")} />
        <Angka id="baru" label="Baru" nilai={bilangan(p.baru)} sub="transaksi pertama di periode" selisih={sd(p.baru, b?.baru)} href={rb("baru")} />
        <Angka id="lama" label="Lama (repeat)" nilai={bilangan(p.lama)} sub={`${persenTeks(r.porsiLama)} dari aktif; ${bilangan(p.repeat)} datang ≥ 2 hari`} selisih={sd(p.lama, b?.lama)} href={rb("lama")} />
        <Angka id="tidur" label={`Tidur > ${p.tidurHari} hari`} nilai={bilangan(p.tidur)} sub="terakhir transaksi sudah lama" href={rb("tidur")} />
        <Angka id="retensi" label="Retensi" nilai={persenTeks(r.kembaliDariLalu)} sub={`${bilangan(p.periodeLalu.kembali)} dari ${bilangan(p.periodeLalu.aktif)} pelanggan ${data.pembanding.label} kembali`} />
        {uang && <Angka id="omzet" label="Omzet pelanggan" nilai={rupiahOpsi(p.omzet)} sub={`${bilangan(p.trx)} transaksi`} selisih={sd(p.omzet, b?.omzet)} />}
      </div>
      <div style={{ margin: "8px 0 4px", display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <Pilihan label="Tidur lebih dari" aktif={String(p.tidurHari)} daftar={AMBANG_TIDUR.map((h) => ({ id: String(h), label: `${h} hari`, href: tautanDashboard(f, { tidur: h }) }))} />
        <Link href={tautanFollowUp("lama", { hari: f.tidur, cabang: f.cabang })} data-ke-followup style={{ fontSize: 10.5 }}>Buka daftar kerja Follow Up (lama tidak balik) →</Link>
      </div>
      <TrenBar tren={p.tren} mingguan={p.trenMingguan} uang={uang} />
      {p.detailJenis && <RinciPelanggan p={p} uang={uang} f={f} />}
      <p style={catatan}>
        Definisi sama dengan Ringkasan Dashboard, Akuisisi, dan Retensi: satuan = PEMILIK (bukan hewan); dokumen = struk kasir/online selesai + invoice klinik tidak batal + faktur grosir; akun tampungan
        CS KAMO PUSAT tidak dihitung. Baru = transaksi pertamanya jatuh di periode; Tidur = terakhir bertransaksi lebih dari {p.tidurHari} hari sebelum {p.acuan} (cabang = cabang transaksi pertama, seperti laporan Retensi);
        Retensi = pelanggan {data.pembanding.label} yang bertransaksi lagi di periode ini. Riwayat transaksi rinci tercatat sejak 1 Nov 2026, jadi angka Lama/Tidur masih kecil dan membesar seiring waktu.
      </p>
    </div>
  );
}

// ───────────── Produk & layanan terlaris ─────────────
function BlokTerlarisView({ t, f, uang }: { t: { galat: string } | { galat?: undefined; sekarang: Terlaris }; f: FilterMarketing; uang: boolean }) {
  if (t.galat !== undefined) return <Galat judul="Produk & layanan terlaris" pesan={t.galat} />;
  const h = t.sekarang.hasil[f.bagian];
  const urut = uang ? f.urut : "qty";
  const baris: BarisTerlaris[] = urut === "omzet" ? h.perOmzet : h.perQty;
  const puncak = Math.max(1, ...baris.map((b) => (urut === "omzet" ? b.omzet ?? 0 : b.qty)));
  return (
    <div className="card" data-blok="terlaris" style={{ marginBottom: 13 }}>
      <KepalaBlok ikon="ti-flame" warna="var(--acc)" judul="Produk & layanan terlaris" kanan={<TombolUnduhMarketing blok="terlaris" href={tautanUnduh("terlaris", f)} />} />
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 6 }}>
        <Pilihan label="Bagian" aktif={f.bagian} daftar={BAGIAN_TERLARIS.map((b: BagianTerlaris) => ({ id: b, label: b === "semua" ? "Semua" : b, href: tautanDashboard(f, { bagian: b }) }))} />
        {uang && <Pilihan label="Urut" aktif={urut} daftar={[{ id: "qty", label: "Jumlah", href: tautanDashboard(f, { urut: "qty" }) }, { id: "omzet", label: "Omzet", href: tautanDashboard(f, { urut: "omzet" }) }]} />}
      </div>
      {baris.length === 0 ? <div style={{ fontSize: 11, color: "var(--td)", padding: "14px 0", textAlign: "center" }}>Belum ada penjualan pada periode ini.</div> : (
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ width: "100%", minWidth: uang ? 440 : 300 }}>
            <thead><tr><th style={{ ...th, textAlign: "left" }}>#  Barang / layanan</th><th style={th}>Jumlah terjual</th>{uang && <th style={th}>Omzet</th>}<th style={th}>Transaksi</th></tr></thead>
            <tbody>{baris.map((b, i) => (
              <tr key={b.kunci}>
                <td style={tdNama}>
                  {i + 1}. {b.nama}{b.layanan ? <span style={{ fontSize: 9, color: "var(--tm)" }}> · layanan</span> : null}
                  <div aria-hidden style={{ height: 3, borderRadius: 2, background: "var(--bd)", marginTop: 2 }}><div style={{ height: 3, borderRadius: 2, background: "#2563eb", width: `${Math.max(2, ((urut === "omzet" ? b.omzet ?? 0 : b.qty) / puncak) * 100)}%` }} /></div>
                </td>
                <td style={{ ...td, fontWeight: 700 }}>{bilangan(b.qty)}</td>{uang && <td style={td}>{rupiahOpsi(b.omzet)}</td>}<td style={td}>{bilangan(b.trx)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <p style={catatan}>
        Petshop = struk kasir + online selesai (faktur grosir belum ikut); Klinik = baris invoice klinik tidak batal. Nilai = jumlah × harga − potongan baris. Biaya bukan dagangan (ongkir, registrasi, voucher)
        dan barang bernilai nol tidak ikut peringkat{uang ? `; biaya itu ${bilangan(t.sekarang.biayaLain.baris)} baris, ${rupiahOpsi(t.sekarang.biayaLain.omzet)}` : ""}.{" "}
        {f.rinci === "terlaris" ? <Link href={tautanDashboard(f, { rinci: null })}>Tutup rincian</Link> : <Link href={tautanDashboard(f, { rinci: "terlaris" })} data-rinci="terlaris">Lihat 200 teratas</Link>}
      </p>
    </div>
  );
}

// ───────────── rakitan ─────────────
export function DashboardMarketing({ data, kartuFollowUp }: { data: Data; kartuFollowUp: KartuMarketing }) {
  if (!data.tampil) return null;
  const f = data.filter;
  return (
    <>
      <Filter data={data} />
      {/* Perlu follow up: kartu yang sama dengan Dashboard lain; tautan membawa cabang dan ambang tidur terpilih. */}
      <KartuFollowUpDashboard data={kartuFollowUp} cabang={f.cabang} hari={f.tidur} />
      {data.promo && <BlokPromoView m={data.promo} f={f} data={data} />}
      {data.pelanggan && <BlokPelangganView m={data.pelanggan} f={f} data={data} />}
      <BlokTerlarisView t={data.terlaris} f={f} uang={data.lihatUang} />
      {data.hasil && <HasilFollowUpBlok m={data.hasil} f={f} data={data} />}
    </>
  );
}
