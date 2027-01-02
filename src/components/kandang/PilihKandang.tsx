"use client";
import { useEffect, useRef, useState } from "react";
import { STAY_TYPES, STAY_TYPE_LABEL, stayTypeOf, type StayType } from "@/lib/inpatient-stay";
import { kelompokPilihan, labelPeruntukan, namaPenghuni, type Kandang } from "@/lib/kandang";

/** TransactionForm / useClinicDraft memulihkan isian lewat DOM lalu mengirim acara ini; nilai kendali React harus ikut. */
function useNilaiDraf(onPulih: (nilai: string) => void) {
  const ref = useRef<HTMLSelectElement>(null);
  const terbaru = useRef(onPulih);
  useEffect(() => { terbaru.current = onPulih; });
  useEffect(() => {
    const node = ref.current;
    const pulih = () => terbaru.current(node?.value ?? "");
    node?.addEventListener("vetos:numeric-sync", pulih);
    return () => node?.removeEventListener("vetos:numeric-sync", pulih);
  }, []);
  return ref;
}

/** Pilihan kandang satu cabang. Kandang terisi tetap bisa dipilih, tapi hanya dengan centang "memang berbagi". */
export function PilihKandang({ kandang, branchId, tipe, stayId, nanti = false, disabled = false, label = "Nomor kandang *" }: {
  kandang: Kandang[]; branchId: string; tipe: StayType; stayId?: string; nanti?: boolean; disabled?: boolean; label?: string;
}) {
  const [dipilih, setDipilih] = useState("");
  const ref = useNilaiDraf(setDipilih);
  const g = kelompokPilihan(kandang, branchId, tipe, stayId);
  const terisi = g.terisi.find((k) => k.id === dipilih);
  const opsi = (k: Kandang, tambahan = "") => <option key={k.id} value={k.id}>{k.code}{tambahan}</option>;
  return (
    <div style={{ minWidth: 0 }}>
      <label className="flab">{label}
        <select ref={ref} className="fi" name="kandang_id" required disabled={disabled} value={dipilih} onChange={(e) => setDipilih(e.target.value)} aria-label="Nomor kandang">
          <option value="">— pilih kandang —</option>
          {g.cocok.length > 0 && <optgroup label="Kosong">{g.cocok.map((k) => opsi(k))}</optgroup>}
          {g.lain.length > 0 && <optgroup label="Kosong, biasanya untuk tipe lain">{g.lain.map((k) => opsi(k, ` (${labelPeruntukan(k.peruntukan)})`))}</optgroup>}
          {g.terisi.length > 0 && <optgroup label="Sedang terisi">{g.terisi.map((k) => opsi(k, ` · terisi ${namaPenghuni(k)}`))}</optgroup>}
          {nanti && <option value="nanti">Pilih nanti (belum ditempatkan)</option>}
        </select>
      </label>
      {terisi && (
        <label style={{ display: "flex", gap: 6, alignItems: "flex-start", fontSize: 12, color: "#92400e", marginTop: 5 }}>
          <input type="checkbox" name="kandang_berbagi" value="1" required disabled={disabled} style={{ marginTop: 2 }} />
          <span>Memang berbagi kandang dengan <b>{namaPenghuni(terisi)}</b></span>
        </label>
      )}
    </div>
  );
}

/** Tipe rawat inap + nomor kandang untuk formulir masuk. kandang null = fitur belum terpasang: tampil seperti dulu. */
export function TipeDanKandang({ kandang, branchId, disabled = false }: { kandang: Kandang[] | null; branchId: string | null; disabled?: boolean }) {
  const [tipe, setTipe] = useState<StayType>("sakit");
  const ref = useNilaiDraf((v) => setTipe(stayTypeOf(v)));
  const ada = !!branchId && !!kandang?.some((k) => k.is_active && k.branch_id === branchId);
  return (
    <>
      <div style={{ flex: 1, minWidth: 170 }}>
        <label className="flab">Tipe rawat inap *
          <select ref={ref} className="fi" name="stay_type" aria-label="Tipe rawat inap" required disabled={disabled} value={tipe} onChange={(e) => setTipe(stayTypeOf(e.target.value))}>
            {STAY_TYPES.map((t) => <option key={t} value={t}>{STAY_TYPE_LABEL[t]}</option>)}
          </select>
        </label>
      </div>
      {ada && <div style={{ flex: 1, minWidth: 190 }}><PilihKandang kandang={kandang!} branchId={branchId!} tipe={tipe} nanti disabled={disabled} /></div>}
      {kandang && !ada && <div style={{ fontSize: 11, color: "var(--tm)", width: "100%" }}>Daftar kandang cabang ini belum diisi, jadi pasien masuk tanpa nomor kandang.</div>}
    </>
  );
}
