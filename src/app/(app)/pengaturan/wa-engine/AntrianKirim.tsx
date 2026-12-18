"use client";

// Layar Antrian Kirim WA. Aturan yang dijaga di sini (dan di database):
//  - Tidak ada <form>: semua penulis adalah tombol type="button"; Enter di isian TIDAK pernah menekan apa pun.
//  - SATU klik "Kirim" = SATU pesan dijadwalkan. "Kirim yang dicentang" selalu lewat dialog konfirmasi dengan jumlah.
//  - Menekan hanya memasukkan ke jadwal; jeda, kuota, jam kirim, STOP dijaga database dan pengirim di server.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { NumberInput } from "@/components/NumberInput";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { kalimatKonfirmasi, kalimatKuota, labelJadwal, type Pratinjau, type RingkasPengirim } from "@/lib/wa-antrian";
import { aturAksi, aturKuotaNomorAksi, batalAksi, hentikanAksi, lanjutkanAksi, pratinjauAksi, tekanBanyakAksi, tekanSatuAksi } from "./antrian-actions";

export type BarisAntrian = {
  id: string; jalur: "retensi" | "tagihan" | "struk" | "duka"; trigger_key: string; status: "draf" | "menunggu" | "mengirim" | "dikirim" | "gagal" | "dibatalkan";
  phone: string; message: string; dibuat_pada: string; dijadwalkan_pada: string | null; error: string | null; hasil_tidak_pasti: boolean; alasan_batal: string | null;
  pelanggan: string | null; cabang: string | null; ditekan_oleh_nama: string | null; ditekan_pada: string | null;
};
export type SettingAntrian = { hentikan_semua: boolean; hentikan_alasan: string | null; kuota_harian_bawaan: number; jeda_min_menit: number; jeda_maks_menit: number; jam_mulai: number; jam_selesai: number };
export type NomorPutus = { sender_id: string; nama: string | null; nomor: string | null; alasan: string; menunggu: number };
export type RiwayatSetting = { id: number; kolom: string; nilai_lama: string | null; nilai_baru: string | null; waktu: string; oleh_nama: string | null; objek: string };
export type PropsAntrian = {
  baris: BarisAntrian[]; setting: SettingAntrian; pengirim: RingkasPengirim[]; putus: NomorPutus[]; riwayat: RiwayatSetting[]; bolehAtur: boolean; bolehLanjutkan: boolean;
};

const JALUR: Record<string, string> = { retensi: "Pengingat", tagihan: "Tagihan", struk: "Struk", duka: "WA duka" };
const STATUS: Record<string, string> = { draf: "Perlu dikirim", menunggu: "Dijadwalkan", mengirim: "Sedang dikirim", dikirim: "Terkirim", gagal: "Gagal", dibatalkan: "Dibatalkan" };
const KOLOM: Record<string, string> = { kuota_harian_bawaan: "Kuota harian bawaan", jeda_min_menit: "Jeda minimal (menit)", jeda_maks_menit: "Jeda maksimal (menit)", jam_mulai: "Jam mulai", jam_selesai: "Jam selesai", kuota_harian: "Kuota nomor", hentikan_semua: "Hentikan semua", hentikan_alasan: "Alasan henti" };
const samarkan = (nomor: string) => (nomor.length > 8 ? `${nomor.slice(0, 4)}••••${nomor.slice(-4)}` : nomor);
const MAKS_PILIH = 100;

