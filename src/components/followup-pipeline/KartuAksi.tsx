"use client";

import { useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ALASAN_TUTUP, CATATAN_HUBUNGI_NONAKTIF, HASIL_KONTAK, LABEL_HUBUNGI_NONAKTIF, MAKS_CATATAN_TUTUP, SALURAN, STATUS_TERBUKA, hubungiNonaktif, tautanWa, type Hasil, type Kartu,
} from "@/lib/followup-pipeline";

// Kartu pelanggan: Salin naskah, Buka WhatsApp (milik petugas sendiri), Hubungi (NONAKTIF sampai pengirim siap), Catat hasil.
// Tanpa elemen <form>: Enter di kolom isian tidak pernah mengirim apa pun; hanya tombol yang ditekan yang bekerja (aturan kamo-enter-submit-form-guard).
type Props = {
  kartu: Kartu;
  catatAksi: (i: { kasus: string; aksi: "salin_naskah" | "buka_wa" }) => Promise<Hasil>;
  catatKontak: (i: { kasus: string; saluran: string; hasil: string; catatan: string; janji: string; kunci: string; kodeTemplate: string | null }) => Promise<Hasil>;
  ambil: (kasus: string) => Promise<Hasil>;
  /** Tutup kasus (daftar bersih). Tanpa prop ini tombolnya tidak tampil. Hak sebenarnya diputuskan database. */
  tutup?: (i: { kasus: string[]; alasan: string; catatan: string }) => Promise<Hasil>;
};

const BANTU_HASIL = "Pilih hasil yang terjadi. Kalau pelanggan sudah membalas, pilih tanggapannya; kontak pertama otomatis ikut tercatat.";
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName !== "TEXTAREA") e.preventDefault(); };
const kunciBaru = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "00000000-0000-4000-8000-" + String(Date.now()).padStart(12, "0"));

