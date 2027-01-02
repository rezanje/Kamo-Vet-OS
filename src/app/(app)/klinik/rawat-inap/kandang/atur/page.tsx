import { redirect } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { SubmitButton } from "@/components/SubmitButton";
import { branchDisplayName } from "@/lib/branch-display";
import { KODE_MAKS, labelPeruntukan, namaPenghuni, PERUNTUKAN, urutkanKode } from "@/lib/kandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { bolehKelolaMaster } from "@/lib/master-guard";
import { availableOperationalBranches } from "@/lib/operational-branch";
import { createClient } from "@/lib/supabase/server";
import { tambahKandang, ubahKandang } from "../actions";

const pilihanPeruntukan = PERUNTUKAN.map((p) => <option key={p.id} value={p.id}>{p.label}</option>);

// Daftar kandang per cabang (Owner/Admin). Kandang tidak dihapus, hanya dinonaktifkan, supaya riwayat dan angka keterisian lama tetap benar.
export default async function AturKandangPage({ searchParams }: { searchParams: Promise<{ cabang?: string; error?: string; success?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  if (!(await bolehKelolaMaster())) redirect(`/klinik/rawat-inap/kandang?error=${encodeURIComponent("Daftar kandang hanya bisa diatur Owner atau Admin.")}`);
  const [cabangBoleh, { data: katalog }] = await Promise.all([
    availableOperationalBranches(supabase, user.id, "klinik"), supabase.from("branches").select("code,name,type").eq("is_active", true),
  ]);
  const cabang = cabangBoleh.find((b) => b.id === sp.cabang) ?? (cabangBoleh.length === 1 ? cabangBoleh[0] : null);
  const papan = cabang ? await muatPapanKandang(supabase, cabang.id) : null;
  const rows = urutkanKode(papan?.kandang ?? []).sort((a, b) => Number(b.is_active) - Number(a.is_active));
  return (
    <div style={{ maxWidth: 860 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
        <BackLink href={`/klinik/rawat-inap/kandang${cabang ? `?cabang=${cabang.id}` : ""}`} className="back-btn"><i className="ti ti-arrow-left" /> Kandang</BackLink>
        <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)" }}>ATUR DAFTAR KANDANG</div>
      </div>
      {sp.error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{sp.error}</div>}
      {sp.success && <div role="status" className="p2ban" style={{ color: "#15803d" }}>{sp.success}</div>}
      <form method="GET" style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 16 }}>
        <label className="flab" style={{ margin: 0 }}>Cabang
          <select key={cabang?.id ?? ""} className="fi" name="cabang" defaultValue={cabang?.id ?? ""} required><option value="">— pilih cabang —</option>{cabangBoleh.map((b) => <option key={b.id} value={b.id}>{branchDisplayName(b, katalog ?? [])}</option>)}</select>
        </label>
        <button className="btn-def" type="submit">Buka</button>
      </form>
      {cabang && !papan && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>Daftar kandang belum aktif atau belum dapat dimuat.</div>}
      {cabang && papan && (
        <>
          <form action={tambahKandang} key={rows.length} className="card" style={{ padding: 14, display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap", marginBottom: 16 }}>
            <input type="hidden" name="branch_id" value={cabang.id} />
            <label className="flab" style={{ flex: "2 1 260px", margin: 0 }}>Nomor kandang baru *<input className="fi" name="nomor" required maxLength={1000} placeholder="mis. R1-R10, VIP 1" /></label>
            <label className="flab" style={{ flex: "1 1 170px", margin: 0 }}>Dipakai untuk *<select className="fi" name="peruntukan" defaultValue="semua">{pilihanPeruntukan}</select></label>
            <SubmitButton className="btn-acc" icon="ti-plus" pendingText="Menyimpan…">Tambah</SubmitButton>
            <div style={{ fontSize: 11.5, color: "var(--tm)", width: "100%" }}>Samakan dengan nomor yang ditempel di kandang. R1-R10 langsung jadi 10 kandang; pisahkan nomor lain dengan koma.</div>
          </form>
          {!rows.length && <p style={{ fontSize: 13, color: "var(--tm)" }}>Belum ada kandang di cabang ini.</p>}
          {rows.map((k) => (
            <details key={k.id} data-testid="baris-kandang" style={{ borderBottom: ".5px solid var(--bd)", padding: "9px 0", opacity: k.is_active ? 1 : 0.65 }}>
              <summary style={{ cursor: "pointer", fontSize: 13.5 }}>
                <b>{k.code}</b> <span style={{ color: "var(--tm)", fontSize: 12 }}>· {labelPeruntukan(k.peruntukan)}{k.catatan ? ` · ${k.catatan}` : ""}{k.penghuni.length ? ` · ditempati ${namaPenghuni(k)}` : ""}{k.is_active ? "" : " · tidak dipakai"}</span>
              </summary>
              <form action={ubahKandang} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap", marginTop: 8 }}>
                <input type="hidden" name="branch_id" value={cabang.id} /><input type="hidden" name="cage_id" value={k.id} />
                <label className="flab" style={{ flex: "1 1 110px" }}>Nomor<input className="fi" name="code" required maxLength={KODE_MAKS} defaultValue={k.code} /></label>
                <label className="flab" style={{ flex: "1 1 150px" }}>Dipakai untuk<select className="fi" name="peruntukan" defaultValue={k.peruntukan}>{pilihanPeruntukan}</select></label>
                <label className="flab" style={{ flex: "2 1 180px" }}>Catatan<input className="fi" name="catatan" maxLength={200} defaultValue={k.catatan ?? ""} placeholder="mis. kandang besar, lantai 2" /></label>
                <label className="flab" style={{ flex: "1 1 120px" }}>Status<select className="fi" name="aktif" defaultValue={k.is_active ? "1" : "0"}><option value="1">Dipakai</option><option value="0">Tidak dipakai</option></select></label>
                <SubmitButton className="btn-def" pendingText="Menyimpan…">Simpan</SubmitButton>
              </form>
            </details>
          ))}
        </>
      )}
    </div>
  );
}
