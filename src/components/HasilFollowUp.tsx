// Blok "Hasil Follow Up" Dashboard Marketing: corong CRM end-to-end (permintaan Andri, 1 Des 2026):
//   Dihubungi -> Menjawab -> Booking -> Datang & transaksi -> Omzet, dan corong pengingat klinik (dijadwalkan -> diingatkan -> datang -> omzet).
// KORELASI, bukan bukti sebab-akibat: pelanggan bisa saja datang tanpa dihubungi; karena itu ada pembanding. Tampilan saja; angka dari
// fungsi database marketing_dashboard_hasil_followup. Tanpa nomor HP.
import Link from "next/link";
import { TombolUnduhMarketing } from "./TombolUnduhMarketing";
import { Galat, KepalaBlok, Pilihan, Selisih, catatan, td, tdNama, th } from "./MarketingUi";
import type { DashboardMarketing as Data, Muat } from "@/lib/marketing-dashboard-server";
import {
  HALAMAN_FOLLOWUP, JENDELA_HARI, JENIS_TRANSAKSI, LABEL_JENIS_FOLLOWUP, LABEL_JENIS_TRANSAKSI, bagi, bilangan, persenTeks, rupiahOpsi, tahapCorong, tahapKlinik, tautanDashboard, tautanUnduh,
  type FilterMarketing, type HasilFollowUp, type MetrikCorong,
} from "@/lib/marketing-dashboard";

const gayaTahap: React.CSSProperties = { border: ".5px solid var(--bd)", borderRadius: 8, padding: "7px 9px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 };

function Tahap({ no, judul, nilai, sub, id, selisih, children }: { no: number; judul: string; nilai: string; sub?: React.ReactNode; id: string; selisih?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div data-tahap={id} style={gayaTahap}>
      <div style={{ fontSize: 10, color: "var(--tm)" }}>{no}. {judul}</div>
      <div style={{ display: "flex", gap: 5, alignItems: "baseline" }}><span style={{ fontSize: 19, fontWeight: 800 }}>{nilai}</span>{selisih}</div>
      {sub ? <div style={{ fontSize: 10, color: "var(--tm)", lineHeight: 1.35 }}>{sub}</div> : null}
      {children}
    </div>
  );
}

const Batang = ({ r }: { r: number | null }) => (
  <div aria-hidden style={{ height: 4, borderRadius: 2, background: "var(--bd)", marginTop: 3 }}>
    <div style={{ height: 4, borderRadius: 2, background: "#16a34a", width: `${Math.min(100, Math.max(r ? 2 : 0, (r ?? 0) * 100))}%` }} />
  </div>
);

function JenisTransaksiBar({ m, uang }: { m: MetrikCorong; uang: boolean }) {
  const ada = JENIS_TRANSAKSI.filter((j) => m.jenisTransaksi[j]);
  if (ada.length === 0) return <div style={{ fontSize: 10, color: "var(--td)" }}>Belum ada transaksi yang bisa dipilah.</div>;
  return (
    <div data-jenis-transaksi style={{ display: "flex", flexDirection: "column", gap: 1 }}>
      {ada.map((j) => {
        const x = m.jenisTransaksi[j]!;
        return (
          <div key={j} style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", columnGap: 8, fontSize: 10.5 }}>
            <span>{LABEL_JENIS_TRANSAKSI[j]}</span>
            <span style={{ fontWeight: 600, marginLeft: "auto" }}>{bilangan(x.pelanggan)} pelanggan{uang ? ` · ${rupiahOpsi(x.omzet)}` : ""}</span>
          </div>
        );
      })}
    </div>
  );
}

function TabelDimensi({ judul, baris, uang, kolomJenis, klinik }: { judul: string; baris: MetrikCorong[]; uang: boolean; kolomJenis?: boolean; klinik?: boolean }) {
  if (baris.length === 0) return null;
  return (
    <div data-dimensi={judul} style={{ marginTop: 8 }}>
      <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 2 }}>{judul}</div>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ width: "100%", minWidth: uang ? 520 : 400 }}>
          <thead>
            <tr>
              <th style={{ ...th, textAlign: "left" }}>{judul.replace(/^Per /, "")}</th>
              <th style={th}>{klinik ? "Dijadwalkan" : "Dihubungi"}</th><th style={th}>{klinik ? "Diingatkan" : "Menjawab"}</th>
              <th style={th}>{klinik ? "Datang" : "Kembali"}</th><th style={th}>{klinik ? "% datang" : "% kembali"}</th>{uang && <th style={th}>Omzet</th>}
            </tr>
          </thead>
          <tbody>{baris.map((b) => {
            const t = tahapCorong(b);
            const k = tahapKlinik(b);
            return (
              <tr key={b.kunci}>
                <td style={tdNama}>{kolomJenis ? (LABEL_JENIS_FOLLOWUP[b.kunci] ?? b.label) : b.label}</td>
                <td style={td}>{bilangan(b.unik)}</td>
                <td style={td}>{klinik ? `${bilangan(b.diingatkan)} (${persenTeks(k.persenDiingatkan)})` : `${bilangan(b.menjawab)} (${persenTeks(t.persenMenjawab)})`}</td>
                <td style={td}>{bilangan(b.kembali)}{b.belumMatang > 0 ? <span style={{ fontSize: 9, color: "var(--td)" }}> +{b.belumMatang} belum matang</span> : null}</td>
                <td style={{ ...td, fontWeight: 700 }}>{persenTeks(klinik ? k.persenKembali : t.persenKembali)}</td>{uang && <td style={td}>{rupiahOpsi(b.omzet)}</td>}
              </tr>
            );
          })}</tbody>
        </table>
      </div>
    </div>
  );
}