export function KartuAksi({ kartu, catatAksi, catatKontak, ambil, tutup }: Props) {
  const router = useRouter();
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string; kode?: string } | null>(null);
  const bantuId = useId();
  const [hasil, setHasil] = useState("");
  const [saluran, setSaluran] = useState("manual_wa");
  const [catatan, setCatatan] = useState("");
  const [janji, setJanji] = useState("");
  const [, mulai] = useTransition();
  const kunci = useRef(kunciBaru());
  const [sibuk, setSibuk] = useState(false);
  const [bukaTutup, setBukaTutup] = useState(false);
  const [alasanTutup, setAlasanTutup] = useState("");
  const [catatanTutup, setCatatanTutup] = useState("");
  const [konfirmasiTutup, setKonfirmasiTutup] = useState(false);

  const terbuka = (STATUS_TERBUKA as readonly string[]).includes(kartu.status);
  const boleh = kartu.siap.boleh && !kartu.is_kontrol && terbuka;
  const naskah = kartu.naskah ?? "";
  const wa = kartu.nomor_penuh_boleh ? tautanWa(kartu.nomor_wa ?? kartu.nomor_penuh, naskah) : null;
  const jalurManualAktif = boleh && !!naskah;

  async function salin() {
    try { await navigator.clipboard.writeText(naskah); setPesan({ ok: true, teks: "Naskah disalin. Tempel di WhatsApp Anda lalu kirim sendiri." }); }
    catch { setPesan({ ok: false, teks: "Browser menolak menyalin. Blok teks naskah lalu salin manual." }); return; }
    if (kartu.nomor_penuh_boleh) void catatAksi({ kasus: kartu.id, aksi: "salin_naskah" });
  }
  function bukaWa() { if (kartu.nomor_penuh_boleh) void catatAksi({ kasus: kartu.id, aksi: "buka_wa" }); }

  function simpan() {
    if (!hasil) { setPesan({ ok: false, teks: "Pilih hasilnya dulu." }); return; }
    setSibuk(true);
    mulai(async () => {
      const r = await catatKontak({ kasus: kartu.id, saluran, hasil, catatan, janji, kunci: kunci.current, kodeTemplate: kartu.template_kode });
      setSibuk(false);
      if (r.ok) {
        const d = r.data as { peringatan?: string | null; status?: string; kontak_otomatis?: boolean } | undefined;
        setPesan({ ok: true, teks: `Tersimpan${d?.kontak_otomatis ? " (pesan terkirim dan balasan pelanggan)" : ""}. Status: ${d?.status ?? "-"}.${d?.peringatan ? " " + d.peringatan : ""}` });
        kunci.current = kunciBaru(); setHasil(""); setCatatan(""); setJanji("");
        router.refresh();
      } else {
        // Gagal (termasuk setengah jalan): isian dan kunci TETAP, jadi menekan Simpan lagi aman diulang (database mengenali kunci yang sama).
        setPesan({ ok: false, teks: r.pesan, kode: r.kode });
        if (r.sebagian) router.refresh();
      }
    });
  }
  function ambilKasus() {
    setSibuk(true);
    mulai(async () => { const r = await ambil(kartu.id); setSibuk(false); setPesan(r.ok ? { ok: true, teks: "Kasus ini sekarang menjadi tugas Anda." } : { ok: false, teks: r.pesan }); if (r.ok) router.refresh(); });
  }

  const bolehTutup = !!tutup && kartu.nomor_penuh_boleh && terbuka && !kartu.is_kontrol;
  const labelTutup = ALASAN_TUTUP.find((a) => a.id === alasanTutup)?.label ?? "";
  function mintaTutup() {
    if (!alasanTutup) { setPesan({ ok: false, teks: "Pilih alasan penutupan dulu." }); return; }
    if (alasanTutup === "lainnya" && catatanTutup.trim().length < 3) { setPesan({ ok: false, teks: "Isi catatan untuk alasan Lainnya (minimal 3 huruf)." }); return; }
    setPesan(null); setKonfirmasiTutup(true);
  }
  function jalankanTutup() {
    if (!tutup || sibuk) return;
    setSibuk(true);
    mulai(async () => {
      const r = await tutup({ kasus: [kartu.id], alasan: alasanTutup, catatan: catatanTutup.trim() });
      setSibuk(false); setKonfirmasiTutup(false);
      if (r.ok) {
        const d = r.data as { berhasil?: number } | undefined;
        if ((d?.berhasil ?? 0) < 1) { setPesan({ ok: false, teks: "Kasus tidak ditutup: sudah tertutup, kelompok pembanding, atau bukan hak Anda. Muat ulang halaman." }); return; }
        setPesan({ ok: true, teks: "Kasus ditutup. Kasus keluar dari daftar kerja dan tetap tersimpan di riwayat." });
        setBukaTutup(false); setAlasanTutup(""); setCatatanTutup(""); router.refresh();
      } else setPesan({ ok: false, teks: r.pesan, kode: r.kode });
    });
  }

  const nonaktif = hubungiNonaktif(kartu.api_wa_aktif);
  return (
    <div onKeyDownCapture={cancelEnter} style={{ display: "grid", gap: 12 }}>
      {kartu.is_kontrol && <div className="p2ban" role="status" style={{ background: "#f3f4f6" }}>Kasus ini kelompok pembanding (kontrol) untuk pengukuran: tidak dihubungi.</div>}
      {kartu.izin === "stop" && <div className="p2ban" role="alert" style={{ background: "#fef2f2", color: "#b91c1c" }}>Pelanggan ini minta STOP. Jangan dihubungi lagi.</div>}
      {!kartu.siap.boleh && kartu.izin !== "stop" && kartu.siap.pesan && <div className="p2ban" role="status" style={{ background: "#fffbeb", color: "#92400e" }}>Belum bisa dihubungi: {kartu.siap.pesan}</div>}
      {kartu.siap.boleh && kartu.siap.peringatan && <div className="p2ban" role="status" style={{ background: "#fffbeb", color: "#92400e" }}>Perhatian: {kartu.siap.peringatan}</div>}

      <section className="crm-sec" aria-label="Naskah">
        <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 4 }}>Naskah saran{kartu.template_kode ? ` (${kartu.template_kode})` : ""}</div>
        {naskah
          ? <pre data-naskah style={{ whiteSpace: "pre-wrap", margin: 0, fontFamily: "inherit", fontSize: 13, background: "#f9fafb", padding: 10, borderRadius: 8 }}>{naskah}</pre>
          : <div style={{ fontSize: 12.5 }}>Naskah untuk segmen ini belum aktif. Minta Owner/Admin Umum mengisinya di Template pesan.</div>}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10, alignItems: "center" }}>
          <button type="button" className="btn-def" onClick={salin} disabled={!jalurManualAktif || !kartu.nomor_penuh_boleh}><i className="ti ti-copy" /> Salin naskah</button>
          {jalurManualAktif && wa
            ? <a className="btn-def" href={wa} target="_blank" rel="noopener noreferrer" onClick={bukaWa}><i className="ti ti-brand-whatsapp" /> Buka WhatsApp</a>
            : <button type="button" className="btn-def" disabled title={!kartu.nomor_penuh_boleh ? "Nomor lengkap hanya untuk petugas yang ditugaskan." : "Belum bisa dihubungi saat ini."}><i className="ti ti-brand-whatsapp" /> Buka WhatsApp</button>}
          <button type="button" className="btn-def" disabled aria-disabled="true" data-hubungi title={CATATAN_HUBUNGI_NONAKTIF}><i className="ti ti-send" /> Hubungi</button>
          {nonaktif && <span data-hubungi-label style={{ fontSize: 11.5, color: "var(--td)" }}>{LABEL_HUBUNGI_NONAKTIF}</span>}
        </div>
        <div style={{ fontSize: 11, color: "var(--td)", marginTop: 6 }}>Satu klik = satu pelanggan. Pesan dikirim sendiri dari WhatsApp Anda; sistem tidak mengirim apa pun di tahap ini.</div>
      </section>

      {!kartu.milik_saya && !kartu.is_kontrol && terbuka && kartu.ditugaskan_ke == null && (
        <button type="button" className="btn-def" onClick={ambilKasus} disabled={sibuk} style={{ justifySelf: "start" }}><i className="ti ti-hand-grab" /> Ambil kasus ini</button>
      )}

      <section className="crm-sec" aria-label="Catat hasil">
        <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>Catat hasil</div>
        <div style={{ display: "grid", gap: 8, maxWidth: 520 }}>
          <label style={{ fontSize: 12 }}>Lewat apa
            <select value={saluran} onChange={(e) => setSaluran(e.target.value)} style={{ display: "block", width: "100%" }}>
              {SALURAN.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
          <label style={{ fontSize: 12 }}>Hasil
            <select value={hasil} onChange={(e) => setHasil(e.target.value)} aria-describedby={bantuId} style={{ display: "block", width: "100%" }}>
              <option value="">Pilih hasil…</option>
              {HASIL_KONTAK.map((h) => <option key={h.id} value={h.id}>{h.label}</option>)}
            </select>
            <span id={bantuId} data-hasil-bantu style={{ display: "block", fontSize: 11, color: "var(--td)", marginTop: 4 }}>{BANTU_HASIL}</span>
          </label>
          {hasil === "janji_datang" && (
            <label style={{ fontSize: 12 }}>Tanggal janji datang
              <input type="date" value={janji} onChange={(e) => setJanji(e.target.value)} style={{ display: "block" }} />
            </label>
          )}
          <label style={{ fontSize: 12 }}>Catatan (opsional, maks 500 huruf)
            <textarea value={catatan} onChange={(e) => setCatatan(e.target.value)} maxLength={500} rows={3} style={{ display: "block", width: "100%" }} />
          </label>
          <div><button type="button" className="btn-acc" onClick={simpan} disabled={sibuk || !hasil}><i className="ti ti-check" /> Simpan hasil</button></div>
        </div>
      </section>
      {bolehTutup && (
        <section className="crm-sec" aria-label="Tutup kasus">
          {!bukaTutup
            ? <button type="button" className="btn-def" onClick={() => setBukaTutup(true)}><i className="ti ti-circle-x" /> Tutup kasus</button>
            : (
              <div style={{ display: "grid", gap: 8, maxWidth: 520 }}>
                <div style={{ fontWeight: 600, fontSize: 13 }}>Tutup kasus</div>
                <div style={{ fontSize: 11, color: "var(--td)" }}>Pakai bila pelanggan sudah ditangani. Kasus keluar dari daftar kerja, tetap tersimpan di riwayat; siapa dan kapan menutup tercatat.</div>
                <label style={{ fontSize: 12 }}>Alasan
                  <select aria-label="Alasan penutupan" value={alasanTutup} onChange={(e) => { setAlasanTutup(e.target.value); setKonfirmasiTutup(false); }} style={{ display: "block", width: "100%" }}>
                    <option value="">Pilih alasan…</option>
                    {ALASAN_TUTUP.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                </label>
                <label style={{ fontSize: 12 }}>Catatan ({alasanTutup === "lainnya" ? "wajib" : "opsional"}, maks {MAKS_CATATAN_TUTUP} huruf)
                  <textarea aria-label="Catatan penutupan" value={catatanTutup} onChange={(e) => { setCatatanTutup(e.target.value); setKonfirmasiTutup(false); }} maxLength={MAKS_CATATAN_TUTUP} rows={2} style={{ display: "block", width: "100%" }} />
                </label>
                {konfirmasiTutup
                  ? (
                    <div data-tutup-konfirmasi role="alertdialog" aria-label="Konfirmasi tutup kasus" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", borderRadius: 8, padding: 10, fontSize: 12.5 }}>
                      <div>Tutup kasus ini dengan alasan <b>{labelTutup}</b>?</div>
                      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                        <button type="button" className="btn-acc" onClick={jalankanTutup} disabled={sibuk}>Ya, tutup kasus</button>
                        <button type="button" className="btn-def" onClick={() => setKonfirmasiTutup(false)} disabled={sibuk}>Batal</button>
                      </div>
                    </div>
                  )
                  : (
                    <div style={{ display: "flex", gap: 8 }}>
                      <button type="button" className="btn-def" onClick={mintaTutup} disabled={sibuk}><i className="ti ti-circle-x" /> Tutup kasus ini</button>
                      <button type="button" className="btn-def" onClick={() => { setBukaTutup(false); setAlasanTutup(""); setCatatanTutup(""); }}>Batal</button>
                    </div>
                  )}
              </div>
            )}
        </section>
      )}
      {pesan && <div role={pesan.ok ? "status" : "alert"} title={pesan.ok ? undefined : pesan.kode || undefined} className="p2ban" style={{ background: pesan.ok ? "#ecfdf5" : "#fef2f2", color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</div>}
    </div>
  );
}
