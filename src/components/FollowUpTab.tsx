// Tab halaman Follow up pelanggan: empat daftar kerja + Pipeline. Dipakai bersama oleh tampilan daftar dan tampilan pipeline.
import Link from "next/link";
import { FILTER_AWAL, TAB_FOLLOWUP, tautanFilter, type FilterFollowUp } from "@/lib/marketing-followup";
import { HALAMAN_PIPELINE, TAB_PIPELINE } from "@/lib/marketing-pipeline";

const gaya = (aktif: boolean) => ({
  padding: "7px 14px", borderRadius: 8, fontSize: 11.5, fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" as const,
  border: ".5px solid var(--bd)", background: aktif ? "var(--posb)" : "#fff", color: aktif ? "#fff" : "var(--tm)",
});

export function FollowUpTab({ aktif, filter = FILTER_AWAL }: { aktif: FilterFollowUp["tab"] | typeof TAB_PIPELINE; filter?: FilterFollowUp }) {
  return (
    <nav className="fu-tabs" aria-label="Daftar follow up">
      {TAB_FOLLOWUP.map(t => (
        <Link key={t.id} href={tautanFilter(filter, { tab: t.id, cabang: "", cari: "" })} aria-current={t.id === aktif ? "page" : undefined} className="back-btn" style={gaya(t.id === aktif)}>{t.label}</Link>
      ))}
      <Link href={HALAMAN_PIPELINE} aria-current={aktif === TAB_PIPELINE ? "page" : undefined} className="back-btn" data-tab-pipeline style={gaya(aktif === TAB_PIPELINE)}>Pipeline</Link>
    </nav>
  );
}