function KosongKontak({ h }: { h: HasilFollowUp }) {
  return (
    <div data-kosong-kontak role="status" style={{ border: ".5px dashed var(--bd)", borderRadius: 8, padding: "10px 12px", background: "var(--sf1, #f8fafc)" }}>
      <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 3 }}>Belum ada kontak tercatat</div>
      <div style={{ fontSize: 11, color: "var(--tm)", lineHeight: 1.5 }}>
        {h.kontakTercatatSemuaWaktu > 0
          ? `Ada ${bilangan(h.kontakTercatatSemuaWaktu)} kontak tercatat, tetapi tidak ada di periode/cabang ini. Ubah periode atau cabang di atas.`
          : "Belum ada satu pun kontak marketing yang tercatat, jadi belum ada yang bisa dihitung. Angka di bawah muncul sendiri begitu tim mulai mencatat."}
      </div>
      <ol style={{ fontSize: 11, color: "var(--tm)", margin: "6px 0 0 16px", padding: 0, lineHeight: 1.55 }}>
        <li>Buka <Link href={HALAMAN_FOLLOWUP}>CRM › Follow Up</Link> dan hubungi pelanggan lewat tombol WhatsApp di sana.</li>
        <li>Setiap selesai menghubungi, tekan <b>Sudah dihubungi</b> dan pilih hasilnya (Tertarik, Nanti, Tidak berminat, Tidak diangkat, Nomor salah). Satu kontak = satu catatan.</li>
        <li>Beberapa hari kemudian (7, 14, atau 30 hari sesuai pilihan), dashboard ini membaca apakah pelanggan itu datang lagi dan belanja apa (vaksin, grooming, berobat, produk).</li>
      </ol>
    </div>
  );
}

