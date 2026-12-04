import type { ChipLoyalti } from "@/lib/grooming-loyalti";

/** Chip status Grooming Loyalti (kasir / klinik / kartu pelanggan). Tidak menampilkan apa pun bila program mati atau tidak ada yang perlu dikatakan. */
export function ChipGroomingLoyalti({ chip, testId = "chip-grooming-loyalti" }: { chip: ChipLoyalti; testId?: string }) {
  if (!chip.tampil) return null;
  const hijau = chip.gratis;
  return (
    <div data-testid={testId} role="status" style={{ fontSize: 11, margin: "6px 0", padding: "6px 9px", borderRadius: 8, border: ".5px solid " + (hijau ? "#86efac" : "#fcd34d"), background: hijau ? "#f0fdf4" : "#fffbeb", color: hijau ? "#166534" : "#92400e" }}>
      <b><i className={`ti ${hijau ? "ti-gift" : "ti-scissors"}`} /> {chip.judul}</b>
      {chip.rincian ? <div>{chip.rincian}</div> : null}
    </div>
  );
}
