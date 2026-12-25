import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { PrintButton } from "@/components/PrintButton";
import { hariIniWIB } from "@/lib/tanggal";
import { bolehLihatGaji } from "@/lib/master-guard";
import { periodeSah } from "@/lib/penggajian/tanggal";
import type { BarisTampil } from "@/lib/penggajian/tampilan";
import { muatRun, muatSlipBulanan, type KaryawanSlip } from "../data";

const rp = (n: number) => "Rp " + Math.round(Number(n)).toLocaleString("id-ID");
const tgl = (t: string) => new Date(`${t}T00:00:00Z`).toLocaleDateString("id-ID", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });

export default async function SlipPage({ searchParams }: { searchParams: Promise<{ periode?: string; run?: string; grup?: string; karyawan?: string }> }) {
  const sp = await searchParams;
  const supabase = await createClient();
  const boleh = await bolehLihatGaji();
  const d = boleh && sp.run && /^[0-9a-f-]{36}$/i.test(sp.run) ? await muatRun(supabase, sp.run) : null;
  const periode = d?.run.periode ?? (periodeSah(sp.periode) ? sp.periode : hariIniWIB().slice(0, 7));
  const hanya = sp.karyawan?.split(",");
  const slip: KaryawanSlip[] = !boleh || (sp.run && !d) ? [] : (d?.rows ?? (await muatSlipBulanan(supabase, periode)).filter((r) => !sp.grup || r.grup === sp.grup)).filter((r) => !hanya || hanya.includes(r.employeeId));
  const namaBulan = new Date(`${periode}-01T00:00:00`).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", month: "long", year: "numeric" });
  const balik = d ? `/hris/penggajian/khusus/${d.run.id}` : sp.grup || slip.length === 1 ? `/hris/penggajian/kelompok?periode=${periode}&grup=${sp.grup ?? slip[0].grup}` : `/hris/penggajian?periode=${periode}`;

  return (
    <>
      <div className="no-print" style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href={balik} className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>{d?.run.nama ?? "Slip Gaji"} {namaBulan}</span>
        <span style={{ marginLeft: "auto" }}><PrintButton label={slip.length > 1 ? "Cetak semua slip" : "Cetak slip"} /></span>
      </div>

      {slip.length === 0 && (
        <div className="crm-sec" style={{ fontSize: 11, color: "var(--td)" }}>
          Belum ada perhitungan gaji untuk periode ini.
        </div>
      )}

      {slip.map((s) => {
        const rentang = d?.run ?? s.hitung.slip, bank = s.profil;
        return (
          // Tiap slip mulai di halaman baru saat dicetak.
          <div key={s.slipId} className="crm-sec" style={{ breakInside: "avoid", pageBreakAfter: "always" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", borderBottom: "2px solid #16213e", paddingBottom: 10, marginBottom: 12 }}>
              <div>
                <div style={{ fontSize: 16, fontWeight: 800, color: "var(--sb)" }}>SLIP GAJI</div>
                <div style={{ fontSize: 11, color: "var(--tm)" }}>Kamo Group · {d?.run.nama ?? s.hitung.slip?.nama ?? "Gaji Bulanan"} · periode {namaBulan}</div>
                <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{s.nomor}{rentang && ` · ${tgl(rentang.awal)} – ${tgl(rentang.akhir)}`}</div>
              </div>
              <div style={{ textAlign: "right", fontSize: 11 }}>
                <div style={{ fontWeight: 700 }}>{s.nama}</div>
                <div style={{ color: "var(--tm)" }}>{s.nik ? `NIK ${s.nik} · ` : ""}{s.jabatan ?? "—"}</div>
                <div style={{ color: "var(--tm)" }}>{s.cabang ?? "—"}</div>
              </div>
            </div>
            {s.hadir && <div style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 10 }}>Hadir: <b>{s.hadir}</b> kerja</div>}
            <div className="grid2" style={{ alignItems: "start" }}>
              <Kolom judul="PENERIMAAN" warna="#15803d" baris={s.slip.pendapatan} total={s.slip.totalPendapatan} />
              <Kolom judul="POTONGAN" warna="#b91c1c" baris={s.slip.potongan} total={s.slip.totalPotongan} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 12, paddingTop: 10, borderTop: "2px solid #16213e" }}>
              <span style={{ fontSize: 12, fontWeight: 700 }}>GAJI DITERIMA</span>
              <span style={{ fontSize: 16, fontWeight: 800 }}>{rp(s.slip.total)}</span>
            </div>
            {s.slip.tunai > 0 && <div style={{ fontSize: 11, textAlign: "right", color: "var(--tm)" }}>Transfer {rp(s.slip.transfer)} · Tunai {rp(s.slip.tunai)}</div>}
            {bank.bankRekening && <div style={{ fontSize: 10.5, color: "var(--tm)" }}>Transfer ke {bank.bankNama} {bank.bankRekening}{bank.bankAtasNama && ` a.n. ${bank.bankAtasNama}`}</div>}
            {s.catatan && <div style={{ fontSize: 10.5, marginTop: 6 }}>Catatan: {s.catatan}</div>}
            <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 8 }}>
              {s.dibayar ? "Slip ini sudah disahkan dan dibukukan." : "DRAFT — belum disahkan, angka masih bisa berubah."}
            </div>
          </div>
        );
      })}
    </>
  );
}

function Kolom({ judul, warna, baris, total }: { judul: string; warna: string; baris: BarisTampil[]; total: number }) {
  return (
    <div>
      <div style={{ fontSize: 10.5, fontWeight: 700, marginBottom: 6, color: warna }}>{judul}</div>
      {baris.map((b) => <Baris key={b.id} k={`${b.nama}${b.keterangan ? ` (${b.keterangan})` : ""}`} v={rp(b.nominal)} />)}
      <div style={{ borderTop: ".5px solid var(--bd)", marginTop: 4, fontWeight: 700 }}><Baris k="Subtotal" v={rp(total)} /></div>
    </div>
  );
}

function Baris({ k, v }: { k: string; v: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "3px 0", fontSize: 11 }}>
      <span style={{ color: "var(--tm)" }}>{k}</span><span style={{ whiteSpace: "nowrap" }}>{v}</span>
    </div>
  );
}