function CorongKontak({ h, uang }: { h: HasilFollowUp; uang: boolean }) {
  const k = h.kontak.total;
  const t = tahapCorong(k);
  const lama = h.kontak.perJenis.find((x) => x.kunci === "lama_tidak_balik");
  const pb = h.kontak.pembanding;
  const bookingTerbaca = h.bookingTabel > 0;
  return (
    <div data-corong="kontak">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(215px, 1fr))", gap: 7 }}>
        <Tahap no={1} id="dihubungi" judul="Dihubungi" nilai={bilangan(k.unik)} sub={`pelanggan unik · ${bilangan(k.kontak)} kontak tercatat`}>
          <Batang r={k.unik > 0 ? 1 : 0} />
        </Tahap>
        <Tahap no={2} id="menjawab" judul="Interaksi / menjawab" nilai={bilangan(k.menjawab)}
          sub={<>{persenTeks(t.persenMenjawab)} dari dihubungi<br />Tertarik {bilangan(k.tertarik)} · Nanti {bilangan(k.nanti)} · Tidak berminat {bilangan(k.tidakBerminat)}<br />Tidak menjawab: tidak diangkat {bilangan(k.tidakDiangkat)} · nomor salah {bilangan(k.nomorSalah)}</>}>
          <Batang r={t.persenMenjawab} />
        </Tahap>
        {bookingTerbaca ? (
          <Tahap no={3} id="booking" judul="Booking" nilai={bilangan(k.booking)} sub={`${persenTeks(t.persenBooking)} dari kontak matang · ${bilangan(k.bookingDatang)} sudah datang`}>
            <Batang r={t.persenBooking} />
          </Tahap>
        ) : (
          <Tahap no={3} id="booking" judul="Booking" nilai="Belum terbaca"
            sub="Belum ada satu pun booking online yang tercatat di sistem (tabel booking kosong), jadi tahap ini tidak bisa dihitung. Booking online hanya menyimpan nomor HP, bukan pelanggan; bila mulai terisi, dicocokkan lewat nomor HP." />
        )}
        <Tahap no={4} id="datang" judul={`Datang & transaksi ≤ ${h.hari} hari`} nilai={bilangan(k.kembali)}
          sub={<>{persenTeks(t.persenKembali)} dari {bilangan(t.matang)} kontak matang<br />{persenTeks(t.persenKembaliDariMenjawab)} dari yang menjawab · {persenTeks(t.persenKembaliTidakMenjawab)} dari yang tidak menjawab
            {k.belumMatang > 0 ? <><br />{bilangan(k.belumMatang)} kontak belum matang (jendela {h.hari} hari belum habis; tidak ikut persen){k.kembaliBelumMatang > 0 ? `, ${bilangan(k.kembaliBelumMatang)} di antaranya sudah datang` : ""}</> : null}</>}>
          <Batang r={t.persenKembali} />
        </Tahap>
        <Tahap no={5} id="omzet" judul="Omzet" nilai={uang ? rupiahOpsi(k.omzet) : "—"}
          sub={uang ? <>transaksi pertama sesudah kontak<br />rata-rata {rupiahOpsi(t.rataPerPelanggan)} per pelanggan · {rupiahOpsi(t.omzetPerKontak)} per kontak</> : "Rupiah hanya untuk peran yang melihat omzet."}>
          <JenisTransaksiBar m={k} uang={uang} />
        </Tahap>
      </div>
      <div data-pembanding style={{ fontSize: 11, marginTop: 8, padding: "6px 9px", borderRadius: 8, background: "#fffbeb", border: ".5px solid #fcd34d", lineHeight: 1.5 }}>
        <b>Pembanding</b> (pelanggan &quot;lama tidak balik&quot; dengan profil sama):{" "}
        {pb.matang
          ? <>yang <b>tidak dihubungi</b>: {bilangan(pb.kembali)} dari {bilangan(pb.populasi)} kembali dalam {h.hari} hari ({persenTeks(bagi(pb.kembali, pb.populasi), 1)}).{" "}
              {lama && lama.matang > 0 ? <>Yang <b>dihubungi</b>: {bilangan(lama.kembali)} dari {bilangan(lama.matang)} ({persenTeks(bagi(lama.kembali, lama.matang), 1)}).</> : "Belum ada kontak jenis Lama tidak balik yang matang untuk dibandingkan."}</>
          : <>belum matang (periode terlalu dekat dengan hari ini untuk jendela {h.hari} hari).</>}
        {" "}Ini korelasi, bukan bukti sebab-akibat: pelanggan bisa saja datang tanpa dihubungi, dan staf biasanya memilih siapa yang dihubungi.
      </div>
      <TabelDimensi judul="Per jenis follow up" baris={h.kontak.perJenis} uang={uang} kolomJenis />
      <TabelDimensi judul="Per cabang" baris={h.kontak.perCabang} uang={uang} />
      <TabelDimensi judul="Per staf pencatat" baris={h.kontak.perStaf} uang={uang} />
    </div>
  );
}

