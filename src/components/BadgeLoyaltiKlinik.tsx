import { teksLencana, type LencanaLoyalti } from "@/lib/grooming-loyalti-klinik";

/** Lencana kecil Grooming Loyalti di baris antrian klinik: hanya untuk pemilik dengan voucher gratis atau tinggal 1 grooming. Teks biasa (tanpa tombol/tautan/input), tanpa kode voucher. */
export function BadgeLoyaltiKlinik({ lencana }: { lencana: LencanaLoyalti | null | undefined }) {
  if (!lencana) return null;
  const hijau = lencana === "voucher";
  return (
    <span
      data-testid="lencana-grooming-loyalti" data-lencana={lencana} title="Grooming Loyalti"
      style={{ display: "inline-block", fontSize: 9.5, fontWeight: 600, lineHeight: 1.3, padding: "2px 7px", borderRadius: 999, whiteSpace: "nowrap",
        border: ".5px solid " + (hijau ? "#86efac" : "#fcd34d"), background: hijau ? "#f0fdf4" : "#fffbeb", color: hijau ? "#166534" : "#92400e" }}
    >
      <i className={`ti ${hijau ? "ti-gift" : "ti-scissors"}`} aria-hidden="true" /> {teksLencana(lencana)}
    </span>
  );
}
