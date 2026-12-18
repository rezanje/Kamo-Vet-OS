import { SKRIP_BALASAN, isiSkrip } from "@/lib/followup-template-v3";
import { HASIL_KONTAK } from "@/lib/followup-pipeline";

// Skrip balasan CS (brief Template Pesan v3, langkah 5). Hanya TAMPIL di kartu: CS menyalin sendiri; sistem tidak mengirim balasan dan tidak menulis apa pun.
const labelHasil = (id: string | null) => HASIL_KONTAK.find((h) => h.id === id)?.label ?? null;

export function SkripBalasanPanel({ hewan }: { hewan: string | null }) {
  return (
    <details className="crm-sec" data-skrip-balasan aria-label="Skrip balasan CS">
      <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}>Skrip balasan bila pelanggan menjawab</summary>
      <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
        {SKRIP_BALASAN.map((s) => (
          <div key={s.kunci} data-skrip={s.kunci} style={{ fontSize: 12.5 }}>
            <div style={{ fontWeight: 600 }}>{s.jawaban}</div>
            <div style={{ whiteSpace: "pre-wrap" }}>{isiSkrip(s.balasan, hewan)}</div>
            <div style={{ fontSize: 11, color: "var(--td)" }}>{labelHasil(s.hasil) ? `Catat hasil: ${labelHasil(s.hasil)}` : "Catat di catatan, serahkan ke manajer cabang"}</div>
          </div>
        ))}
      </div>
    </details>
  );
}
