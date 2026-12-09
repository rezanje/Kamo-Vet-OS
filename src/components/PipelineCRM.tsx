"use client";

// Pipeline CRM bertahap (tab "Pipeline" di Follow up pelanggan): papan per tahap dengan jumlah, kartu pelanggan, tombol pindah tahap,
// daftar "tindak lanjut hari ini / terlambat" (supaya tidak ada yang menumpuk diam-diam) dan linimasa tahap satu pelanggan.
// Semua angka dan aturan datang dari fungsi database lewat halaman server; di sini hanya tampilan dan isian. Tidak ada pengiriman WhatsApp
// (tautan wa.me biasa, staf yang menekan Kirim). Papan dan Excel TIDAK memuat nomor HP; hanya daftar tindak lanjut (sama dengan tab Hari ini).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { KETERANGAN_RIWAYAT, kunciPermintaan, pesanWhatsapp, type NaskahLama, tanggalPendek, tautanWhatsapp, type KartuPemilik, type TabId } from "@/lib/marketing-followup";
import type { CatatHasil, CatatInput } from "@/lib/marketing-followup-server";
import {
  AKSI_TAHAP, BATAS_CATATAN_PIPELINE, BATAS_KARTU_PER_TAHAP, BOOKING_MAKS_HARI, JENDELA_DATANG, JENIS_PIPELINE, PERIODE_PIPELINE, TAHAP_PAPAN, TAHAP_TUTUP,
  bolehCatatLagi, labelTahap, lencanaTahap, periksaPindah, ringkasHewanKartu, tabDariJenis, tambahHariIso, tautanPipeline, teksPercobaan, teksTindakLanjut,
  type AksiPipeline, type BarisTindak, type FilterPipeline, type HasilPapan, type HasilRiwayat, type HasilTindak, type IsianPindah, type JumlahBaru, type KartuPipeline, type TahapId,
} from "@/lib/marketing-pipeline";
import type { PindahHasil, PindahInput } from "@/lib/marketing-pipeline-server";
import { DialogSudahDihubungi } from "./FollowUpPelanggan";
import { FollowUpTab } from "./FollowUpTab";

export type CatatFn = (input: CatatInput) => Promise<CatatHasil>;
export type PindahFn = (input: PindahInput) => Promise<PindahHasil>;

const NADA = { merah: { warna: "#b91c1c", latar: "#fef2f2" }, kuning: { warna: "#b45309", latar: "#fffbeb" }, biasa: { warna: "#475569", latar: "#f1f5f9" } } as const;
const angka = (n: number) => n.toLocaleString("id-ID");

function Lencana({ children, warna, latar, ...rest }: { children: React.ReactNode; warna: string; latar: string } & React.HTMLAttributes<HTMLSpanElement>) {
  return <span className="bge" style={{ background: latar, color: warna }} {...rest}>{children}</span>;
}

function LencanaTindak({ tindak, terlambat }: { tindak: string | null; terlambat: number | null }) {
  const t = teksTindakLanjut(tindak, terlambat);
  if (!t) return null;
  const n = NADA[t.nada];
  return <Lencana warna={n.warna} latar={n.latar} data-tindak-lanjut={t.nada}>{t.teks}</Lencana>;
}

function kartuPemilik(k: { customer_id: string; nama: string; cabang: string | null }): KartuPemilik {
  return { customer_id: k.customer_id, baris: [], nama: k.nama, hp: null, wa: null, cabang: k.cabang };
}

// ───────────── dialog pindah tahap ─────────────
type SasaranPindah = { kartu: { customer_id: string; nama: string }; aksi: AksiPipeline };