function CorongKlinik({ h, uang }: { h: HasilFollowUp; uang: boolean }) {
  const m = h.klinik.total;
  const t = tahapKlinik(m);
  return (
    <div data-corong="klinik" style={{ marginTop: 12 }}>
      <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>Pengingat klinik (jadwal kontrol, vaksin, grooming dari dokter)</div>
      {m.unik === 0 ? (
        <div data-kosong-klinik style={{ fontSize: 11, color: "var(--td)" }}>Tidak ada jadwal follow up klinik dengan tanggal di periode ini.</div>
      ) : (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(215px, 1fr))", gap: 7 }}>
            <Tahap no={1} id="klinik-jadwal" judul="Dijadwalkan" nilai={bilangan(m.unik)} sub={`pelanggan · ${bilangan(h.klinik.jadwal)} jadwal (jadwal batal tidak dihitung)`}><Batang r={1} /></Tahap>
            <Tahap no={2} id="klinik-diingatkan" judul="Sudah diingatkan" nilai={bilangan(m.diingatkan)} sub={`${persenTeks(t.persenDiingatkan)} dijadwalkan · tombol WhatsApp ditekan staf (reminded_at); ${bilangan(m.selesaiManual)} ditandai Selesai manual`}><Batang r={t.persenDiingatkan} /></Tahap>
            <Tahap no={3} id="klinik-datang" judul="Datang kembali (±7 hari)" nilai={bilangan(m.kembali)}
              sub={<>{persenTeks(t.persenKembali)} dari {bilangan(m.matang)} jadwal matang · transaksi pertama pemilik yang sama dalam 7 hari sebelum/sesudah tanggal jadwal{m.belumMatang > 0 ? ` · ${bilangan(m.belumMatang)} belum matang` : ""}</>}><Batang r={t.persenKembali} /></Tahap>
            <Tahap no={4} id="klinik-omzet" judul="Omzet" nilai={uang ? rupiahOpsi(m.omzet) : "—"} sub={uang ? `rata-rata ${rupiahOpsi(t.omzetPerPelanggan)} per pelanggan` : "Rupiah hanya untuk peran yang melihat omzet."}>
              <JenisTransaksiBar m={m} uang={uang} />
            </Tahap>
          </div>
          <div data-pembanding-klinik style={{ fontSize: 11, marginTop: 8, padding: "6px 9px", borderRadius: 8, background: "#fffbeb", border: ".5px solid #fcd34d", lineHeight: 1.5 }}>
            <b>Pembanding</b>: yang sudah diingatkan, {bilangan(m.kembaliDiingatkan)} dari {bilangan(m.matangDiingatkan)} datang ({persenTeks(t.persenKembaliDiingatkan, 1)}); yang belum diingatkan,{" "}
            {bilangan(m.kembaliBelumDiingatkan)} dari {bilangan(m.matangBelumDiingatkan)} ({persenTeks(t.persenKembaliBelumDiingatkan, 1)}). Korelasi, bukan sebab-akibat: staf memilih siapa yang diingatkan.
          </div>
          <TabelDimensi judul="Per jenis jadwal" baris={h.klinik.perJenis} uang={uang} klinik />
          <TabelDimensi judul="Per cabang" baris={h.klinik.perCabang} uang={uang} klinik />
        </>
      )}
    </div>
  );
}

