import { LaporanPage, KartuAngka } from "@/components/LaporanPage";
import { createClient } from "@/lib/supabase/server";
import { hariIniWIB } from "@/lib/tanggal";
import { laporanDiminta } from "@/lib/report-gate";
import { sinkronkanGroomingLoyalti } from "./actions";
import { GroomingLoyaltiTab } from "../GroomingLoyaltiTab";

// Laporan Grooming Loyalti (Andri 3 Des 2026): per bulan dan per cabang: hitungan grooming, gratis diberikan, nilai gratis (= biaya promo).
// Menu & alamatnya di CRM (7 Des 2026); hak buka tetap hak laporan lama. Data dari RPC loyalti_grooming_laporan (hanya Owner/Admin/Admin Umum/Finance; cabang mengikuti akses). Tanpa nomor telepon.
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const awalBulan = () => hariIniWIB().slice(0, 8) + "01";

type PerBulan = { bulan: string; cabang: string; hitungan: number; gratis: number; nilai_gratis: number; tidak_sah: number; promo_dikecualikan: number; periode_tidak_dihitung: number };
type Rinci = { tanggal: string; cabang: string; pemilik: string | null; item: string | null; nilai_gratis: number; sumber: string };

export default async function LaporanGroomingLoyaltiPage({ searchParams }: { searchParams: Promise<{ dari?: string; sampai?: string; tampil?: string; sinkron?: string; sisa?: string; galat?: string }> }) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const dari = sp.dari || awalBulan();
  const sampai = sp.sampai || hariIniWIB();
  let perBulan: PerBulan[] = [], rinci: Rinci[] = [], aktif = true, galat: string | null = null, belumTercatat = 0;
  if (siap) {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("loyalti_grooming_laporan", { p_dari: dari, p_sampai: sampai });
    if (error || !data) galat = /LG_AKSES/.test(error?.message ?? "") ? "Laporan ini hanya untuk Owner, Admin, Admin Umum, dan Finance." : "Laporan belum dapat dibaca (database belum diperbarui atau rentang tanggal tidak valid; maksimal 800 hari).";
    else { perBulan = (data.per_bulan ?? []) as PerBulan[]; rinci = (data.gratis_rinci ?? []) as Rinci[]; aktif = data.aktif !== false; belumTercatat = Number(data.belum_tercatat ?? 0) || 0; }
  }
  // Tab Pengaturan hanya untuk yang boleh membukanya (sama dengan gerbang halaman pengaturan); gagal baca = tab disembunyikan.
  let bolehPengaturan = false;
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
    bolehPengaturan = !!me && ["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role);
  } catch { bolehPengaturan = false; }
  const jumlah = (f: (r: PerBulan) => number) => perBulan.reduce((a, r) => a + f(r), 0);
  return (
    <LaporanPage
      siap={siap}
      icon="ti-scissors" title="LAPORAN GROOMING LOYALTI"
      kembali={{ href: "/crm", label: "CRM" }}
      aksi={<GroomingLoyaltiTab aktif="laporan" bolehPengaturan={bolehPengaturan} />}
      desc="Per bulan dan per cabang: berapa grooming terhitung, berapa yang gratis, dan nilai gratisnya (dibukukan sebagai biaya promo). Tanpa nomor telepon pelanggan."
      filter={
        <>
          <div><label className="flab">Dari tanggal</label><input className="fi" type="date" name="dari" defaultValue={dari} /></div>
          <div><label className="flab">Sampai tanggal</label><input className="fi" type="date" name="sampai" defaultValue={sampai} /></div>
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={siap && !galat ? (
        <KartuAngka items={[
          { label: "Grooming terhitung", nilai: `${jumlah((r) => Number(r.hitungan))}` },
          { label: "Gratis diberikan", nilai: `${jumlah((r) => Number(r.gratis))}`, warna: "#15803d" },
          { label: "Nilai gratis (biaya promo)", nilai: rp(jumlah((r) => Number(r.nilai_gratis))), warna: "#b45309" },
        ]} />
      ) : undefined}
    >
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        {galat && <p role="alert">{galat}</p>}
        {sp.galat && <p role="alert">{sp.galat}</p>}
        {sp.sinkron !== undefined && <p style={{ fontSize: 11, color: "#166534" }}>Sinkron selesai: {sp.sinkron} pemilik diproses{sp.sisa ? `; masih ada ${sp.sisa} pemilik, tekan Sinkronkan lagi` : ""}.</p>}
        {siap && !galat && belumTercatat > 0 && (
          <form action={sinkronkanGroomingLoyalti} style={{ margin: "0 0 10px" }}>
            <input type="hidden" name="dari" value={dari} /><input type="hidden" name="sampai" value={sampai} />
            <p style={{ fontSize: 11, color: "#92400e" }}>Ada {belumTercatat} dokumen lunas yang belum tercatat di buku besar loyalti (angka di bawah belum memuat dokumen itu). Membuka laporan tidak menulis apa pun.</p>
            <button type="submit" className="btn-def"><i className="ti ti-refresh" /> Sinkronkan sekarang</button>
          </form>
        )}
        {siap && !galat && !aktif && <p style={{ fontSize: 11, color: "#92400e" }}>Program Grooming Loyalti sedang tidak berjalan; angka di bawah adalah catatan yang sudah ada.</p>}
        {siap && !galat && perBulan.length === 0 && <p style={{ fontSize: 11, color: "var(--td)" }}>Belum ada grooming loyalti pada rentang ini.</p>}
        {perBulan.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" aria-label="Grooming loyalti per bulan per cabang" style={{ minWidth: 820 }}>
              <thead><tr><th>Bulan</th><th>Cabang</th><th style={{ textAlign: "center" }}>Hitungan</th><th style={{ textAlign: "center" }}>Gratis diberikan</th><th style={{ textAlign: "right" }}>Nilai gratis (biaya promo)</th><th style={{ textAlign: "center" }}>Promo dikecualikan</th><th style={{ textAlign: "center" }}>Periode tidak dihitung</th></tr></thead>
              <tbody>
                {perBulan.map((r, i) => (
                  <tr key={i}><td>{r.bulan}</td><td>{r.cabang}</td><td style={{ textAlign: "center" }}>{r.hitungan}</td><td style={{ textAlign: "center" }}>{r.gratis}</td><td style={{ textAlign: "right" }}>{rp(Number(r.nilai_gratis))}</td><td style={{ textAlign: "center" }}>{r.promo_dikecualikan}</td><td style={{ textAlign: "center" }}>{r.periode_tidak_dihitung}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rinci.length > 0 && (
          <div style={{ overflowX: "auto", marginTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Rincian grooming gratis (maksimal 2000 baris)</div>
            <table className="tbl" aria-label="Rincian grooming gratis" style={{ minWidth: 760 }}>
              <thead><tr><th>Tanggal</th><th>Cabang</th><th>Pemilik</th><th>Item</th><th style={{ textAlign: "right" }}>Nilai</th><th>Jalur</th></tr></thead>
              <tbody>
                {rinci.map((r, i) => <tr key={i}><td>{r.tanggal}</td><td>{r.cabang}</td><td>{r.pemilik ?? "-"}</td><td>{r.item ?? "-"}</td><td style={{ textAlign: "right" }}>{rp(Number(r.nilai_gratis))}</td><td>{r.sumber === "klinik" ? "Klinik" : r.sumber === "petshop" ? "Petshop" : r.sumber}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </LaporanPage>
  );
}
