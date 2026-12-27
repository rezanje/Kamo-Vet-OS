import Link from "next/link";
import { geserPeriode } from "@/lib/penggajian/tanggal";

/** Pilihan enam bulan, berakhir di bulan terpilih atau bulan ini, mana yang lebih dekat. */
export function JalurBulan({ periode, iniBulan, dasar }: { periode: string; iniBulan: string; dasar: string }) {
  const akhir = periode <= iniBulan && periode > geserPeriode(iniBulan, -6) ? iniBulan : periode, ke = (p: string) => `${dasar}?periode=${p}`;
  const nama = (p: string) => new Date(`${p}-01T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", month: "long" });
  return (
    <nav className="gh-bulan" aria-label="Pilih bulan">
      <Link className="panah" href={ke(geserPeriode(periode, -6))} aria-label="Mundur 6 bulan"><i className="ti ti-player-track-prev" /></Link>
      <div className="jalur">{Array.from({ length: 6 }, (_, i) => geserPeriode(akhir, i - 5)).map((p) => <Link key={p} href={ke(p)} aria-current={p === periode ? "date" : undefined} className={p > iniBulan ? "nanti" : undefined}><b>{nama(p)}</b>{p.slice(0, 4)}</Link>)}</div>
      <Link className="panah" href={ke(geserPeriode(periode, 6))} aria-label="Maju 6 bulan"><i className="ti ti-player-track-next" /></Link>
    </nav>
  );
}
