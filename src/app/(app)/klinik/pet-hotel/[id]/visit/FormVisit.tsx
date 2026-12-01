"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import {
  BATAS, JENIS_VISIT, OPSI_BAB_PH, OPSI_BAK_PH, OPSI_KONDISI_PH, OPSI_MAKAN_HABIS, OPSI_MINUM_PH, datetimeLokalWIB, jenisMedia, periksaBerkasPilihan, type MediaMasuk,
} from "@/lib/pet-hotel";
import { bersihkanUnggahan, periksaVideo, unggahMedia, type BerkasPilihan } from "@/lib/pet-hotel-media";
import { catatVisit } from "../../actions";
import { PetHotelGaya } from "../../PetHotelGaya";

type Paramedis = { id: string; nama: string };

/**
 * Catat Visit: ketuk tugas di papan (slot) atau catat visit lain. Foto dikompres di browser (EXIF/lokasi terbuang) lalu diunggah ke
 * bucket PRIVAT; server menyimpan visit + metadata berkas dalam satu transaksi. Galat tidak menghapus isian maupun foto yang dipilih.
 */
export function FormVisit({ stayId, branchId, requestKey, tanggal, slot, jamSlot, paramedis, porsiBawaan, waktuAwal, backHref }: {
  stayId: string; branchId: string; requestKey: string; tanggal: string; slot: number | null; jamSlot: string | null; paramedis: Paramedis[]; porsiBawaan: string; waktuAwal: string; backHref: string;
}) {
  const [lewati, setLewati] = useState(false);
  const [berkas, setBerkas] = useState<BerkasPilihan[]>([]);
  const [galat, setGalat] = useState<string | null>(null);
  const [kerja, setKerja] = useState<string | null>(null);
  const [pending, mulai] = useTransition();
  const [waktuUbah, setWaktuUbah] = useState<string | null>(null);   // null = belum disentuh staf
  const waktu = waktuUbah ?? waktuAwal;
  const inputRef = useRef<HTMLInputElement>(null);
  const sudahVideo = berkas.filter((b) => b.jenis === "video").length;
  useEffect(() => () => berkas.forEach((b) => URL.revokeObjectURL(b.pratinjau)), [berkas]);

  async function pilih(files: FileList | null) {
    if (!files?.length) return;
    setGalat(null);
    let baru = [...berkas];
    for (const file of Array.from(files)) {
      const jenis = jenisMedia(file.type);
      if (!jenis) { setGalat("Hanya foto atau video yang bisa dilampirkan."); continue; }
      if (baru.length >= BATAS.mediaMaks) { setGalat(`Paling banyak ${BATAS.mediaMaks} foto/video per visit.`); break; }
      const masalah = periksaBerkasPilihan(file, baru.filter((b) => b.jenis === "video").length);
      if (masalah) { setGalat(masalah); continue; }
      if (jenis === "video") {
        const m = await periksaVideo(file);
        if (m) { setGalat(m); continue; }
      }
      baru = [...baru, { id: crypto.randomUUID(), file, jenis, pratinjau: URL.createObjectURL(file) }];
    }
    setBerkas(baru);
    if (inputRef.current) inputRef.current.value = "";
  }

  function kirim(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    // Waktu yang tidak disentuh = saat tombol Simpan ditekan (bukan saat halaman dibuka), selama tanggal visit = hari ini.
    if (waktuUbah === null) { const kini = datetimeLokalWIB(new Date()); data.set("waktu", kini.slice(0, 10) === tanggal ? kini : waktuAwal); }
    setGalat(null);
    mulai(async () => {
      const db = createClient();
      const diunggah: MediaMasuk[] = [];
      try {
        for (let i = 0; i < berkas.length; i++) {
          setKerja(`Mengunggah ${i + 1} dari ${berkas.length}…`);
          diunggah.push(await unggahMedia(db, branchId, stayId, berkas[i]));
        }
        setKerja("Menyimpan visit…");
        data.set("media", JSON.stringify(diunggah));
        const hasil = await catatVisit(data);   // berhasil = pindah halaman (redirect); kembali ke sini hanya bila ada galat
        if (hasil?.error) {
          setGalat(hasil.error);
          await bersihkanUnggahan(db, diunggah.map((m) => m.path));
        }
      } catch (err) {
        if (err instanceof Error && /NEXT_REDIRECT/.test(String((err as { digest?: string }).digest ?? err.message))) throw err;
        setGalat(err instanceof Error ? err.message : "Visit belum tersimpan. Coba lagi.");
        await bersihkanUnggahan(db, diunggah.map((m) => m.path));
      } finally {
        setKerja(null);
      }
    });
  }

  const chip = (nama: string, opsi: readonly { id: string; label: string }[], bawaan = "") => (
    <div role="radiogroup" aria-label={nama} style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {opsi.map((o) => (
        <label key={o.id} className="bge b" style={{ cursor: "pointer", padding: "7px 12px", fontSize: 12, minHeight: 36, display: "inline-flex", alignItems: "center", gap: 6 }}>
          <input type="radio" name={nama} value={o.id} defaultChecked={o.id === bawaan} /> {o.label}
        </label>
      ))}
    </div>
  );

  return (
    <form onSubmit={kirim} className="ph-form" style={{ display: "grid", gap: 14, maxWidth: 720 }} data-testid="form-visit">
      <PetHotelGaya />
      <input type="hidden" name="stayId" value={stayId} />
      <input type="hidden" name="requestKey" value={requestKey} />
      <input type="hidden" name="tanggal" value={tanggal} />
      <input type="hidden" name="slot" value={slot ?? ""} />
      <input type="hidden" name="status" value={lewati ? "dilewati" : "selesai"} />
      {slot !== null && <input type="hidden" name="jenis" value="feeding" />}

      {slot !== null && (
        <div className="p2ban" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <i className="ti ti-clock" /> Visit feeding jam <b>{jamSlot}</b>
          <label style={{ marginLeft: "auto", display: "inline-flex", gap: 6, alignItems: "center", fontSize: 12 }}>
            <input type="checkbox" checked={lewati} onChange={(e) => setLewati(e.target.checked)} /> Lewati slot ini (dengan alasan)
          </label>
        </div>
      )}

      {lewati ? (
        <label className="flab">Alasan dilewati *<textarea className="fi" name="catatan" required minLength={3} maxLength={1000} rows={3} placeholder="mis. kucing tidur pulas, makan diberikan 30 menit kemudian" /></label>
      ) : (
        <>
          <div className="ph-baris">
            <label className="flab">Waktu<input className="fi" type="datetime-local" name="waktu" value={waktu} onChange={(e) => setWaktuUbah(e.target.value)} required /></label>
            {slot === null && (
              <label className="flab">Jenis visit<select className="fi" name="jenis" defaultValue="monitoring" aria-label="Jenis visit">{JENIS_VISIT.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>
            )}
          </div>
          <label className="flab">Porsi diberikan<input className="fi" name="porsi" maxLength={120} defaultValue={porsiBawaan} placeholder="mis. 1 cup" /></label>
          <div><div className="flab">Makan habis</div>{chip("makan_habis", OPSI_MAKAN_HABIS)}</div>
          <div className="ph-baris">
            <div><div className="flab">Minum</div>{chip("minum", OPSI_MINUM_PH)}</div>
            <div><div className="flab">BAB</div>{chip("bab", OPSI_BAB_PH)}</div>
            <div><div className="flab">BAK</div>{chip("bak", OPSI_BAK_PH)}</div>
          </div>
          <div><div className="flab">Kondisi *</div>{chip("kondisi", OPSI_KONDISI_PH, "baik")}</div>
          <label className="flab">Catatan<textarea className="fi" name="catatan" rows={3} maxLength={1000} placeholder="mis. makan lahap, aktif bermain, sedikit lesu setelah mandi" /></label>
          <label className="flab">Paramedis / petugas yang mencatat *
            <select className="fi" name="paramedic_id" required aria-label="Paramedis yang mencatat" defaultValue="">
              <option value="">— pilih petugas —</option>{paramedis.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}
            </select>
          </label>

          <fieldset className="card" style={{ padding: 12, border: ".5px solid var(--bd)" }}>
            <legend style={{ fontWeight: 800, fontSize: 12.5, color: "var(--posb)", padding: "0 6px" }}>Dokumentasi (foto / video)</legend>
            <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 8 }}>
              Paling banyak {BATAS.mediaMaks} berkas. Foto dikecilkan otomatis dan data lokasi dibuang. Video maks {BATAS.videoMaksDetik} detik / 25 MB. Disimpan privat; tidak ada tautan publik.
            </div>
            <input ref={inputRef} type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple capture={undefined} aria-label="Pilih foto atau video" onChange={(e) => void pilih(e.target.files)} disabled={pending || berkas.length >= BATAS.mediaMaks} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }} data-testid="pratinjau">
              {berkas.map((b) => (
                <div key={b.id} style={{ position: "relative" }}>
                  {b.jenis === "foto"
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={b.pratinjau} alt="Pratinjau foto" style={{ width: 84, height: 84, objectFit: "cover", borderRadius: 8, border: ".5px solid var(--bd)" }} />
                    : <video src={b.pratinjau} style={{ width: 120, height: 84, borderRadius: 8, background: "#000" }} muted />}
                  <button type="button" aria-label="Buang berkas" disabled={pending} onClick={() => setBerkas(berkas.filter((x) => x.id !== b.id))}
                    style={{ position: "absolute", top: -6, right: -6, width: 24, height: 24, borderRadius: 12, border: 0, background: "#b91c1c", color: "#fff", cursor: "pointer" }}>×</button>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 6 }}>{berkas.length} berkas dipilih{sudahVideo ? ` (${sudahVideo} video)` : ""}</div>
          </fieldset>
        </>
      )}

      {galat && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{galat}</div>}
      {kerja && <div role="status" className="p2ban">{kerja}</div>}
      <div style={{ display: "flex", gap: 8 }}>
        <Link href={backHref} className="btn-def" style={{ textDecoration: "none" }}>Batal</Link>
        <button type="submit" className="pay-btn" disabled={pending} style={{ width: "auto", flex: 1 }}>
          <i className="ti ti-device-floppy" /> {pending ? "Menyimpan…" : lewati ? "Simpan: slot dilewati" : "Simpan visit"}
        </button>
      </div>
    </form>
  );
}
