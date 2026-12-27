"use client";
import type { TarifShift } from "@/lib/penggajian/komponen";
import { Angka, Grup } from "../../ui";

export type ShiftPilihan = { id: string; nama: string; jam_masuk: string | null; jam_pulang: string | null; branch_id: string | null; is_active: boolean };

export function TarifPerShift({ nilai, shift, cabang, ubah }: { nilai: TarifShift[]; shift: ShiftPilihan[]; cabang: { id: string; name: string }[]; ubah: (x: TarifShift[]) => void }) {
  const namaCabang = new Map(cabang.map((c) => [c.id, c.name])), dipakai = new Set(nilai.map((x) => x.id));
  const label = (s: ShiftPilihan) => `${s.nama} (${s.jam_masuk?.slice(0, 5)}–${s.jam_pulang?.slice(0, 5)}) · ${s.branch_id ? namaCabang.get(s.branch_id) ?? "cabang lain" : "semua cabang"}${s.is_active ? "" : " · nonaktif"}`;
  const baris = (i: number, x: Partial<TarifShift>) => ubah(nilai.map((y, k) => (k === i ? { ...y, ...x } : y)));
  return (
    <Grup label="Nominal per shift" bantu={shift.length ? "Tarif per jam berbeda antar orang? Buat komponen terpisah untuk mereka." : "Belum ada shift kerja. Buat dulu di HRIS, Master Shift."}>
      {nilai.map((x, i) => (
        <div className="gh-sebaris" key={i} style={{ marginBottom: 8 }}>
          <select className="gh-in" style={{ flex: "1 1 220px", minWidth: 0 }} aria-label={`Shift ${i + 1}`} value={x.id} onChange={(e) => baris(i, { id: e.target.value })}>
            <option value="" disabled>Pilih shift</option>
            {x.id && !shift.some((s) => s.id === x.id) && <option value={x.id}>Shift sudah dihapus</option>}
            {shift.filter((s) => s.id === x.id || (s.is_active && !dipakai.has(s.id))).map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}
          </select>
          <Angka kecil label={`Nominal shift ${i + 1}`} placeholder="Nominal" lebar={120} nilai={x.nominal || null} ubah={(n) => baris(i, { nominal: n ?? 0 })} />
          <button type="button" className="gh-ikon" aria-label={`Hapus shift ${i + 1}`} onClick={() => ubah(nilai.filter((_, k) => k !== i))}><i className="ti ti-trash" /></button>
        </div>))}
      <button type="button" className="gh-btn kecil" disabled={nilai.length >= shift.length} onClick={() => ubah([...nilai, { id: "", nominal: 0 }])}><i className="ti ti-plus" /> Tambah Shift</button>
    </Grup>
  );
}