function RinciHasil({ h, f, uang }: { h: HasilFollowUp; f: FilterMarketing; uang: boolean }) {
  const klinik = f.rinci === "klinik";
  return (
    <div data-rinci-hasil={klinik ? "klinik" : "kontak"} style={{ marginTop: 10 }}>
      <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 3 }}>Rincian per pelanggan — {klinik ? "pengingat klinik" : "kontak marketing"} (tanpa nomor HP; sampai 200 baris, unduh Excel untuk semuanya)</div>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ width: "100%", minWidth: 640 }}>
          {klinik ? (
            <>
              <thead><tr><th style={{ ...th, textAlign: "left" }}>Pelanggan</th><th style={{ ...th, textAlign: "left" }}>Jenis</th><th style={th}>Jadwal</th><th style={th}>Diingatkan</th><th style={th}>Datang</th><th style={th}>Tgl transaksi</th><th style={{ ...th, textAlign: "left" }}>Apa yang dilakukan</th>{uang && <th style={th}>Nilai</th>}</tr></thead>
              <tbody>{h.detailKlinik.map((r) => (
                <tr key={r.customerId}><td style={tdNama}>{r.nama}</td><td style={tdNama}>{r.jenis}{r.jumlahJadwal > 1 ? ` (+${r.jumlahJadwal - 1})` : ""}</td><td style={td}>{r.tglJadwal}</td><td style={td}>{r.diingatkan ? "ya" : "belum"}</td>
                  <td style={td}>{r.kembali ? "ya" : r.matang ? "tidak" : "belum matang"}</td><td style={td}>{r.tglTransaksi ?? "—"}</td><td style={tdNama}>{r.jenisTransaksi.map((j) => LABEL_JENIS_TRANSAKSI[j as keyof typeof LABEL_JENIS_TRANSAKSI] ?? j).join(", ") || "—"}</td>{uang && <td style={td}>{rupiahOpsi(r.nilai)}</td>}</tr>
              ))}</tbody>
            </>
          ) : (
            <>
              <thead><tr><th style={{ ...th, textAlign: "left" }}>Pelanggan</th><th style={th}>Tgl kontak</th><th style={{ ...th, textAlign: "left" }}>Jenis</th><th style={{ ...th, textAlign: "left" }}>Hasil</th><th style={{ ...th, textAlign: "left" }}>Staf</th><th style={th}>Datang</th><th style={th}>Tgl transaksi</th><th style={{ ...th, textAlign: "left" }}>Apa yang dilakukan</th>{uang && <th style={th}>Nilai</th>}</tr></thead>
              <tbody>{h.detailKontak.map((r) => (
                <tr key={r.customerId}><td style={tdNama}>{r.nama}</td><td style={td}>{r.tglKontak}{r.jumlahKontak > 1 ? ` (${r.jumlahKontak}x)` : ""}</td><td style={tdNama}>{LABEL_JENIS_FOLLOWUP[r.jenis] ?? r.jenis}</td><td style={tdNama}>{r.hasil}</td><td style={tdNama}>{r.staf ?? "—"}</td>
                  <td style={td}>{r.kembali ? "ya" : r.matang ? "tidak" : "belum matang"}</td><td style={td}>{r.tglTransaksi ?? "—"}</td><td style={tdNama}>{r.jenisTransaksi.map((j) => LABEL_JENIS_TRANSAKSI[j as keyof typeof LABEL_JENIS_TRANSAKSI] ?? j).join(", ") || "—"}</td>{uang && <td style={td}>{rupiahOpsi(r.nilai)}</td>}</tr>
              ))}</tbody>
            </>
          )}
        </table>
      </div>
      <p style={catatan}><Link href={tautanDashboard(f, { rinci: null })}>Tutup rincian</Link></p>
    </div>
  );
}