function DialogPindah({ sasaran, hariIni, onTutup, onSimpan }: {
  sasaran: SasaranPindah; hariIni: string; onTutup: () => void; onSimpan: (i: IsianPindah) => Promise<string | null>;
}) {
  const { aksi, kartu } = sasaran;
  const [tanggalBooking, setTanggalBooking] = useState("");
  const [tindakLanjut, setTindakLanjut] = useState("");
  const [hasil, setHasil] = useState<"" | "Tertarik" | "Nanti">("");
  const [catatan, setCatatan] = useState("");
  const [galat, setGalat] = useState("");
  const [proses, setProses] = useState(false);
  const tutup = aksi.ke === "Tidak berminat" || aksi.ke === "Nomor salah" || aksi.ke === "Tidak menjawab";
  async function kirim(e: React.FormEvent) {
    e.preventDefault();
    if (proses) return;
    const isian: IsianPindah = { ke: aksi.ke, tanggalBooking, tindakLanjut, hasil, catatan };
    const salah = periksaPindah(isian, hariIni);
    if (salah) { setGalat(salah); return; }
    setGalat(""); setProses(true);
    const pesan = await onSimpan(isian);
    setProses(false);
    if (pesan) setGalat(pesan);
  }
  return (
    <div className="fu-overlay" role="dialog" aria-modal="true" aria-label={aksi.label} data-dialog-pindah>
      <form className="fu-dialog" onSubmit={kirim} noValidate>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{aksi.label}</div>
        <div style={{ fontSize: 11.5, color: "var(--tm)", margin: "2px 0 10px" }}>
          {kartu.nama}.{tutup ? ` Kasus ini ditutup (${labelTahap(aksi.ke)}).` : ""}{aksi.ke === "Tidak berminat" || aksi.ke === "Nomor salah" ? " Pelanggan tidak muncul lagi di daftar selama 90 hari." : ""}
        </div>
        {aksi.ke === "Booking" && (
          <>
            <label className="flab" htmlFor="pl-booking">Tanggal booking (janji datang)</label>
            <input id="pl-booking" name="tanggal_booking" type="date" className="fi" style={{ width: "100%" }} min={hariIni} max={tambahHariIso(hariIni, BOOKING_MAKS_HARI)}
              value={tanggalBooking} onChange={e => setTanggalBooking(e.target.value)} required />
          </>
        )}
        {aksi.ke === "Menjawab" && (
          <>
            <label className="flab" htmlFor="pl-hasil">Hasil</label>
            <select id="pl-hasil" name="hasil" className="fi" style={{ width: "100%" }} value={hasil} onChange={e => setHasil(e.target.value as "" | "Tertarik" | "Nanti")}>
              <option value="">Tertarik (bawaan)</option><option value="Tertarik">Tertarik</option><option value="Nanti">Nanti (wajib tanggal)</option>
            </select>
            <label className="flab" htmlFor="pl-tindak" style={{ marginTop: 8, display: "block" }}>Tindak lanjut tanggal{hasil === "Nanti" ? "" : " (boleh kosong: 2 hari lagi)"}</label>
            <input id="pl-tindak" name="tindak_lanjut" type="date" className="fi" style={{ width: "100%" }} min={hariIni} value={tindakLanjut} onChange={e => setTindakLanjut(e.target.value)} />
          </>
        )}
        <label className="flab" htmlFor="pl-catatan" style={{ marginTop: 8, display: "block" }}>Catatan (boleh kosong)</label>
        <textarea id="pl-catatan" name="catatan" className="fi" style={{ width: "100%", minHeight: 60 }} maxLength={BATAS_CATATAN_PIPELINE + 50} value={catatan} onChange={e => setCatatan(e.target.value)} />
        {galat && <div role="alert" data-galat-dialog style={{ color: "#b91c1c", fontSize: 11.5, marginTop: 6 }}>{galat}</div>}
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", marginTop: 12 }}>
          <button type="button" className="btn-def" onClick={onTutup} disabled={proses}>Batal</button>
          <button type="submit" className="btn-acc" disabled={proses}>{proses ? "Menyimpan…" : "Simpan"}</button>
        </div>
      </form>
    </div>
  );
}

