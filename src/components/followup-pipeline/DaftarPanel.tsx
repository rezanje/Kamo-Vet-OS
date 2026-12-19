"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ALASAN_TUTUP, HALAMAN_PIPELINE, MAKS_CATATAN_TUTUP, STATUS_TERBUKA, ringkasAlasan, tanggalPendek, type BarisKerja, type Hasil } from "@/lib/followup-pipeline";

// Tabel daftar kerja + (Owner/Admin Umum/Admin pusat) penugasan beberapa kasus ke satu petugas + (Owner/Admin Umum) Tutup kasus untuk yang dicentang. Penugasan BUKAN pengiriman: tidak ada pesan terkirim dari sini.
// Tutup kasus = dua langkah (Tutup -> konfirmasi "Ya, tutup N kasus"); mengubah centang atau alasan membatalkan konfirmasi. Tanpa <form>: Enter tidak menjalankan apa pun.
type Petugas = { user_id: string; nama: string; cabang: string[] };
type Props = {
  baris: BarisKerja[]; bolehTugaskan: boolean; petugas: Petugas[];
  tugaskan: (i: { kasus: string[]; user: string | null }) => Promise<Hasil>;
  /** Owner / Admin Umum. Tanpa `tutup` panel tidak tampil. Hak sebenarnya tetap diputuskan database per kasus. */
  bolehTutup?: boolean;
  tutup?: (i: { kasus: string[]; alasan: string; catatan: string }) => Promise<Hasil>;
};
const cancelEnter = (e: React.KeyboardEvent) => { if (e.key === "Enter") e.preventDefault(); };
const warnaStatus: Record<string, string> = { Terdeteksi: "#6b7280", Ditugaskan: "#2563eb", Dihubungi: "#d97706", "Tertarik/Janji": "#7c3aed", Datang: "#047857", Ulang: "#047857", Ditolak: "#b91c1c", Ditutup: "#6b7280" };

