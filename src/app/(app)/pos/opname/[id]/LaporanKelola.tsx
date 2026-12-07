"use client";

import { useState } from "react";
import { NumberInput } from "@/components/NumberInput";
import { batalkanLaporan, ubahLaporan } from "@/app/(app)/pos/opname/actions";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";

type Baris = { item_id: string; kode: string; nama: string; satuan: string | null; qty_fisik: number };

/**
 * Hanya Owner (layar menampilkannya hanya untuk Owner; database tetap yang memutuskan): ubah hitungan (revisi baru; revisi lama tetap) atau batalkan laporan (ditandai batal, tidak dihapus).
 */
export function LaporanKelola({ orderId, laporanId, kembali, baris }: { orderId: string; laporanId: string; kembali: "pos" | "kasir"; baris: Baris[] }) {
  const [buka, setBuka] = useState<"" | "ubah" | "batal">("");
  const [isian, setIsian] = useState<Record<string, string>>({});
  const [alasan, setAlasan] = useState("");
  const berubah: Record<string, number> = {};
  for (const b of baris) {
    const v = isian[b.item_id];
    if (v !== undefined && v.trim() !== "" && Number(v) !== b.qty_fisik && Number.isFinite(Number(v)) && Number(v) >= 0) berubah[b.item_id] = Number(v);
  }
  const salah = Object.entries(isian).some(([, v]) => v.trim() !== "" && (!Number.isFinite(Number(v)) || Number(v) < 0));
  const alasanOk = alasan.trim().length >= 3 && alasan.trim().length <= 500;
  return (
    <div data-kelola-owner style={{ marginTop: 14, borderTop: ".5px solid var(--bd, #e5e7eb)", paddingTop: 10 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: 11, color: "var(--tm)" }}>Khusus Owner:</span>
        <button type="button" className="btn-def" data-aksi="ubah" onClick={() => { setBuka(buka === "ubah" ? "" : "ubah"); setAlasan(""); }} style={{ padding: "4px 10px", fontSize: 11 }}>
          <i className="ti ti-edit" /> Ubah laporan
        </button>
        <button type="button" className="btn-def" data-aksi="batal" onClick={() => { setBuka(buka === "batal" ? "" : "batal"); setAlasan(""); }} style={{ padding: "4px 10px", fontSize: 11, borderColor: "#b91c1c", color: "#b91c1c" }}>
          <i className="ti ti-ban" /> Batalkan laporan
        </button>
      </div>

      {buka === "ubah" && (
        <form action={ubahLaporan} data-form="ubah" onKeyDownCapture={jagaEnterForm} style={{ marginTop: 10 }}>
          <input type="hidden" name="order_id" value={orderId} />
          <input type="hidden" name="laporan_id" value={laporanId} />
          <input type="hidden" name="kembali" value={kembali} />
          <input type="hidden" name="fisik" value={JSON.stringify(berubah)} />
          <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 6 }}>Isi hanya barang yang hitungannya salah. Setiap simpan membuat revisi baru; revisi lama tetap tersimpan dan terbaca.</div>
          <div style={{ maxHeight: 280, overflowY: "auto", marginBottom: 8 }}>
            <table className="tbl" style={{ minWidth: 420 }}>
              <thead><tr><th>Barang</th><th style={{ textAlign: "right" }}>Fisik sekarang</th><th style={{ textAlign: "right" }}>Fisik baru</th></tr></thead>
              <tbody>
                {baris.map((b, urut) => (
                  <tr key={b.item_id}>
                    <td style={{ fontSize: 11.5 }}>{b.nama}<div style={{ fontSize: 10, color: "var(--tm)" }}>{b.kode} · {b.satuan ?? ""}</div></td>
                    <td style={{ textAlign: "right" }}>{b.qty_fisik}</td>
                    <td style={{ textAlign: "right" }}>
                      <NumberInput className="fi" type="number" min={0} step="any" inputMode="decimal" enterKeyHint="next" data-hitung-fisik={String(urut)} aria-label={`Fisik baru ${b.nama}`} value={isian[b.item_id] ?? ""}
                        onChange={(e) => setIsian((m) => ({ ...m, [b.item_id]: e.target.value }))} style={{ width: 100, textAlign: "right" }} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <label className="flab" htmlFor="alasan-ubah">Alasan perubahan (wajib, 3-500 karakter)</label>
          <textarea id="alasan-ubah" name="alasan" className="fi" rows={2} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} style={{ width: "100%" }} />
          <button type="submit" className="btn-acc" data-kirim="ubah" disabled={!alasanOk || salah || Object.keys(berubah).length === 0} style={{ marginTop: 8 }}>
            <i className="ti ti-device-floppy" /> Simpan revisi
          </button>
          {Object.keys(berubah).length === 0 && <span style={{ fontSize: 10.5, color: "var(--tm)", marginLeft: 8 }}>Belum ada hitungan yang diubah.</span>}
        </form>
      )}

      {buka === "batal" && (
        <form action={batalkanLaporan} data-form="batal" onKeyDownCapture={jagaEnterForm} style={{ marginTop: 10 }}>
          <input type="hidden" name="order_id" value={orderId} />
          <input type="hidden" name="laporan_id" value={laporanId} />
          <input type="hidden" name="kembali" value={kembali} />
          <div style={{ fontSize: 11, color: "#b91c1c", marginBottom: 6 }}>Laporan ditandai BATAL dan tidak bisa diubah lagi. Tidak dihapus; riwayat tetap ada. Stok dan jurnal tidak terpengaruh (laporan memang tidak mengubahnya).</div>
          <label className="flab" htmlFor="alasan-batal">Alasan pembatalan (wajib, 3-500 karakter)</label>
          <textarea id="alasan-batal" name="alasan" className="fi" rows={2} maxLength={500} value={alasan} onChange={(e) => setAlasan(e.target.value)} style={{ width: "100%" }} />
          <button type="submit" className="btn-def" data-kirim="batal" disabled={!alasanOk} style={{ marginTop: 8, borderColor: "#b91c1c", color: "#b91c1c" }}>
            <i className="ti ti-ban" /> Batalkan laporan ini
          </button>
        </form>
      )}
    </div>
  );
}
