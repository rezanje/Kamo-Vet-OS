"use client";
import { useState, useTransition } from "react";
import { BATAS } from "@/lib/pet-hotel";
import { siapkanBagi, type HasilBagi } from "../../actions";

export type ItemGaleri = { id: string; type: "foto" | "video"; url: string | null; tanggal: string; jam: string; catatan: string | null };

/**
 * Pilih sampai 3 foto/video + masa berlaku tautan (1/3/7 hari) lalu "Siapkan pesan WhatsApp". Yang disiapkan hanya teks + tautan
 * wa.me; staf yang membuka WhatsApp dan menekan Kirim. Tidak ada pengiriman otomatis. Tiap pembagian tercatat di database.
 */
export function PanelBagi({ stayId, item, bolehBagi }: { stayId: string; item: ItemGaleri[]; bolehBagi: boolean }) {
  const [pilih, setPilih] = useState<string[]>([]);
  const [hari, setHari] = useState<number>(3);
  const [hasil, setHasil] = useState<HasilBagi | null>(null);
  const [pending, mulai] = useTransition();
  const [kunci, setKunci] = useState(() => crypto.randomUUID());

  const ganti = (id: string) => {
    setHasil(null);
    setKunci(crypto.randomUUID());
    setPilih((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= BATAS.bagiMaks ? p : [...p, id]));
  };
  const siapkan = () => mulai(async () => { setHasil(await siapkanBagi(stayId, pilih, hari, kunci)); });

  return (
    <div data-testid="panel-bagi">
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(110px,1fr))", gap: 8 }}>
        {item.map((x) => {
          const dipilih = pilih.includes(x.id);
          return (
            <div key={x.id} data-testid="item-galeri" style={{ position: "relative", border: dipilih ? "2px solid var(--posb)" : ".5px solid var(--bd)", borderRadius: 10, overflow: "hidden", background: "#fff" }}>
              {x.url
                ? (x.type === "video"
                  ? <video src={x.url} controls preload="metadata" style={{ width: "100%", height: 96, objectFit: "cover", background: "#000" }} aria-label="Video" />
                  // eslint-disable-next-line @next/next/no-img-element
                  : <a href={x.url} target="_blank" rel="noreferrer"><img src={x.url} alt="Foto" style={{ width: "100%", height: 96, objectFit: "cover", display: "block" }} /></a>)
                : <div style={{ height: 96, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, color: "var(--tm)" }}>Tautan belum tersedia</div>}
              <div style={{ padding: "4px 6px", fontSize: 10, color: "var(--tm)" }}>{x.jam}{x.catatan ? ` · ${x.catatan.slice(0, 24)}` : ""}</div>
              {bolehBagi && (
                <label style={{ display: "flex", gap: 4, alignItems: "center", fontSize: 10.5, padding: "0 6px 6px", minHeight: 28 }}>
                  <input type="checkbox" checked={dipilih} onChange={() => ganti(x.id)} aria-label={`Pilih ${x.type === "video" ? "video" : "foto"} pukul ${x.jam} untuk dibagikan`} /> Bagikan
                </label>
              )}
            </div>
          );
        })}
      </div>

      {bolehBagi && (
        <div style={{ marginTop: 14, display: "grid", gap: 8, maxWidth: 520 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <label className="flab" style={{ margin: 0 }} htmlFor="bagi-hari">Tautan berlaku</label>
            <select id="bagi-hari" className="fi" value={hari} onChange={(e) => { setHari(Number(e.target.value)); setHasil(null); setKunci(crypto.randomUUID()); }} style={{ width: 110 }}>
              {BATAS.bagiHari.map((h) => <option key={h} value={h}>{h} hari</option>)}
            </select>
            <span style={{ fontSize: 11, color: "var(--tm)" }}>{pilih.length} dari maks {BATAS.bagiMaks} dipilih</span>
          </div>
          <button type="button" className="btn-acc" disabled={pending || pilih.length === 0} onClick={siapkan} style={{ justifySelf: "start", background: "#16a34a", padding: "8px 14px", minHeight: 36 }}>
            <i className="ti ti-brand-whatsapp" /> {pending ? "Menyiapkan…" : "Siapkan pesan WhatsApp"}
          </button>
          <small style={{ color: "var(--tm)" }}>Pesan tidak terkirim otomatis: Anda yang membuka WhatsApp dan menekan Kirim. Siapa pun yang memegang tautan dapat melihat berkas sampai masa berlaku habis.</small>
          {hasil && !hasil.ok && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{hasil.error}</div>}
          {hasil && hasil.ok && (
            <div className="card" style={{ padding: 12 }} data-testid="hasil-bagi">
              <div style={{ fontSize: 11.5, marginBottom: 6 }}>Pesan siap (berlaku sampai {hasil.kadaluarsa}). Pembagian sudah tercatat.</div>
              <textarea readOnly className="fi" rows={6} value={hasil.pesan} aria-label="Isi pesan WhatsApp" style={{ width: "100%", fontSize: 11.5 }} />
              <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
                {hasil.wa
                  ? <a className="btn-acc" href={hasil.wa} target="_blank" rel="noreferrer" style={{ background: "#16a34a", textDecoration: "none", minHeight: 36 }}><i className="ti ti-brand-whatsapp" /> Buka WhatsApp pemilik</a>
                  : <span className="bge o">Nomor HP pemilik tidak sah; salin pesan di atas.</span>}
                <button type="button" className="btn-def" onClick={() => void navigator.clipboard?.writeText(hasil.pesan)}>Salin pesan</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