export function DaftarPanel({ baris, bolehTugaskan, petugas, tugaskan, bolehTutup = false, tutup }: Props) {
  const router = useRouter();
  const [pilih, setPilih] = useState<Set<string>>(new Set());
  const [user, setUser] = useState("");
  const [pesan, setPesan] = useState<{ ok: boolean; teks: string } | null>(null);
  const [sibuk, setSibuk] = useState(false);
  const [, mulai] = useTransition();
  const [alasan, setAlasan] = useState("");
  const [catatan, setCatatan] = useState("");
  const [konfirmasi, setKonfirmasi] = useState(false);
  const [pesanTutup, setPesanTutup] = useState<{ ok: boolean; teks: string; kode?: string } | null>(null);
  const panelTutup = bolehTutup && !!tutup;
  const bisaDipilih = (b: BarisKerja) => (bolehTugaskan || panelTutup) && b.is_kontrol !== true && (STATUS_TERBUKA as readonly string[]).includes(b.status);
  const dapatDipilih = baris.filter(bisaDipilih);
  const semuaDipilih = dapatDipilih.length > 0 && dapatDipilih.every((b) => pilih.has(b.id));
  const ubah = (id: string) => { setKonfirmasi(false); setPilih((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }); };
  const ubahSemua = () => { setKonfirmasi(false); setPilih((s) => { const n = new Set(s); if (dapatDipilih.every((b) => n.has(b.id))) dapatDipilih.forEach((b) => n.delete(b.id)); else dapatDipilih.forEach((b) => n.add(b.id)); return n; }); };
  const labelAlasan = ALASAN_TUTUP.find((a) => a.id === alasan)?.label ?? "";

  function mintaTutup() {
    setPesanTutup(null);
    if (pilih.size === 0) { setPesanTutup({ ok: false, teks: "Centang minimal satu pelanggan." }); return; }
    if (!alasan) { setPesanTutup({ ok: false, teks: "Pilih alasan penutupan dulu." }); return; }
    if (alasan === "lainnya" && catatan.trim().length < 3) { setPesanTutup({ ok: false, teks: "Isi catatan untuk alasan Lainnya (minimal 3 huruf)." }); return; }
    setKonfirmasi(true);
  }
  function jalankanTutup() {
    if (!tutup || sibuk) return;
    const kasus = baris.filter((b) => pilih.has(b.id)).map((b) => b.id);
    setSibuk(true);
    mulai(async () => {
      const r = await tutup({ kasus, alasan, catatan: catatan.trim() });
      setSibuk(false); setKonfirmasi(false);
      if (r.ok) {
        const d = r.data as { berhasil?: number; dilewati?: number } | undefined;
        setPesanTutup({ ok: true, teks: `${d?.berhasil ?? 0} kasus ditutup${d?.dilewati ? `, ${d.dilewati} dilewati (kelompok pembanding, sudah tertutup, atau bukan hak Anda)` : ""}.` });
        setPilih(new Set()); setAlasan(""); setCatatan(""); router.refresh();
      } else setPesanTutup({ ok: false, teks: r.pesan, kode: r.kode });
    });
  }

  function jalankan() {
    if (pilih.size === 0) { setPesan({ ok: false, teks: "Centang minimal satu pelanggan." }); return; }
    setSibuk(true);
    mulai(async () => {
      const r = await tugaskan({ kasus: [...pilih], user: user || null });
      setSibuk(false);
      if (r.ok) {
        const d = r.data as { berhasil?: number; dilewati?: number } | undefined;
        setPesan({ ok: true, teks: `${d?.berhasil ?? 0} kasus diproses${d?.dilewati ? `, ${d.dilewati} dilewati (cabang petugas tidak cocok, kontrol, atau sudah dihubungi)` : ""}.` });
        setPilih(new Set()); router.refresh();
      } else setPesan({ ok: false, teks: r.pesan });
    });
  }

  return (
    <div onKeyDownCapture={cancelEnter}>
      {panelTutup && (
        <section className="crm-sec" aria-label="Tutup kasus" style={{ marginBottom: 8, display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 12 }}>{pilih.size} dipilih</span>
            <select aria-label="Alasan penutupan" value={alasan} onChange={(e) => { setAlasan(e.target.value); setKonfirmasi(false); }}>
              <option value="">Alasan penutupan…</option>
              {ALASAN_TUTUP.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
            <input aria-label="Catatan penutupan" value={catatan} onChange={(e) => { setCatatan(e.target.value); setKonfirmasi(false); }} maxLength={MAKS_CATATAN_TUTUP} placeholder={alasan === "lainnya" ? "Catatan (wajib)" : "Catatan (opsional)"} style={{ minWidth: 220 }} />
            <button type="button" className="btn-def" onClick={mintaTutup} disabled={sibuk}><i className="ti ti-circle-x" /> Tutup kasus yang dicentang</button>
          </div>
          {konfirmasi && (
            <div data-tutup-konfirmasi role="alertdialog" aria-label="Konfirmasi tutup kasus" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", borderRadius: 8, padding: 10, fontSize: 12.5 }}>
              <div>Tutup <b>{pilih.size} kasus</b> dengan alasan <b>{labelAlasan}</b>? Kasus keluar dari daftar kerja, tetapi tetap tersimpan di riwayat dan laporan. Siapa dan kapan menutup tercatat.</div>
              <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
                <button type="button" className="btn-acc" onClick={jalankanTutup} disabled={sibuk}>Ya, tutup {pilih.size} kasus</button>
                <button type="button" className="btn-def" onClick={() => setKonfirmasi(false)} disabled={sibuk}>Batal</button>
              </div>
            </div>
          )}
          {pesanTutup && <div data-tutup-pesan role={pesanTutup.ok ? "status" : "alert"} title={pesanTutup.ok ? undefined : pesanTutup.kode || undefined} style={{ fontSize: 12, color: pesanTutup.ok ? "#047857" : "#b91c1c" }}>{pesanTutup.teks}</div>}
        </section>
      )}
      {bolehTugaskan && (
        <div className="crm-sec" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 8 }}>
          <span style={{ fontSize: 12 }}>{pilih.size} dipilih</span>
          <select aria-label="Petugas" value={user} onChange={(e) => setUser(e.target.value)}>
            <option value="">Lepas penugasan (tanpa petugas)</option>
            {petugas.map((p) => <option key={p.user_id} value={p.user_id}>{p.nama} ({p.cabang.join(", ") || "tanpa cabang"})</option>)}
          </select>
          <button type="button" className="btn-def" onClick={jalankan} disabled={sibuk || pilih.size === 0}><i className="ti ti-user-check" /> Tugaskan yang dicentang</button>
          {pesan && <span role={pesan.ok ? "status" : "alert"} style={{ fontSize: 12, color: pesan.ok ? "#047857" : "#b91c1c" }}>{pesan.teks}</span>}
        </div>
      )}
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ width: "100%", fontSize: 12.5 }}>
          <thead>
            <tr>{(bolehTugaskan || panelTutup) && <th>{panelTutup && dapatDipilih.length > 0 && <input type="checkbox" aria-label="Pilih semua di halaman" checked={semuaDipilih} onChange={ubahSemua} />}</th>}<th>Pelanggan</th><th>Hewan</th><th>Alasan</th><th>Cabang</th><th>Status</th><th>Petugas</th><th>Jatuh tempo</th><th /></tr>
          </thead>
          <tbody>
            {baris.length === 0 && <tr><td colSpan={9} style={{ padding: 14, color: "var(--td)" }}>Tidak ada kasus dengan saringan ini.</td></tr>}
            {baris.map((b) => (
              <tr key={b.id} data-kasus={b.id}>
                {(bolehTugaskan || panelTutup) && <td>{bisaDipilih(b) && <input type="checkbox" aria-label={`Pilih ${b.nama}`} checked={pilih.has(b.id)} onChange={() => ubah(b.id)} />}</td>}
                <td><b>{b.nama}</b><div style={{ fontSize: 11, color: "var(--td)" }}>{b.hp ?? "-"}{b.izin === "stop" && <span style={{ color: "#b91c1c", fontWeight: 700 }}> · STOP</span>}</div></td>
                <td>{b.hewan ?? "-"}</td>
                <td><span title={b.tujuan ?? ""}>{b.segmen}: {b.segmen_nama}</span><div style={{ fontSize: 11, color: "var(--td)" }}>{ringkasAlasan(b.alasan, b.perkiraan)}</div></td>
                <td>{b.cabang}</td>
                <td><span style={{ color: warnaStatus[b.status_efektif] ?? "inherit", fontWeight: 600 }}>{b.status_efektif}</span>{b.menunggu === true && <span title="Menunggu balasan atau kedatangan pelanggan; kembali otomatis ke Perlu dikerjakan" style={{ color: "var(--td)" }}> · menunggu</span>}{b.is_kontrol === true && <span title="Kelompok pembanding"> · kontrol</span>}</td>
                <td>{b.ditugaskan_nama ?? "-"}{b.milik_saya && <span style={{ color: "#2563eb" }}> (saya)</span>}</td>
                <td>{tanggalPendek(b.jatuh_tempo)}</td>
                <td><Link prefetch={false} href={`${HALAMAN_PIPELINE}/kartu/${b.id}`} className="btn-def">Buka kartu</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