// ───────────── kartu pelanggan ─────────────
function KartuPelanggan({ k, filter, onPindah, onCatat }: {
  k: KartuPipeline; filter: FilterPipeline; onPindah: (s: SasaranPindah) => void; onCatat: (k: KartuPipeline) => void;
}) {
  const aksi = AKSI_TAHAP[k.tahap];
  const percobaan = teksPercobaan(k.tahap, k.percobaan);
  const l = lencanaTahap(k.tahap);
  return (
    <div className="fu-card" data-kartu-pipeline data-tahap={k.tahap} data-terlambat={k.terlambat_hari != null && k.terlambat_hari > 0 ? "true" : "false"}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
        <Link href={tautanPipeline(filter, { riwayat: k.customer_id })} data-riwayat style={{ fontSize: 13, fontWeight: 700, overflowWrap: "anywhere", color: "inherit" }}>{k.nama}</Link>
        <Lencana warna={l.warna} latar={l.latar}>{labelTahap(k.tahap)}</Lencana>
      </div>
      <div style={{ fontSize: 11.5 }}><i className="ti ti-paw" /> {ringkasHewanKartu(k.hewan)}</div>
      <dl className="fu-facts">
        <dt>Kontak terakhir</dt><dd>{tanggalPendek(k.terakhir_at)}{k.hasil ? ` · ${k.hasil}` : ""}{k.kontak > 1 ? ` · ${k.kontak}× dihubungi` : ""}</dd>
        {percobaan && <><dt>Percobaan</dt><dd>{percobaan}</dd></>}
        {k.tanggal_booking && <><dt>Booking</dt><dd><b>{tanggalPendek(k.tanggal_booking)}</b></dd></>}
        {k.datang_at && <><dt>Datang</dt><dd>{tanggalPendek(k.datang_at)}</dd></>}
        <dt>Cabang</dt><dd>{k.cabang ?? "Tanpa cabang"}</dd>
        <dt>Staf</dt><dd>{k.oleh ?? "-"}</dd>
      </dl>
      {k.catatan && <div style={{ fontSize: 10.5, color: "var(--tm)", overflowWrap: "anywhere" }}>“{k.catatan}”</div>}
      {(k.tahap === "Dihubungi" || k.tahap === "Menjawab" || k.tahap === "Booking") && <div><LencanaTindak tindak={k.tindak_lanjut} terlambat={k.terlambat_hari} /></div>}
      <div className="fu-aksi">
        {aksi.map(a => (
          <button key={a.label} type="button" className={a.utama ? "btn-acc" : "btn-def"} data-aksi={a.ke} onClick={() => onPindah({ kartu: k, aksi: a })}>{a.label}</button>
        ))}
        {bolehCatatLagi(k.tahap) && <button type="button" className="btn-def" data-aksi="catat" onClick={() => onCatat(k)}><i className="ti ti-check" /> Catat kontak lagi</button>}
      </div>
    </div>
  );
}

