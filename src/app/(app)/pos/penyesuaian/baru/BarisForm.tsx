"use client";

import { NumberInput } from "@/components/NumberInput";
import { LocalTransactionDraft } from "@/components/LocalTransactionDraft";
import { draftRecord, draftString } from "@/components/TransactionDraft";

import { useEffect, useMemo, useRef, useState } from "react";
import { SubmitButton } from "@/components/SubmitButton";
import { ambilModalPenyesuaian } from "../actions";
import { barisUntukSimpan, bolehIsiModal, bolehSimpan, statusModal, type HintState, type StatusModal } from "@/lib/penyesuaian-modal";

export type BarangStok = { item_id: string; code: string; nama: string; unit: string; qty: number };

const fmt = (n: number) => n.toLocaleString("id-ID");
const rp = (n: number) => `Rp ${n.toLocaleString("id-ID", { maximumFractionDigits: 2 })}`;
const WARNA: Record<string, string> = { otomatis: "var(--tm)", diisi: "var(--tm)", memuat: "var(--td)", wajib: "#b91c1c", "minta-finance": "#b91c1c", salah: "#b91c1c" };
const TIDAK_PERLU: StatusModal = { kind: "tidak-perlu", modal: null, pesan: null };

// Hanya barang yang jumlah barunya diisi yang ikut terkirim — sisanya tidak
// tersentuh sama sekali. Ini yang membedakan penyesuaian dari stok opname:
// dokumen ini menyasar beberapa barang tertentu, bukan seluruh rak.
//
// Baris yang MENAMBAH stok mendapat kolom "Modal per unit": terisi otomatis dari modal terakhir barang itu
// (aturan di database), boleh diubah; bila barang belum punya modal sama sekali kolom WAJIB diisi (hanya
// Owner/Admin/Admin Umum/Finance), karena stok tanpa modal membuat HPP dan laba salah.
export function BarisForm({ barang, scope, warehouseId, peran }: { barang: BarangStok[]; scope: string; warehouseId: string; peran?: string | null }) {
  const [cari, setCari] = useState("");
  const [isi, setIsi] = useState<Record<string, string>>({});
  const [modal, setModal] = useState<Record<string, string>>({});
  const [hint, setHint] = useState<Record<string, HintState>>({});
  const [galatHint, setGalatHint] = useState<string | null>(null);
  const hidup = useRef(true);
  const diminta = useRef(new Set<string>());
  const boleh = bolehIsiModal(peran);

  useEffect(() => { hidup.current = true; return () => { hidup.current = false; }; }, []);

  const tampil = useMemo(() => {
    const s = cari.trim().toLowerCase();
    if (!s) return barang;
    return barang.filter((b) => b.nama.toLowerCase().includes(s) || b.code.toLowerCase().includes(s));
  }, [barang, cari]);

  const terisi = useMemo(
    () =>
      barang
        .map((b) => ({ b, v: isi[b.item_id] }))
        .filter(({ v }) => v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0)
        .map(({ b, v }) => ({ item_id: b.item_id, qty_baru: Number(v), selisih: Number(v) - b.qty, nama: b.nama, unit: b.unit })),
    [barang, isi],
  );
  const berubah = terisi.filter((t) => t.selisih !== 0);

  // Ambil modal terakhir (sekali per barang) begitu sebuah baris menjadi penambahan stok.
  const perluHint = berubah.filter((t) => t.selisih > 0 && hint[t.item_id] === undefined).map((t) => t.item_id).join(",");
  useEffect(() => {
    // Belum ada jawaban = "memuat" (statusModal); `diminta` mencegah permintaan ganda untuk barang yang sama.
    const ids = perluHint.split(",").filter((id) => id && !diminta.current.has(id));
    if (!ids.length) return;
    for (const id of ids) diminta.current.add(id);
    void ambilModalPenyesuaian(warehouseId, ids).then((res) => {
      if (!hidup.current) return;
      setHint((h) => {
        const n = { ...h };
        if ("hints" in res) {
          const per = new Map(res.hints.map((x) => [x.item_id, x]));
          for (const id of ids) { const x = per.get(id); n[id] = x ? { unit_cost: x.unit_cost, sumber: x.sumber } : "gagal"; }
        } else for (const id of ids) n[id] = "gagal";
        return n;
      });
      setGalatHint("error" in res ? res.error : null);
    }).catch(() => {
      if (!hidup.current) return;
      setHint((h) => { const n = { ...h }; for (const id of ids) n[id] = "gagal"; return n; });
    });
  }, [perluHint, warehouseId]);

  const statusById = useMemo(() => {
    const m = new Map<string, StatusModal>();
    for (const t of berubah) m.set(t.item_id, statusModal({ selisih: t.selisih, teks: modal[t.item_id], hint: hint[t.item_id], boleh, satuan: t.unit }));
    return m;
  }, [berubah, modal, hint, boleh]);
  const simpan = bolehSimpan([...statusById.values()]);
  const nilaiTambah = berubah.reduce((a, t) => { const s = statusById.get(t.item_id); return a + (s && s.modal !== null ? Math.round(t.selisih * s.modal * 100) / 100 : 0); }, 0);
  const jumlahTambah = berubah.filter((t) => t.selisih > 0).length;
  const kirim = barisUntukSimpan(berubah.map((t) => ({ item_id: t.item_id, qty_baru: t.qty_baru, status: statusById.get(t.item_id) ?? TIDAK_PERLU })));

  return (
    <>
      <LocalTransactionDraft scope={scope} state={{snapshot:{isi,cari,modal},restore:s=>{const m=(s as {modal?:unknown}).modal;if(!draftRecord(s.isi,draftString)||typeof s.cari!=="string"||!Object.keys(s.isi).every(id=>barang.some(b=>b.item_id===id))||(m!==undefined&&!draftRecord(m,draftString)))return false;setIsi(s.isi);setCari(s.cari);setModal((m as Record<string,string>|undefined)??{});return true;},reset:()=>{setIsi({});setCari("");setModal({});}}}/>
      <input type="hidden" name="baris" value={JSON.stringify(kirim)} />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
        <input className="fi" placeholder="Cari nama / kode barang…" value={cari}
          onChange={(e) => setCari(e.target.value)} style={{ width: 260, fontSize: 11.5 }} />
        <span style={{ fontSize: 11, color: berubah.length ? "#b45309" : "var(--td)" }}>
          {berubah.length ? `${berubah.length} barang berubah` : "Belum ada yang diubah"}
        </span>
      </div>

      <div style={{ overflowX: "auto", maxHeight: 420, overflowY: "auto" }}>
        <table className="tbl" style={{ minWidth: 760 }}>
          <thead>
            <tr>
              <th>Kode</th><th>Nama Barang</th>
              <th style={{ textAlign: "right", width: 90 }}>Stok sistem</th>
              <th style={{ width: 130 }}>Jumlah baru</th>
              <th style={{ textAlign: "right", width: 80 }}>Selisih</th>
              <th style={{ width: 60 }}>Satuan</th>
              <th style={{ width: 190 }} title="Modal (harga beli) per satuan barang. Hanya untuk barang yang bertambah.">Modal per unit (Rp)</th>
            </tr>
          </thead>
          <tbody>
            {tampil.map((b) => {
              const v = isi[b.item_id];
              const ada = v !== undefined && v !== "";
              const selisih = ada ? Number(v) - b.qty : 0;
              const st = selisih > 0 ? statusById.get(b.item_id) : undefined;
              const tampilModal = modal[b.item_id] !== undefined ? modal[b.item_id] : st && st.kind === "otomatis" ? String(st.modal) : "";
              return (
                <tr key={b.item_id} style={ada && selisih !== 0 ? { background: "#fffbeb" } : undefined}>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{b.code}</td>
                  <td style={{ fontSize: 11.5 }}>{b.nama}</td>
                  <td style={{ textAlign: "right", fontSize: 11.5 }}>{fmt(b.qty)}</td>
                  <td>
                    <NumberInput className="fi" type="number" min={0} step="any" placeholder="—"
                      value={v ?? ""} style={{ fontSize: 11.5, padding: "4px 8px", textAlign: "right" }}
                      onChange={(e) => setIsi((s) => ({ ...s, [b.item_id]: e.target.value }))} />
                  </td>
                  <td style={{
                    textAlign: "right", fontSize: 11.5, fontWeight: 600,
                    color: !ada || selisih === 0 ? "var(--td)" : selisih > 0 ? "#15803d" : "#b91c1c",
                  }}>
                    {ada && selisih !== 0 ? `${selisih > 0 ? "+" : ""}${fmt(selisih)}` : "—"}
                  </td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{b.unit}</td>
                  <td>
                    {st ? (
                      <div>
                        <NumberInput className="fi" type="number" min={0} step="any" aria-label={`Modal per ${b.unit} untuk ${b.nama}`}
                          placeholder={st.kind === "wajib" || st.kind === "salah" ? "wajib diisi" : "—"}
                          value={tampilModal} disabled={!boleh || st.kind === "memuat"}
                          style={{ fontSize: 11.5, padding: "4px 8px", textAlign: "right", borderColor: st.kind === "wajib" || st.kind === "salah" || st.kind === "minta-finance" ? "#fca5a5" : undefined }}
                          onChange={(e) => setModal((s) => ({ ...s, [b.item_id]: e.target.value }))} />
                        <div style={{ fontSize: 9.5, marginTop: 2, color: WARNA[st.kind] ?? "var(--tm)" }}>
                          {st.pesan ?? (st.modal !== null ? `${rp(selisih * st.modal)} (${selisih > 0 ? "+" : ""}${fmt(selisih)} × ${rp(st.modal)})` : "")}
                        </div>
                      </div>
                    ) : (
                      <span style={{ fontSize: 10, color: "var(--td)" }}>{ada && selisih < 0 ? "modal dari stok (FIFO)" : "—"}</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {tampil.length === 0 && (
              <tr><td colSpan={7} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                Tidak ada barang yang cocok.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {jumlahTambah > 0 && (
        <div style={{ marginTop: 10, fontSize: 11, color: "var(--tm)" }}>
          <div>
            Barang yang bertambah dicatat dengan <b>modal per unit</b> di atas: angka itu menjadi modal stok, nilai persediaan, dan dasar HPP/laba penjualan berikutnya.
            Isi harga beli yang sebenarnya (atau nilai wajar untuk barang gratis/sampel).
          </div>
          <div style={{ marginTop: 3 }}>Nilai persediaan bertambah: <b style={{ color: "#15803d" }}>{rp(nilaiTambah)}</b></div>
          {galatHint && <div role="alert" style={{ marginTop: 3, color: "#b91c1c" }}>Modal terakhir tidak bisa dimuat: {galatHint}</div>}
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 10, marginTop: 12 }}>
        {berubah.length > 0 && !simpan.boleh && simpan.alasan && <span role="status" style={{ fontSize: 11, color: "#b91c1c" }}>{simpan.alasan}</span>}
        <SubmitButton className="btn-acc" icon="ti-device-floppy" pendingText="Menyimpan…" disabled={berubah.length === 0 || !simpan.boleh}>
          Simpan penyesuaian
        </SubmitButton>
      </div>
    </>
  );
}
