// Ringkasan pelanggan di form Rekam Medis klinik (Aldi, 10 Des 2026: "di menu rekam medis input tidak keluar detail pelanggan
// seperti ini di petshop"). Isi dan urutan sama dengan strip DATA CUSTOMER di kasir petshop: status Grooming Loyalti, poin, tier,
// kategori (golongan), status ulasan, total & rata-rata transaksi, catatan internal. Hanya tampilan; angka dari muatPelangganKasir.
// Grooming Loyalti memakai teks ringkas klinik (tanpa kode voucher: kode hanya tampil di layar pembayaran).
import type { CustRow } from "@/app/kasir/KasirClient";
import type { ChipLoyalti } from "@/lib/grooming-loyalti";
import { ChipGroomingLoyalti } from "@/components/ChipGroomingLoyalti";
import { UlasanBadge } from "@/components/UlasanBadge";

export const TIER_BADGE: Record<string, { bg: string; color: string }> = {
  New: { bg: "#f1f5f9", color: "#475569" },
  Bronze: { bg: "#fef3c7", color: "#92400e" },
  Silver: { bg: "#f3f4f6", color: "#4b5563" },
  Gold: { bg: "#fef9c3", color: "#713f12" },
  Platinum: { bg: "#ede9fe", color: "#5b21b6" },
};

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

function Stat({ icon, label, sub, accent }: { icon: string; label: string; sub: string; accent?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <i className={`ti ${icon}`} style={{ fontSize: 18, color: accent ? "var(--acc)" : "var(--posb)" }} />
      <div>
        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{label}</div>
        <div style={{ fontSize: 9, color: "var(--td)" }}>{sub}</div>
      </div>
    </div>
  );
}

function Lencana({ children, label }: { children: React.ReactNode; label: string }) {
  return (
    <div style={{ textAlign: "center" }}>
      {children}
      <div style={{ fontSize: 9, color: "var(--td)", marginTop: 3 }}>{label}</div>
    </div>
  );
}

export function RingkasanPelangganKlinik({ cust, loyalti }: { cust: CustRow; loyalti: ChipLoyalti | null }) {
  const tier = cust.tier ?? "New";
  return (
    <div className="card" data-testid="ringkasan-pelanggan-klinik" style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 9, fontWeight: 700, color: "var(--posb)", letterSpacing: ".05em", marginBottom: 6 }}>DATA PELANGGAN</div>
      <div style={{ display: "flex", alignItems: "center", gap: 18, flexWrap: "wrap" }}>
        <Stat icon="ti-user" label={cust.name} sub={cust.phone} />
        {loyalti?.tampil ? <div style={{ flexBasis: "100%" }}><ChipGroomingLoyalti chip={loyalti} testId="chip-grooming-loyalti-rekam" /></div> : null}
        <Stat icon="ti-star" label={`${cust.points.toLocaleString("id-ID")} Poin`} sub="Jumlah poin" accent />
        <Lencana label="Tier">
          <span className="bge" style={{ ...(TIER_BADGE[tier] ?? { bg: "#f3f4f6", color: "#6b7280" }), fontSize: 11, padding: "3px 12px" }}>
            <i className="ti ti-award" style={{ marginRight: 4 }} />{tier}
          </span>
        </Lencana>
        <Lencana label="Kategori">
          <span className="bge" style={{ background: "#eff6ff", color: "var(--posb)", fontSize: 11, padding: "3px 12px" }}>{cust.kategori}</span>
        </Lencana>
        {cust.ulasan ? <Lencana label="Status ulasan"><UlasanBadge s={cust.ulasan} /></Lencana> : null}
        <Stat icon="ti-shopping-bag" label={`${cust.trx}x · ${rp(cust.belanja)}`} sub="Total transaksi" />
        <Stat icon="ti-trending-up" label={rp(cust.trx ? cust.belanja / cust.trx : 0)} sub="Rata-rata transaksi" />
        {cust.catatanInternal ? (
          <div title={cust.catatanInternal} data-testid="rekam-catatan-internal"
            style={{ display: "flex", alignItems: "center", gap: 8, maxWidth: 320, padding: "4px 10px", borderRadius: 8, background: "#fff7ed", border: ".5px solid #fdba74" }}>
            <i className="ti ti-note" style={{ fontSize: 18, color: "#c2410c" }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: 11.5, fontWeight: 600, color: "#9a3412", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cust.catatanInternal}</div>
              <div style={{ fontSize: 9, color: "var(--td)" }}>Catatan internal · tidak tercetak</div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