// ───────────── tindak lanjut ─────────────
function PanelTindak({ tindak, onCatat, filter, naskah }: { tindak: HasilTindak; onCatat: (k: KartuPipeline | BarisTindak) => void; filter: FilterPipeline; naskah: NaskahLama | null }) {
  const [semua, setSemua] = useState(false);
  const tampil = semua ? tindak.baris : tindak.baris.slice(0, 8);
  return (
    <section className="crm-sec" data-tindak style={{ marginBottom: 14 }} aria-label="Tindak lanjut hari ini dan terlambat">
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 6 }}>
        <b style={{ fontSize: 13 }}>Tindak lanjut hari ini &amp; terlambat</b>
        <Lencana warna={tindak.terlambat > 0 ? "#b91c1c" : "#15803d"} latar={tindak.terlambat > 0 ? "#fef2f2" : "#e8f5ee"} data-hitung="terlambat">{angka(tindak.terlambat)} terlambat</Lencana>
        <Lencana warna="#b45309" latar="#fffbeb" data-hitung="hari-ini">{angka(tindak.hari_ini_n)} hari ini</Lencana>
      </div>
      {tindak.baris.length === 0 ? (
        <div data-tindak-kosong style={{ fontSize: 12, color: "var(--tm)" }}>Tidak ada tindak lanjut yang jatuh tempo. Aman.</div>
      ) : (
        <>
          <div style={{ display: "grid", gap: 6 }}>
            {tampil.map(b => {
              const wa = tautanWhatsapp(b.wa ?? b.hp, pesanWhatsapp(tabDariJenis(b.jenis), { pemilik: b.nama, hewan: [], klinik: b.cabang, naskah }));
              return (
                <div key={b.customer_id} className="fu-card" data-baris-tindak style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
                  <Link href={tautanPipeline(filter, { riwayat: b.customer_id })} style={{ fontWeight: 700, fontSize: 12.5, color: "inherit", overflowWrap: "anywhere" }}>{b.nama}</Link>
                  <Lencana warna={lencanaTahap(b.tahap).warna} latar={lencanaTahap(b.tahap).latar}>{labelTahap(b.tahap)}</Lencana>
                  <LencanaTindak tindak={b.tindak_lanjut} terlambat={b.terlambat_hari} />
                  <span style={{ fontSize: 11, color: "var(--tm)" }}>{b.oleh ?? ""}{b.hp ? ` · ${b.hp}` : ""}</span>
                  <span style={{ flex: 1 }} />
                  {wa && <a className="btn-acc" style={{ background: "#16a34a", textDecoration: "none" }} href={wa} target="_blank" rel="noopener noreferrer"><i className="ti ti-brand-whatsapp" /> WhatsApp</a>}
                  <button type="button" className="btn-def" data-aksi="catat" onClick={() => onCatat(b)}><i className="ti ti-check" /> Catat kontak</button>
                </div>
              );
            })}
          </div>
          {tindak.baris.length > 8 && <button type="button" className="btn-def" style={{ marginTop: 8 }} data-tindak-semua onClick={() => setSemua(!semua)}>{semua ? "Ringkas" : `Tampilkan semua (${angka(tindak.baris.length)})`}</button>}
          {tindak.total > tindak.baris.length && <div style={{ fontSize: 10.5, color: "#b45309", marginTop: 4 }}>Menampilkan {angka(tindak.baris.length)} dari {angka(tindak.total)}. Persempit dengan saringan cabang atau staf.</div>}
        </>
      )}
    </section>
  );
}

// ───────────── saringan ─────────────
function Saringan({ f, papan }: { f: FilterPipeline; papan: HasilPapan }) {
  return (
    <form method="get" action="/crm/follow-up" className="fu-filter" data-saringan-pipeline>
      <input type="hidden" name="tab" value="pipeline" />
      <div><label className="flab" htmlFor="pl-f-cabang">Cabang</label>
        <select id="pl-f-cabang" className="fi" name="cabang" defaultValue={f.cabang}>
          <option value="">Semua cabang</option>
          {papan.cabang.map(c => <option key={c.id ?? "kosong"} value={c.id ?? "kosong"}>{c.nama ?? "Tanpa cabang (riwayat impor)"} ({c.jumlah})</option>)}
        </select></div>
      <div><label className="flab" htmlFor="pl-f-jenis">Jenis daftar</label>
        <select id="pl-f-jenis" className="fi" name="jenis" defaultValue={f.jenis}>
          <option value="">Semua jenis</option>
          {JENIS_PIPELINE.map(j => <option key={j.jenis} value={j.jenis}>{j.label}</option>)}
        </select></div>
      <div><label className="flab" htmlFor="pl-f-staf">Staf</label>
        <select id="pl-f-staf" className="fi" name="staf" defaultValue={f.staf}>
          <option value="">Semua staf</option>
          {papan.staf.filter(s => s.id).map(s => <option key={s.id} value={s.id!}>{s.nama ?? "Staf"} ({s.jumlah})</option>)}
        </select></div>
      <div><label className="flab" htmlFor="pl-f-periode">Mulai dihubungi</label>
        <select id="pl-f-periode" className="fi" name="periode" defaultValue={String(f.periode)}>
          {PERIODE_PIPELINE.map(p => <option key={p} value={p}>{p === 0 ? "Semua waktu" : `${p} hari terakhir`}</option>)}
        </select></div>
      <div><label className="flab" htmlFor="pl-f-hari">Dianggap Datang bila kembali dalam</label>
        <select id="pl-f-hari" className="fi" name="hari" defaultValue={String(f.hari)}>
          {JENDELA_DATANG.map(h => <option key={h} value={h}>{h} hari</option>)}
        </select></div>
      <div style={{ flex: "1 1 160px" }}><label className="flab" htmlFor="pl-f-cari">Cari nama</label>
        <input id="pl-f-cari" className="fi" name="cari" defaultValue={f.cari} placeholder="Mis. Budi" maxLength={60} style={{ width: "100%" }} /></div>
      <button className="btn-def" type="submit"><i className="ti ti-filter" /> Tampilkan</button>
    </form>
  );
}

