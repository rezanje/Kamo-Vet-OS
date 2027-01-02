import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { cabangPunyaKandang, kandangPerPasien, type PapanKandang } from "@/lib/kandang";
import type { StayType } from "@/lib/inpatient-stay";
import { pilihKandang } from "@/app/(app)/klinik/rawat-inap/kandang/actions";
import { PilihKandang } from "./PilihKandang";

/** Nomor kandang satu pasien di halaman detail: lihat, pindah, kosongkan. Tidak tampil bila fiturnya belum terpasang. */
export function PanelKandang({ papan, stayId, branchId, tipe, aktif, kembali, gagalSaatMasuk = false }: {
  papan: PapanKandang | null; stayId: string; branchId: string; tipe: StayType; aktif: boolean; kembali: string; gagalSaatMasuk?: boolean;
}) {
  if (!papan || !aktif) return null;
  const kini = kandangPerPasien(papan).get(stayId);
  const teman = kini?.penghuni.filter((p) => p.stay_id !== stayId).map((p) => p.pet_name ?? "tanpa nama") ?? [];
  const ada = cabangPunyaKandang(papan, branchId);
  return (
    <section id="kandang" className="card" data-testid="panel-kandang" style={{ marginBottom: 12, padding: 14 }}>
      {gagalSaatMasuk && !kini && (
        <div role="alert" className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", marginBottom: 10 }}>
          Pasien sudah masuk, tapi kandangnya belum terpasang karena keburu dipakai pasien lain. Pilih kandang lagi di bawah.
        </div>
      )}
      <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ minWidth: 120 }}>
          <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--tm)", letterSpacing: ".04em" }}>KANDANG</div>
          <div style={{ fontSize: kini ? 26 : 15, fontWeight: 800, color: kini ? "var(--sb)" : "#92400e", lineHeight: 1.15 }}>{kini?.code ?? "Belum dipilih"}</div>
          {teman.length > 0 && <div style={{ fontSize: 11, color: "#92400e" }}>berbagi dengan {teman.join(", ")}</div>}
        </div>
        {ada ? (
          <form action={pilihKandang} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", flex: "1 1 260px" }}>
            <input type="hidden" name="stayId" value={stayId} /><input type="hidden" name="kembali" value={kembali} />
            <div style={{ flex: "1 1 200px" }}><PilihKandang key={kini?.id ?? "kosong"} kandang={papan.kandang} branchId={branchId} tipe={tipe} stayId={stayId} label={kini ? "Pindah ke kandang" : "Pilih kandang"} /></div>
            <SubmitButton className="btn-acc" icon="ti-check" pendingText="Menyimpan…">{kini ? "Pindahkan" : "Simpan kandang"}</SubmitButton>
          </form>
        ) : <div style={{ fontSize: 12, color: "var(--tm)", flex: 1 }}>Daftar kandang cabang ini belum diisi oleh Owner/Admin.</div>}
        {kini && (
          <form action={pilihKandang}>
            <input type="hidden" name="stayId" value={stayId} /><input type="hidden" name="kembali" value={kembali} /><input type="hidden" name="kosongkan" value="1" />
            <SubmitButton className="btn-def" pendingText="Menyimpan…">Kosongkan</SubmitButton>
          </form>
        )}
        <Link href="/klinik/rawat-inap/kandang" style={{ fontSize: 12 }}>Lihat semua kandang</Link>
      </div>
    </section>
  );
}
