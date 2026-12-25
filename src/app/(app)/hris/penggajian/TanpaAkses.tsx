import Link from "next/link";

export const TanpaAkses = () => (
  <div className="gh-kartu">
    <Link href="/hris" className="back-btn"><i className="ti ti-arrow-left" /> Kembali ke HRIS</Link>
    <p className="gh-sub" style={{ margin: "14px 0 0" }}>Penggajian hanya dapat diakses pemilik usaha selama masa pilot.</p>
  </div>
);
