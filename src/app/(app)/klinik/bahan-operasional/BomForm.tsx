"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { NumberInput } from "@/components/NumberInput";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { fmtJumlah, type BomBarang, type BomGudang } from "@/lib/bahan-operasional-medis";
import { catatBom } from "./actions";

type Baris = { id: number; item_id: string; qty: string; unit: string };
const kunciBaru = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}-bom`);

/** Catat pemakaian bahan operasional medis. Bukan <form>: Enter tidak pernah menyimpan; hanya tombol Simpan. */
export function BomForm({ gudang, barang, stok, hariIni, mundurHari, owner }: {
  gudang: BomGudang[]; barang: BomBarang[]; stok: Record<string, Record<string, number>>; hariIni: string; mundurHari: number; owner: boolean;
}) {
  const router = useRouter();
  const [pending, mulai] = useTransition();
  const [gudangId, setGudangId] = useState(gudang[0]?.id ?? "");
  const [tanggal, setTanggal] = useState(hariIni);
  const [catatan, setCatatan] = useState("");
  const [baris, setBaris] = useState<Baris[]>([{ id: 1, item_id: "", qty: "", unit: "" }]);
  const [hasil, setHasil] = useState<{ ok: boolean; teks: string } | null>(null);
  const kunci = useRef(kunciBaru());
  const nomor = useRef(2);
  // Isi berubah = kunci kiriman baru (kunci lama dengan isi lain ditolak database); klik ulang dengan isi sama memakai kunci sama.
  const ubah = () => { kunci.current = kunciBaru(); setHasil(null); };
  const tanggalMin = (() => { const d = new Date(hariIni + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - mundurHari); return d.toISOString().slice(0, 10); })();

  const set = (id: number, patch: Partial<Baris>) => { ubah(); setBaris(rows => rows.map(r => r.id === id ? { ...r, ...patch } : r)); };
  const simpan = () => mulai(async () => {
    const res = await catatBom({ request_key: kunci.current, warehouse_id: gudangId, tanggal, catatan, rows: baris.map(({ item_id, qty, unit }) => ({ item_id, qty, unit })) });
    if (res.ok) {
      setHasil({ ok: true, teks: res.pesan });
      kunci.current = kunciBaru(); nomor.current = 2;
      setBaris([{ id: 1, item_id: "", qty: "", unit: "" }]); setCatatan("");
      router.refresh();
    } else setHasil({ ok: false, teks: res.error });
  });

  if (gudang.length === 0) return <p style={{ fontSize: 12, color: "var(--td)" }}>Cabang ini tidak punya gudang klinik aktif.</p>;
  if (barang.length === 0) return <p style={{ fontSize: 12, color: "var(--td)" }}>Belum ada barang di kategori Bahan Operasional Medis. Owner menandai kategori dan memindahkan barangnya lewat Pengaturan.</p>;
  return (
    <div onKeyDownCapture={jagaEnterForm} style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ fontSize: 11 }}>Gudang klinik
          <select className="fi" value={gudangId} onChange={e => { ubah(); setGudangId(e.target.value); }} style={{ display: "block", width: 220 }}>
            {gudang.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        </label>
        <label style={{ fontSize: 11 }}>Tanggal pakai
          <input className="fi" type="date" value={tanggal} max={hariIni} min={owner ? undefined : tanggalMin} onChange={e => { ubah(); setTanggal(e.target.value); }} style={{ display: "block", width: 150 }} />
        </label>
        <label style={{ fontSize: 11 }}>Catatan (opsional)
          <input className="fi" maxLength={300} value={catatan} placeholder="mis. rekap pemakaian hari ini" onChange={e => { ubah(); setCatatan(e.target.value); }} style={{ display: "block", width: 280 }} />
        </label>
      </div>
      <table className="tbl" style={{ minWidth: 560 }}>
        <thead><tr><th>Barang</th><th style={{ width: 110 }}>Jumlah</th><th style={{ width: 120 }}>Satuan</th><th style={{ width: 120, textAlign: "right" }}>Stok tersedia</th><th style={{ width: 40 }} /></tr></thead>
        <tbody>
          {baris.map(r => {
            const b = barang.find(x => x.id === r.item_id);
            const sisa = b ? stok[gudangId]?.[b.id] ?? 0 : null;
            return (
              <tr key={r.id}>
                <td>
                  <select className="fi" aria-label="Barang" value={r.item_id} onChange={e => set(r.id, { item_id: e.target.value, unit: "" })} style={{ width: "100%" }}>
                    <option value="">Pilih barang…</option>
                    {barang.map(x => <option key={x.id} value={x.id}>{x.nama}</option>)}
                  </select>
                </td>
                <td><NumberInput className="fi" aria-label="Jumlah" type="number" inputMode="decimal" min="0" step="0.0001" value={r.qty} placeholder="0" onChange={e => set(r.id, { qty: e.target.value })} style={{ width: "100%" }} /></td>
                <td>
                  <select className="fi" aria-label="Satuan" value={r.unit} disabled={!b} onChange={e => set(r.id, { unit: e.target.value })} style={{ width: "100%" }}>
                    <option value="">{b ? b.satuan : "—"}</option>
                    {b?.units.filter(u => u.unit !== b.satuan).map(u => <option key={u.unit} value={u.unit}>{u.unit}</option>)}
                  </select>
                </td>
                <td style={{ textAlign: "right", fontSize: 11.5 }}>{sisa === null ? "—" : `${fmtJumlah(sisa)} ${b?.satuan ?? ""}`}</td>
                <td><button type="button" className="btn-def" aria-label="Hapus baris" disabled={baris.length === 1} onClick={() => { ubah(); setBaris(rows => rows.filter(x => x.id !== r.id)); }} style={{ padding: "2px 8px" }}>×</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <button type="button" className="btn-def" onClick={() => { ubah(); setBaris(rows => [...rows, { id: nomor.current++, item_id: "", qty: "", unit: "" }]); }}><i className="ti ti-plus" /> Tambah barang</button>
        <button type="button" className="btn-acc" disabled={pending || !gudangId} onClick={simpan}>{pending ? "Menyimpan…" : "Simpan pemakaian"}</button>
        <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Stok gudang klinik berkurang dan biayanya masuk Beban Bahan Operasional Medis. Biaya mengikuti harga beli sebenarnya (FIFO).</span>
      </div>
      {hasil && (
        <div className="p2ban" role={hasil.ok ? "status" : "alert"} style={hasil.ok
          ? { background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" } : { background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className={`ti ${hasil.ok ? "ti-circle-check" : "ti-alert-circle"}`} /> {hasil.teks}
        </div>
      )}
    </div>
  );
}
