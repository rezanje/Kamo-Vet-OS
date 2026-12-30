import Link from "next/link";

export const TanpaAkses = ({ pesan = "Penggajian hanya bisa dibuka Owner dan Finance." }: { pesan?: string }) => (
  <div className="gh-kartu">
    <Link href="/hris" className="back-btn"><i className="ti ti-arrow-left" /> Kembali ke HRIS</Link>
    <p className="gh-sub" style={{ margin: "14px 0 0" }}>{pesan}</p>
  </div>
);
