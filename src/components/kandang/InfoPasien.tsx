/** Yang harus terbaca sebelum memberi makan atau obat: kandang, alergi, dan catatan makan. */
export function InfoPasien({ kandang, alergi, khusus = null, makan }: { kandang: string | null; alergi: string | null; khusus?: string | null; makan?: string | null }) {
  const kotak = { display: "flex", gap: 8, alignItems: "flex-start", padding: "10px 12px", borderRadius: 9, fontSize: 13, lineHeight: 1.45, overflowWrap: "anywhere" } as const;
  return (
    <div data-testid="info-pasien" style={{ display: "grid", gap: 8, maxWidth: 720, marginBottom: 12 }}>
      {kandang && <div style={{ ...kotak, background: "#eff6ff", border: ".5px solid #bfdbfe", color: "var(--posb)" }}><i className="ti ti-layout-grid" style={{ marginTop: 3 }} /><span>Kandang <b>{kandang}</b></span></div>}
      {alergi
        ? <div role="alert" style={{ ...kotak, background: "#fef2f2", border: "1px solid #fca5a5", color: "#991b1b" }}><i className="ti ti-alert-triangle" style={{ marginTop: 3 }} /><span><b>Alergi:</b> {alergi}</span></div>
        : <div style={{ ...kotak, background: "var(--sf1)", border: ".5px solid var(--bd)", color: "var(--tm)" }}><i className="ti ti-alert-triangle" style={{ marginTop: 3 }} /><span>Belum ada catatan alergi. Tanyakan ke pemilik bila ragu.</span></div>}
      {khusus && <div style={{ ...kotak, background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}><i className="ti ti-info-circle" style={{ marginTop: 3 }} /><span><b>Kondisi khusus:</b> {khusus}</span></div>}
      {makan && <div style={{ ...kotak, background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}><i className="ti ti-bowl" style={{ marginTop: 3 }} /><span>{makan}</span></div>}
    </div>
  );
}
