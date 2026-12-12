import { LaporanPage, KartuAngka } from "@/components/LaporanPage";
import { createClient } from "@/lib/supabase/server";
import { hariIniWIB } from "@/lib/tanggal";
import { laporanDiminta } from "@/lib/report-gate";
import { BATAS_VOUCHER, LABEL_STATUS, awalRentangLebar, bacaLaporan, pilihVoucher, type BarisVoucher, type Laporan } from "@/lib/laporan-grooming-loyalti";
import { sinkronkanGroomingLoyalti } from "./actions";
import { GroomingLoyaltiTab } from "../GroomingLoyaltiTab";

// Laporan Grooming Loyalti (Andri 3 Des 2026): per bulan dan per cabang: hitungan grooming, gratis diberikan (= voucher ditebus), nilai gratis (= biaya promo).
// Menu & alamatnya di CRM (7 Des 2026); hak buka tetap hak laporan lama. Data dari RPC loyalti_grooming_laporan (hanya Owner/Admin/Admin Umum/Finance; cabang mengikuti akses). Tanpa nomor telepon.
// 11 Des 2026: dulu halaman membaca kunci yang tidak ada di jawaban RPC, sehingga voucher yang ditebus tampil 0 dan rincian tidak pernah muncul. Kunci yang benar dan
// pembacanya ada di src/lib/laporan-grooming-loyalti.ts (dijaga tes kontrak terhadap teks migrasi). Kartu = penebusan menurut TANGGAL TEBUS; daftar voucher dipilih RPC menurut
// TANGGAL TERBIT, jadi halaman memanggil RPC sekali lagi dengan rentang lebar (hanya untuk daftar) supaya voucher yang ditebus di rentang pilihan ikut tampil.
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const awalBulan = () => hariIniWIB().slice(0, 8) + "01";
const TENGAH = { textAlign: "center" } as const;
const KANAN = { textAlign: "right" } as const;
const PERINGATAN = { fontSize: 11, color: "#92400e", margin: "0 0 8px" } as const;
const CATATAN = { fontSize: 11, color: "var(--td)", margin: "6px 0 0" } as const;