// ───────────── linimasa ─────────────
function Linimasa({ r, filter }: { r: HasilRiwayat | { galat: string }; filter: FilterPipeline }) {
  const tutup = tautanPipeline(filter, { riwayat: "" });
  return (
    <div className="fu-overlay" role="dialog" aria-modal="true" aria-label="Riwayat tahap pelanggan" data-linimasa>
      <div className="fu-dialog">
        {"galat" in r ? (
          <div role="alert" style={{ color: "#b91c1c", fontSize: 12 }}>{r.galat}</div>
        ) : (
          <>
            <div style={{ fontWeight: 700, fontSize: 14 }}>{r.nama}</div>
            <div style={{ fontSize: 11.5, margin: "2px 0 8px" }} data-linimasa-sekarang>
              Sekarang: <b>{r.tahap ? labelTahap(r.tahap) : "belum ada di pipeline"}</b>
              {r.tindak_lanjut && r.tahap && ["Dihubungi", "Menjawab", "Booking"].includes(r.tahap) ? <> · <LencanaTindak tindak={r.tindak_lanjut} terlambat={r.terlambat_hari} /></> : null}
              {r.datang ? <> · Datang {tanggalPendek(r.datang.tanggal)}</> : null}
            </div>
            {r.baris.length === 0 ? <div data-linimasa-kosong style={{ fontSize: 12, color: "var(--tm)" }}>Belum ada riwayat tahap.</div> : (
              <ol data-linimasa-daftar style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
                {[...r.baris].reverse().map(e => (
                  <li key={e.id} data-peristiwa style={{ borderLeft: "2px solid var(--bd)", paddingLeft: 10 }}>
                    {e.episode_baru && <div style={{ fontSize: 10, fontWeight: 700, color: "var(--tm)" }}>MULAI EPISODE BARU</div>}
                    <div style={{ fontSize: 12 }}>
                      <b>{e.dari === "Baru" ? "Baru" : labelTahap(e.dari)} → {labelTahap(e.ke)}</b>
                      <span style={{ color: "var(--tm)" }}> · {tanggalPendek(e.at)}{e.oleh ? ` · ${e.oleh}` : ""}</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--tm)" }}>
                      {e.dari_kontak ? `Kontak: ${e.hasil ?? "-"}` : "Dipindah manual"}
                      {e.percobaan ? ` · percobaan ke-${e.percobaan}` : ""}{e.tanggal_booking ? ` · booking ${tanggalPendek(e.tanggal_booking)}` : ""}{e.tindak_lanjut ? ` · tindak lanjut ${tanggalPendek(e.tindak_lanjut)}` : ""}
                    </div>
                    {e.catatan && <div style={{ fontSize: 11, overflowWrap: "anywhere" }}>“{e.catatan}”</div>}
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
          <Link className="btn-def" href={tutup} data-tutup-linimasa style={{ textDecoration: "none" }}>Tutup</Link>
        </div>
      </div>
    </div>
  );
}

// ───────────── halaman ─────────────
export function PipelineCRM({ papan, tindak, baru, filter, riwayat, bolehUnduh, catat, pindah, naskah = null }: {
  papan: HasilPapan; tindak: HasilTindak; baru: JumlahBaru | null; filter: FilterPipeline; riwayat: HasilRiwayat | { galat: string } | null;
  bolehUnduh: boolean; catat: CatatFn; pindah: PindahFn; naskah?: NaskahLama | null;
}) {
  const router = useRouter();
  const [pindahKe, setPindahKe] = useState<{ s: SasaranPindah; kunci: string } | null>(null);
  const [catatKe, setCatatKe] = useState<{ k: KartuPipeline | BarisTindak; kunci: string } | null>(null);
  const hariIni = papan.hari_ini;

  async function simpanPindah(i: IsianPindah): Promise<string | null> {
    if (!pindahKe) return "Pilih pelanggan dulu.";
    const r = await pindah({ ...i, customerId: pindahKe.s.kartu.customer_id, kunci: pindahKe.kunci });
    if (!r.ok) return r.pesan;
    setPindahKe(null); router.refresh();
    return null;
  }
  async function simpanKontak(hasil: string, catatan: string): Promise<string | null> {
    if (!catatKe) return "Pilih pelanggan dulu.";
    const k = catatKe.k;
    const r = await catat({ customerId: k.customer_id, petId: k.pet_id, tab: tabDariJenis(k.jenis) as TabId, cabangId: k.cabang_id, hasil, catatan, kunci: catatKe.kunci });
    if (!r.ok) return r.pesan;
    setCatatKe(null); router.refresh();
    return null;
  }

  const unduh = `/crm/follow-up/unduh?${tautanPipeline(filter).split("?")[1]}`;
  const perTahap = (id: TahapId) => papan.baris.filter(b => b.tahap === id);
  const kolom = TAHAP_PAPAN.filter(t => t.id !== "Baru");
  const adaTutup = TAHAP_TUTUP.some(t => papan.tahap[t.id] > 0);
  const kartu = (b: KartuPipeline) => <KartuPelanggan key={b.customer_id} k={b} filter={filter} onPindah={s => setPindahKe({ s, kunci: kunciPermintaan() })} onCatat={k => setCatatKe({ k, kunci: kunciPermintaan() })} />;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: "#e8f5ee", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className="ti ti-layout-kanban" style={{ fontSize: 22, color: "#16a34a" }} />
        </div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>PIPELINE PELANGGAN</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>Dari dihubungi sampai datang. Tahap &ldquo;Datang&rdquo; terisi otomatis dari transaksi (klinik/petshop) sesudah kontak.</div>
        </div>
      </div>

      <FollowUpTab aktif="pipeline" />

      <PanelTindak tindak={tindak} filter={filter} naskah={naskah} onCatat={k => setCatatKe({ k, kunci: kunciPermintaan() })} />

      <Saringan f={filter} papan={papan} />

      <div data-ringkas-pipeline style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 11.5, marginBottom: 10 }}>
        <b>{angka(papan.total)} pelanggan di pipeline</b>
        <span>· {angka(papan.terlambat)} terlambat</span>
        <span>· {angka(papan.hari_ini_n)} tindak lanjut hari ini</span>
        <span style={{ flex: 1 }} />
        {bolehUnduh && <a className="btn-def" style={{ textDecoration: "none" }} href={unduh} data-unduh><i className="ti ti-file-spreadsheet" /> Unduh Excel</a>}
      </div>

      {papan.total === 0 && (
        <div data-kosong className="crm-sec" style={{ textAlign: "center", color: "var(--tm)", fontSize: 12, marginBottom: 10 }}>
          {filter.cari || filter.cabang || filter.jenis || filter.staf || filter.tahap
            ? "Tidak ada pelanggan yang cocok dengan saringan ini."
            : "Belum ada pelanggan di pipeline. Tekan \"Sudah dihubungi\" di salah satu daftar (Lama tidak balik, Grooming, Hari ini, Pelanggan baru) untuk memulai."}
        </div>
      )}

      <div className="fu-board" data-papan>
        <section className="fu-col" data-tahap-kolom="Baru" aria-label="Baru">
          <div className="fu-col-hd"><b>Baru</b><span data-jumlah>{baru ? angka(baru.lama + baru.grooming + baru.hari_ini + baru.baru) : "—"}</span></div>
          <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{TAHAP_PAPAN[0].arti}</div>
          <div style={{ display: "grid", gap: 4, fontSize: 11.5 }} data-baru>
            {baru ? (
              [["lama", "Lama tidak balik", baru.lama], ["grooming", "Grooming", baru.grooming], ["hari_ini", "Hari ini", baru.hari_ini], ["baru", "Pelanggan baru", baru.baru]].map(([id, label, n]) => (
                <Link key={id as string} href={`/crm/follow-up?tab=${id}`} data-baru-daftar={id as string}>{label} <b>{angka(n as number)}</b></Link>
              ))
            ) : <span style={{ color: "#b45309" }}>Jumlah belum dapat dihitung.</span>}
          </div>
        </section>
        {kolom.map(t => {
          const baris = perTahap(t.id as TahapId);
          const jumlah = papan.tahap[t.id as TahapId];
          return (
            <section key={t.id} className="fu-col" data-tahap-kolom={t.id} aria-label={t.label}>
              <div className="fu-col-hd"><b>{t.label}</b><span data-jumlah>{angka(jumlah)}</span></div>
              <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{t.arti}</div>
              {baris.length === 0 && <div data-kolom-kosong style={{ fontSize: 11, color: "var(--td)" }}>Belum ada.</div>}
              {baris.map(kartu)}
              {jumlah > baris.length && <div style={{ fontSize: 10.5, color: "#b45309" }}>Menampilkan {angka(baris.length)} teratas dari {angka(jumlah)} (maks. {BATAS_KARTU_PER_TAHAP}). Persempit dengan saringan atau unduh Excel.</div>}
            </section>
          );
        })}
      </div>

      {adaTutup && (
        <details className="crm-sec" data-tutup style={{ marginTop: 12 }}>
          <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 12.5 }}>Ditutup (tidak berminat, nomor salah, tidak menjawab): {angka(TAHAP_TUTUP.reduce((a, t) => a + papan.tahap[t.id], 0))}</summary>
          {TAHAP_TUTUP.map(t => (
            <div key={t.id} data-tahap-kolom={t.id} style={{ marginTop: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 700 }}>{t.label} <span style={{ fontWeight: 400, color: "var(--tm)" }}>({angka(papan.tahap[t.id])}) · {t.arti}</span></div>
              <div className="fu-grid" style={{ marginTop: 6 }}>{perTahap(t.id).map(kartu)}</div>
            </div>
          ))}
        </details>
      )}
      <div style={{ fontSize: 10, color: "var(--td)", marginTop: 8 }}>{KETERANGAN_RIWAYAT}</div>

      {pindahKe && <DialogPindah sasaran={pindahKe.s} hariIni={hariIni} onTutup={() => setPindahKe(null)} onSimpan={simpanPindah} />}
      {catatKe && <DialogSudahDihubungi kartu={kartuPemilik(catatKe.k)} tab={tabDariJenis(catatKe.k.jenis)} onTutup={() => setCatatKe(null)} onSimpan={simpanKontak} />}
      {riwayat && <Linimasa r={riwayat} filter={filter} />}
    </>
  );
}