export function HasilFollowUpBlok({ m, f, data }: { m: Muat<HasilFollowUp>; f: FilterMarketing; data: Data }) {
  if (m.galat !== undefined) return <Galat judul="Hasil Follow Up" pesan={m.galat} />;
  const h = m.sekarang;
  const uang = h.lihatOmzet;
  const lbl = data.pembanding.label;
  const sebelum = m.sebelum?.kontak.total;
  return (
    <div className="card" data-blok="hasil" style={{ marginBottom: 13 }}>
      <KepalaBlok ikon="ti-message-heart" warna="#16a34a" judul="Hasil Follow Up — dari kontak sampai omzet"
        kanan={<TombolUnduhMarketing blok="hasil" href={tautanUnduh("hasil", f)} />} />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginBottom: 6 }}>
        <Pilihan label="Datang dalam" aktif={String(h.hari)} daftar={JENDELA_HARI.map((n) => ({ id: String(n), label: `${n} hari`, href: tautanDashboard(f, { hari: n }) }))} />
        <span data-label-korelasi style={{ fontSize: 10.5, fontWeight: 700, color: "#b45309", background: "#fffbeb", border: ".5px solid #fcd34d", borderRadius: 6, padding: "1px 7px" }}>Korelasi, bukan bukti sebab-akibat</span>
        {sebelum && sebelum.unik > 0 && <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Dihubungi <Selisih sekarang={h.kontak.total.unik} sebelum={sebelum.unik} label={lbl} /> · kembali <Selisih sekarang={h.kontak.total.kembali} sebelum={sebelum.kembali} label={lbl} /></span>}
      </div>
      <div style={{ fontSize: 11.5, fontWeight: 700, margin: "4px 0" }}>Follow up marketing (CRM › Follow Up)</div>
      {h.kontak.total.unik === 0 ? <KosongKontak h={h} /> : <CorongKontak h={h} uang={uang} />}
      <CorongKlinik h={h} uang={uang} />
      {(f.rinci === "hasil" || f.rinci === "klinik") ? <RinciHasil h={h} f={f} uang={uang} /> : (
        <p style={{ ...catatan, marginTop: 8 }}>
          Rincian per pelanggan: <Link href={tautanDashboard(f, { rinci: "hasil" })} data-rinci="hasil">kontak marketing</Link> · <Link href={tautanDashboard(f, { rinci: "klinik" })} data-rinci="klinik">pengingat klinik</Link>
        </p>
      )}
      <details style={{ marginTop: 6 }}>
        <summary style={{ fontSize: 10.5, cursor: "pointer", color: "var(--tm)" }}>Definisi dan asumsi</summary>
        <ul style={{ fontSize: 10, color: "var(--tm)", margin: "4px 0 0 16px", padding: 0, lineHeight: 1.55 }}>
          <li>Satuan = pelanggan (pemilik). Dihubungi berkali-kali di periode dihitung sekali: kontak pertama di periode (jenis, hasil, cabang, staf mengikuti kontak itu); jumlah seluruh kontak ditulis terpisah.</li>
          <li>Datang & transaksi = transaksi PERTAMA pemilik yang sama (struk selesai, invoice klinik tidak batal, faktur grosir) sesudah waktu kontak dan paling lama {h.hari} hari sesudah tanggal kontak. Hewan boleh beda. Transaksi sebelum kontak dan transaksi kedua dst tidak dihitung; faktur grosir hanya berisi tanggal, jadi yang bertanggal sama dengan kontak tidak dihitung.</li>
          <li>Belum matang = tanggal kontak + {h.hari} hari belum lewat: tetap masuk Dihubungi tetapi tidak masuk persen datang. Menjawab = Tertarik / Nanti / Tidak berminat.</li>
          <li>Jenis transaksi: Vaksin (kategori VAKSIN*/PROMO VACCINE atau nama vaksin pada jasa/paket), Grooming (jasa/paket grooming), Berobat (konsultasi, tindakan, rawat inap, obat, BMHP klinik), Belanja produk (petshop dan barang dagangan di klinik), Lainnya (registrasi, ongkir, voucher). Satu transaksi bisa memuat beberapa jenis; omzetnya dibagi sebanding nilai baris.</li>
          <li>Pengingat klinik: jadwal follow up dokter dengan tanggal di periode (Batal dibuang; satu pelanggan satu baris, jadwal paling awal). &quot;Datang&quot; = transaksi pemilik yang sama antara 7 hari sebelum dan 7 hari sesudah tanggal jadwal, selain transaksi kunjungan asal. Status Selesai diisi manual oleh staf, bukan otomatis.</li>
          <li>Booking online disimpan tanpa pelanggan (hanya nomor HP): dicocokkan lewat nomor HP yang sudah dinormalisasi, hanya booking sesudah kontak, bukan ditolak/batal.</li>
        </ul>
      </details>
    </div>
  );
}