export function AntrianKirim(props: PropsAntrian) {
  const { baris, setting, pengirim, putus, riwayat, bolehAtur, bolehLanjutkan } = props;
  const router = useRouter();
  const [sibuk, mulaiTransisi] = useTransition();
  const [tab, setTab] = useState<"draf" | "menunggu" | "selesai">("draf");
  const [jalur, setJalur] = useState<"semua" | "retensi" | "tagihan">("semua");
  const [pilih, setPilih] = useState<Set<string>>(new Set());
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [dialog, setDialog] = useState<{ ids: string[]; teks: string[]; bisa: boolean } | null>(null);
  const [konfirHenti, setKonfirHenti] = useState(false);
  const [alasanHenti, setAlasanHenti] = useState("");
  const [nilai, setNilai] = useState({ kuota: String(setting.kuota_harian_bawaan), min: String(setting.jeda_min_menit), maks: String(setting.jeda_maks_menit), mulai: String(setting.jam_mulai), selesai: String(setting.jam_selesai) });
  const [kuotaNomor, setKuotaNomor] = useState<Record<string, string>>({});

  const tampil = useMemo(() => baris.filter((b) => (jalur === "semua" || b.jalur === jalur)
    && (tab === "draf" ? b.status === "draf" : tab === "menunggu" ? b.status === "menunggu" || b.status === "mengirim" : ["dikirim", "gagal", "dibatalkan"].includes(b.status))), [baris, jalur, tab]);
  const hitung = (s: string[]) => baris.filter((b) => s.includes(b.status)).length;
  const dapatDipilih = tampil.filter((b) => b.status === "draf");
  const terpilihTampil = [...pilih].filter((id) => dapatDipilih.some((b) => b.id === id));

  const selesai = (r: { ok: boolean; pesan: string }) => { setPesan({ ok: r.ok, teks: r.pesan }); router.refresh(); };

  function kirimSatu(id: string) {
    mulaiTransisi(async () => { selesai(await tekanSatuAksi(id)); setPilih((p) => { const n = new Set(p); n.delete(id); return n; }); });
  }
  function bukaKonfirmasi() {
    const ids = terpilihTampil.slice(0, MAKS_PILIH);
    if (!ids.length) return;
    mulaiTransisi(async () => {
      const r = await pratinjauAksi(ids);
      if (!r.ok || !r.pratinjau) { setPesan({ ok: false, teks: r.pesan || "Pratinjau belum bisa dibuat." }); return; }
      const teks = kalimatKonfirmasi(r.pratinjau as Pratinjau, setting);
      setDialog({ ids, teks, bisa: r.pratinjau.jumlah_ok > 0 });
    });
  }
  function yaKirim() {
    if (!dialog) return;
    const { ids } = dialog; setDialog(null);
    mulaiTransisi(async () => { const r = await tekanBanyakAksi(ids, ids.length); selesai(r); if (r.ok) setPilih(new Set()); });
  }
  const sebabKosong = tab === "draf" ? "Tidak ada pesan yang perlu dikirim. Daftar disiapkan otomatis tiap pagi, atau tekan Siapkan daftar sekarang di pengaturan." : "Tidak ada pesan.";

  return (
    <div onKeyDownCapture={jagaEnterForm} data-antrian-kirim>
      {setting.hentikan_semua && <div className="p2ban" role="alert" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
        <i className="ti ti-player-pause" /> <b>PENGIRIMAN WA DIHENTIKAN.</b> Tidak ada pesan yang terkirim dan tombol Kirim ditolak.{setting.hentikan_alasan ? ` Alasan: ${setting.hentikan_alasan}.` : ""}
        {bolehLanjutkan ? <> <button type="button" className="btn-acc" disabled={sibuk} onClick={() => mulaiTransisi(async () => selesai(await lanjutkanAksi()))}>Lanjutkan pengiriman</button></> : " Hanya Owner/Admin yang bisa melanjutkan."}
      </div>}
      {putus.length > 0 && <div className="p2ban" role="alert" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }} data-nomor-putus>
        <i className="ti ti-plug-off" /> <b>Nomor WA putus:</b> {putus.map((p) => `${p.nama ?? p.nomor ?? "nomor"} (${p.alasan}${p.menunggu ? `, ${p.menunggu} pesan menunggu` : ""})`).join("; ")}. Pesan di nomor itu tidak terkirim sampai tersambung lagi.
      </div>}
      {pesan && <div className="p2ban" role="status" style={pesan.ok ? { background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" } : { background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>{pesan.teks}</div>}

      <div className="crm-sec">
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#2563eb", marginBottom: 8 }}>KUOTA HARI INI PER NOMOR</div>
        {pengirim.length === 0 ? <p style={{ fontSize: 11.5 }}>Belum ada nomor pengirim. Sambungkan di tab Nomor WA.</p> : <table className="tbl" style={{ width: "100%", fontSize: 11.5 }}><tbody>
          {pengirim.map((p) => <tr key={p.id}>
            <td>{p.nama ?? "-"}{p.nomor ? ` (+${p.nomor})` : ""}</td>
            <td><span className={`bge ${p.status === "ready" ? "g" : "r"}`}>{p.status === "ready" ? "Tersambung" : p.status}</span></td>
            <td data-kuota>{kalimatKuota(p)}</td>
            <td>{p.menunggu} dijadwalkan{p.jadwal_berikut ? `, berikut ${labelJadwal(p.jadwal_berikut)}` : ""}</td>
          </tr>)}
        </tbody></table>}
        <p style={{ fontSize: 10.5, color: "var(--tm)", marginTop: 6 }}>Pesan dikirim satu per satu, berjeda {setting.jeda_min_menit}-{setting.jeda_maks_menit} menit per nomor, jam {String(setting.jam_mulai).padStart(2, "0")}.00-{String(setting.jam_selesai).padStart(2, "0")}.00 WIB, maks {setting.kuota_harian_bawaan}/hari/nomor (kecuali diubah per nomor). Pesan yang melewati kuota menunggu hari kirim berikutnya.</p>
      </div>

      <div style={{ display: "flex", gap: 6, margin: "12px 0 8px", flexWrap: "wrap", alignItems: "center" }}>
        {(["draf", "menunggu", "selesai"] as const).map((t) => <button key={t} type="button" className={tab === t ? "btn-acc" : "btn-def"} onClick={() => { setTab(t); setPilih(new Set()); }}>
          {t === "draf" ? `Perlu dikirim (${hitung(["draf"])})` : t === "menunggu" ? `Dijadwalkan (${hitung(["menunggu", "mengirim"])})` : "Riwayat terbaru"}</button>)}
        <span style={{ flex: 1 }} />
        {(["semua", "retensi", "tagihan"] as const).map((j) => <button key={j} type="button" className={jalur === j ? "btn-acc" : "btn-def"} onClick={() => { setJalur(j); setPilih(new Set()); }}>{j === "semua" ? "Semua" : JALUR[j]}</button>)}
      </div>

      {tab === "draf" && <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn-def" disabled={sibuk || !dapatDipilih.length} onClick={() => setPilih(new Set(dapatDipilih.slice(0, MAKS_PILIH).map((b) => b.id)))}>Centang semua yang tampil{dapatDipilih.length > MAKS_PILIH ? ` (maks ${MAKS_PILIH})` : ""}</button>
        <button type="button" className="btn-def" disabled={sibuk || !pilih.size} onClick={() => setPilih(new Set())}>Kosongkan centang</button>
        <button type="button" className="btn-acc" disabled={sibuk || !terpilihTampil.length || setting.hentikan_semua} onClick={bukaKonfirmasi} data-kirim-dicentang>Kirim yang dicentang ({terpilihTampil.length})</button>
      </div>}

      <table className="tbl" style={{ width: "100%", fontSize: 11.5 }}>
        <thead><tr>{tab === "draf" && <th />}<th>Pelanggan</th><th>Jenis</th><th>Pesan</th><th>Cabang</th><th>{tab === "draf" ? "Dibuat" : "Jadwal / hasil"}</th><th /></tr></thead>
        <tbody>
          {tampil.length === 0 && <tr><td colSpan={7} style={{ padding: 14, color: "var(--tm)" }}>{sebabKosong}</td></tr>}
          {tampil.map((b) => <tr key={b.id} data-baris={b.id}>
            {tab === "draf" && <td><input type="checkbox" aria-label={`Centang pesan untuk ${b.pelanggan ?? "pelanggan"}`} checked={pilih.has(b.id)} onChange={() => setPilih((p) => { const n = new Set(p); if (n.has(b.id)) n.delete(b.id); else n.add(b.id); return n; })} /></td>}
            <td>{b.pelanggan ?? "-"}<div style={{ fontSize: 10, color: "var(--tm)" }}>{samarkan(b.phone)}</div></td>
            <td>{JALUR[b.jalur] ?? b.jalur}</td>
            <td><details><summary>{b.message.slice(0, 70)}{b.message.length > 70 ? "…" : ""}</summary><pre style={{ whiteSpace: "pre-wrap", fontSize: 11 }}>{b.message}</pre></details></td>
            <td>{b.cabang ?? "Pusat"}</td>
            <td>{b.status === "draf" ? labelJadwal(b.dibuat_pada) : b.status === "menunggu" ? <>dijadwalkan {labelJadwal(b.dijadwalkan_pada)}{b.ditekan_oleh_nama ? <div style={{ fontSize: 10, color: "var(--tm)" }}>ditekan {b.ditekan_oleh_nama}</div> : null}</>
              : <><span className={`bge ${b.status === "dikirim" ? "g" : b.status === "gagal" ? "r" : "b"}`}>{STATUS[b.status]}</span>{b.hasil_tidak_pasti ? " (hasil tidak pasti: cek HP pengirim)" : ""}{b.error ? <div style={{ fontSize: 10, color: "#b91c1c" }}>{b.error}</div> : null}{b.alasan_batal ? <div style={{ fontSize: 10 }}>{b.alasan_batal}</div> : null}</>}</td>
            <td style={{ whiteSpace: "nowrap" }}>
              {b.status === "draf" && <button type="button" className="btn-acc" disabled={sibuk || setting.hentikan_semua} onClick={() => kirimSatu(b.id)} data-kirim-satu={b.id}>Kirim</button>}
              {(b.status === "draf" || b.status === "menunggu") && <> <button type="button" className="btn-def" disabled={sibuk} onClick={() => mulaiTransisi(async () => selesai(await batalAksi(b.id, "dibatalkan admin")))} data-batal={b.id}>Batalkan</button></>}
            </td>
          </tr>)}
        </tbody>
      </table>

      <div className="crm-sec" style={{ marginTop: 14 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#b91c1c", marginBottom: 8 }}>HENTIKAN SEMUA</div>
        {!konfirHenti ? <button type="button" className="btn-def" disabled={sibuk || setting.hentikan_semua} onClick={() => setKonfirHenti(true)}>Hentikan semua pengiriman WA…</button> : <div role="alertdialog" aria-label="Konfirmasi hentikan semua">
          <p style={{ fontSize: 11.5 }}>Semua pesan yang dijadwalkan berhenti terkirim sampai Owner/Admin melanjutkan. Yakin?</p>
          <input type="text" placeholder="Alasan (opsional)" value={alasanHenti} maxLength={300} onChange={(e) => setAlasanHenti(e.target.value)} style={{ width: 280 }} />{" "}
          <button type="button" className="btn-acc" disabled={sibuk} onClick={() => mulaiTransisi(async () => { selesai(await hentikanAksi(alasanHenti)); setKonfirHenti(false); setAlasanHenti(""); })}>Ya, hentikan semua</button>{" "}
          <button type="button" className="btn-def" onClick={() => setKonfirHenti(false)}>Batal</button>
        </div>}
      </div>

      <div className="crm-sec" style={{ marginTop: 14 }} data-batas-kirim>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#2563eb", marginBottom: 8 }}>BATAS KIRIM {bolehAtur ? "" : "(hanya Owner/Admin yang mengubah)"}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 8 }}>
          {([["kuota", "Kuota harian bawaan per nomor (1-100)"], ["min", "Jeda minimal (menit, min 4)"], ["maks", "Jeda maksimal (menit)"], ["mulai", "Jam mulai (WIB)"], ["selesai", "Jam selesai (WIB)"]] as const).map(([k, label]) =>
            <label key={k} style={{ fontSize: 11 }}>{label}<NumberInput type="number" inputMode="numeric" value={nilai[k]} disabled={!bolehAtur} onChange={(e) => setNilai((n) => ({ ...n, [k]: e.target.value }))} style={{ width: "100%" }} /></label>)}
        </div>
        <p style={{ fontSize: 10.5, color: "var(--tm)" }}>Aturan keras: kuota 1-100 per nomor, jeda tidak pernah di bawah 4 menit dan rata-rata minimal 5 menit. Perubahan tercatat (siapa, kapan, nilai lama dan baru).</p>
        {bolehAtur && <button type="button" className="btn-acc" disabled={sibuk} onClick={() => mulaiTransisi(async () => selesai(await aturAksi({
          kuota_harian_bawaan: Number(nilai.kuota), jeda_min_menit: Number(nilai.min), jeda_maks_menit: Number(nilai.maks), jam_mulai: Number(nilai.mulai), jam_selesai: Number(nilai.selesai) })))}>Simpan batas kirim</button>}
        {bolehAtur && pengirim.length > 0 && <div style={{ marginTop: 10 }}>
          <div style={{ fontSize: 11, fontWeight: 700 }}>Kuota per nomor (kosong = ikut bawaan)</div>
          {pengirim.map((p) => <div key={p.id} style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 4, fontSize: 11.5 }}>
            <span style={{ minWidth: 220 }}>{p.nama ?? p.nomor ?? p.id}</span>
            <NumberInput type="number" inputMode="numeric" min={1} max={100} placeholder={String(setting.kuota_harian_bawaan)} value={kuotaNomor[p.id] ?? ""} onChange={(e) => setKuotaNomor((k) => ({ ...k, [p.id]: e.target.value }))} style={{ width: 90 }} />
            <button type="button" className="btn-def" disabled={sibuk} onClick={() => mulaiTransisi(async () => { const t = (kuotaNomor[p.id] ?? "").trim(); selesai(await aturKuotaNomorAksi(p.id, t === "" ? null : Number(t))); })}>Simpan</button>
          </div>)}
        </div>}
        {riwayat.length > 0 && <details style={{ marginTop: 10 }}><summary style={{ fontSize: 11.5 }}>Riwayat perubahan batas ({riwayat.length} terakhir)</summary>
          <ul style={{ fontSize: 11, margin: "6px 0 0 16px" }}>{riwayat.map((r) => <li key={r.id}>{new Date(r.waktu).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} · {r.oleh_nama ?? "Sistem/database"} · {KOLOM[r.kolom] ?? r.kolom}: {r.nilai_lama ?? "(kosong)"} → {r.nilai_baru ?? "(kosong)"}</li>)}</ul></details>}
      </div>

      {dialog && <div role="dialog" aria-modal="true" aria-label="Konfirmasi kirim" style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 60 }}>
        <div style={{ background: "#fff", borderRadius: 12, padding: 18, maxWidth: 520, width: "92%" }}>
          <div style={{ fontWeight: 800, marginBottom: 8 }}>Konfirmasi kirim</div>
          {dialog.teks.map((t, i) => <p key={i} style={{ fontSize: 12.5, margin: "0 0 8px" }}>{t}</p>)}
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button type="button" className="btn-def" autoFocus onClick={() => setDialog(null)}>Batal</button>
            <button type="button" className="btn-acc" disabled={!dialog.bisa || sibuk} onClick={yaKirim}>Ya, kirim</button>
          </div>
        </div>
      </div>}
    </div>
  );
}