export default async function LaporanGroomingLoyaltiPage({ searchParams }: { searchParams: Promise<{ dari?: string; sampai?: string; tampil?: string; sinkron?: string; sisa?: string; galat?: string }> }) {
  const sp = await searchParams;
  const siap = laporanDiminta(sp);
  const dari = sp.dari || awalBulan();
  const sampai = sp.sampai || hariIniWIB();
  let lap: Laporan | null = null, voucher: BarisVoucher[] = [], galat: string | null = null, voucherLengkap = true, voucherTerpotong = false;
  if (siap) {
    const supabase = await createClient();
    // Dua pembacaan murni-baca yang berjalan bersamaan: rentang pilihan (kartu, per bulan, anomali) dan rentang lebar (hanya untuk mencari voucher yang ditebus di rentang pilihan).
    const [utama, lebar] = await Promise.all([
      supabase.rpc("loyalti_grooming_laporan", { p_dari: dari, p_sampai: sampai }),
      supabase.rpc("loyalti_grooming_laporan", { p_dari: awalRentangLebar(dari, sampai), p_sampai: sampai }),
    ]);
    lap = utama.error || !utama.data ? null : bacaLaporan(utama.data);
    if (!lap) galat = /LG_AKSES/.test(utama.error?.message ?? "") ? "Laporan ini hanya untuk Owner, Admin, Admin Umum, dan Finance." : "Laporan belum dapat dibaca (database belum diperbarui atau rentang tanggal tidak valid; maksimal 800 hari).";
    else {
      const luas = lebar.error || !lebar.data ? null : bacaLaporan(lebar.data);
      // Rentang lebar yang terpotong (2000 baris, urut terbit naik) kehilangan voucher TERBARU: jangan dipakai.
      const luasDipakai = luas && luas.voucher.length < BATAS_VOUCHER ? luas.voucher : null;
      voucherLengkap = luasDipakai !== null;
      voucherTerpotong = lap.voucher.length >= BATAS_VOUCHER;
      voucher = pilihVoucher(lap.voucher, luasDipakai, dari, sampai);
    }
  }
  // Tab Pengaturan hanya untuk yang boleh membukanya (sama dengan gerbang halaman pengaturan); gagal baca = tab disembunyikan.
  let bolehPengaturan = false;
  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
    bolehPengaturan = !!me && ["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role);
  } catch { bolehPengaturan = false; }
  const perBulan = lap?.perBulan ?? [];
  const aktif = lap?.aktif ?? true, belumTercatat = lap?.belumTercatat ?? 0, anomali = lap?.anomali;
  const jumlah = (f: (r: (typeof perBulan)[number]) => number) => perBulan.reduce((a, r) => a + f(r), 0);
  const tampilLaporan = siap && !galat && lap !== null;
  return (
    <LaporanPage
      siap={siap}
      icon="ti-scissors" title="LAPORAN GROOMING LOYALTI"
      kembali={{ href: "/crm", label: "CRM" }}
      aksi={<GroomingLoyaltiTab aktif="laporan" bolehPengaturan={bolehPengaturan} />}
      desc="Per bulan dan per cabang: berapa grooming terhitung, berapa voucher gratis yang ditebus, dan nilai gratisnya (dibukukan sebagai biaya promo). Tanpa nomor telepon pelanggan."
      filter={
        <>
          <div><label className="flab">Dari tanggal</label><input className="fi" type="date" name="dari" defaultValue={dari} /></div>
          <div><label className="flab">Sampai tanggal</label><input className="fi" type="date" name="sampai" defaultValue={sampai} /></div>
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </>
      }
      ringkasan={tampilLaporan ? (
        <KartuAngka items={[
          { label: "Grooming terhitung", nilai: `${jumlah((r) => r.hitungan)}` },
          { label: "Gratis diberikan", nilai: `${jumlah((r) => r.gratis)}`, warna: "#15803d" },
          { label: "Nilai gratis (biaya promo)", nilai: rp(jumlah((r) => r.nilaiGratis)), warna: "#b45309" },
        ]} />
      ) : undefined}
    >
      <div className="crm-sec" style={{ marginBottom: 0 }}>
        {galat && <p role="alert">{galat}</p>}
        {sp.galat && <p role="alert">{sp.galat}</p>}
        {sp.sinkron !== undefined && <p style={{ fontSize: 11, color: "#166534" }}>Sinkron selesai: {sp.sinkron} pemilik diproses{sp.sisa ? `; masih ada ${sp.sisa} pemilik, tekan Sinkronkan lagi` : ""}.</p>}
        {tampilLaporan && belumTercatat > 0 && (
          <form action={sinkronkanGroomingLoyalti} style={{ margin: "0 0 10px" }}>
            <input type="hidden" name="dari" value={dari} /><input type="hidden" name="sampai" value={sampai} />
            <p style={{ fontSize: 11, color: "#92400e" }}>Ada {belumTercatat} dokumen lunas yang belum tercatat di buku besar loyalti (angka di bawah belum memuat dokumen itu). Membuka laporan tidak menulis apa pun.</p>
            <button type="submit" className="btn-def"><i className="ti ti-refresh" /> Sinkronkan sekarang</button>
          </form>
        )}
        {tampilLaporan && !aktif && <p style={{ fontSize: 11, color: "#92400e" }}>Program Grooming Loyalti sedang tidak berjalan; angka di bawah adalah catatan yang sudah ada.</p>}
        {tampilLaporan && anomali && anomali.kodeTanpaTebus > 0 && (
          <p style={PERINGATAN}>Peringatan: {anomali.kodeTanpaTebus} nota memakai kode loyalti tetapi tidak ada catatan tebus yang sah; perlu dicek (dihitung dari seluruh waktu, bukan hanya rentang ini).</p>
        )}
        {tampilLaporan && anomali && anomali.stempelPendukungBatal > 0 && (
          <p style={PERINGATAN}>Peringatan: {anomali.stempelPendukungBatal} voucher sudah ditebus, tetapi sebagian nota stempel pendukungnya kemudian dibatalkan; perlu dicek (dihitung dari seluruh waktu, bukan hanya rentang ini).</p>
        )}
        {tampilLaporan && perBulan.length === 0 && voucher.length === 0 && <p style={{ fontSize: 11, color: "var(--td)" }}>Belum ada grooming loyalti pada rentang ini.</p>}
        {perBulan.length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" aria-label="Grooming loyalti per bulan per cabang" style={{ minWidth: 820 }}>
              <thead><tr><th>Bulan</th><th>Cabang</th><th style={TENGAH}>Hitungan</th><th style={TENGAH}>Gratis diberikan</th><th style={KANAN}>Nilai gratis (biaya promo)</th><th style={TENGAH}>Promo dikecualikan</th><th style={TENGAH}>Periode tidak dihitung</th><th style={TENGAH}>Voucher terbit (sebulan penuh)</th></tr></thead>
              <tbody>
                {perBulan.map((r) => (
                  <tr key={`${r.bulan}|${r.cabang}`}><td>{r.bulan}</td><td>{r.cabang}</td><td style={TENGAH}>{r.hitungan}</td><td style={TENGAH}>{r.gratis}</td><td style={KANAN}>{rp(r.nilaiGratis)}</td><td style={TENGAH}>{r.promoDikecualikan}</td><td style={TENGAH}>{r.periodeTidakDihitung}</td><td style={TENGAH}>{r.voucherTerbit}</td></tr>
                ))}
              </tbody>
            </table>
            <p style={CATATAN}>Gratis diberikan = voucher yang ditebus; dihitung menurut tanggal tebus (tanggal nota), bukan tanggal voucher terbit.</p>
          </div>
        )}
        {tampilLaporan && voucher.length === 0 && perBulan.length > 0 && <p style={{ ...CATATAN, marginTop: 12 }}>Tidak ada voucher yang terbit atau ditebus pada rentang ini.</p>}
        {voucher.length > 0 && (
          <div style={{ overflowX: "auto", marginTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Voucher grooming gratis ({voucher.length})</div>
            <table className="tbl" aria-label="Voucher grooming gratis" style={{ minWidth: 900 }}>
              <thead><tr><th>Kode</th><th>Pemilik</th><th>Terbit</th><th>Berlaku sampai</th><th>Cabang</th><th>Status</th><th>Tanggal tebus</th><th style={KANAN}>Nilai voucher</th><th style={KANAN}>Nilai ditebus</th></tr></thead>
              <tbody>
                {voucher.map((v) => (
                  <tr key={v.kode}>
                    <td>{v.kode}</td><td>{v.pemilik ?? "-"}</td><td>{v.terbit}</td><td>{v.berlakuSampai}</td><td>{v.cabang}</td>
                    <td>{LABEL_STATUS[v.status]}{v.anomaliStempelBatal ? <span style={{ color: "#92400e" }}> · Perlu dicek</span> : null}</td>
                    <td>{v.ditebusTanggal ?? "-"}</td><td style={KANAN}>{rp(v.nilai)}</td><td style={KANAN}>{v.status === "ditebus" ? rp(v.nilaiDitebus) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {voucherTerpotong && <p style={PERINGATAN}>Daftar dibatasi 2000 baris; persempit rentang tanggal untuk melihat semuanya.</p>}
          </div>
        )}
        {tampilLaporan && (voucher.length > 0 || perBulan.length > 0) && (
          <p style={CATATAN}>
            {voucherLengkap
              ? "Daftar voucher memuat voucher yang terbit atau ditebus pada rentang tanggal di atas. Kartu dan tabel per bulan menghitung penebusan menurut tanggal tebus."
              : "Daftar voucher hanya voucher yang terbit pada rentang tanggal di atas; voucher yang terbit lebih awal tetapi ditebus pada rentang ini mungkin belum tampil di daftar (angka kartu tetap benar, dihitung menurut tanggal tebus)."}
          </p>
        )}
      </div>
    </LaporanPage>
  );
}
