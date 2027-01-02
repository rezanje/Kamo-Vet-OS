import Link from "next/link";
import { ListLoadError, readCompleteList } from "@/lib/checked-list";
import { susunRincian, type JurnalRincian } from "@/lib/recurring-rincian";
import type { createClient } from "@/lib/supabase/server";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const tgl = (t: string) => t.split("-").reverse().join("/");
const WARNA = { Tereksekusi: "g", Dibatalkan: "x", "Siap dijalankan": "o", "Belum Eksekusi": "x", Nonaktif: "x" } as const;

type Jadwal = {
  id: string; nama: string; deskripsi: string | null; day_of_month: number; is_active: boolean;
  max_occurrences: number | null; last_posted: string | null;
  lines: { code: string; debit: number; credit: number }[] | null; branches: { name: string } | null;
};

/** Rincian transaksi berulang yang dibuat dari form (bukan dari jurnal sumber). */
export async function RincianBiasa({ supabase, scheduleId }: {
  supabase: Awaited<ReturnType<typeof createClient>>; scheduleId: string;
}) {
  const { data, error } = await supabase.from("recurring_journals")
    .select("id,nama,deskripsi,day_of_month,is_active,max_occurrences,last_posted,lines,branches(name)")
    .eq("id", scheduleId).maybeSingle();
  if (error || !data) return <div role="alert" className="p2ban">Transaksi berulang tidak ditemukan atau belum dapat dimuat.</div>;
  const jadwal = data as unknown as Jadwal;
  const lines = Array.isArray(jadwal.lines) ? jadwal.lines : [];

  let jurnal: JurnalRincian[];
  let semuaId: string[];
  const namaAkun = new Map<string, string>();
  try {
    const [j, ids, akun] = await Promise.all([
      readCompleteList<JurnalRincian>((from, to) => supabase.from("journal_entries")
        .select("id,no_jurnal,tanggal,deskripsi,source_ref,voided_at,journal_lines(debit)", { count: "exact" })
        .eq("source", "recurring").or(`source_ref.like.${scheduleId}:%,source_ref.like.${scheduleId.slice(0, 8)}-%`)
        .order("tanggal").order("id").range(from, to).returns<JurnalRincian[]>(), "Rincian transaksi berulang"),
      readCompleteList<{ id: string }>((from, to) => supabase.from("recurring_journals")
        .select("id", { count: "exact" }).order("id").range(from, to), "Jadwal transaksi berulang"),
      supabase.from("coa_accounts").select("code,name").in("code", lines.map((l) => l.code)),
    ]);
    jurnal = j; semuaId = ids.map((i) => i.id);
    for (const a of akun.data ?? []) namaAkun.set(a.code as string, a.name as string);
  } catch (cause) {
    return <div role="alert" className="p2ban">{cause instanceof ListLoadError ? cause.message : "Rincian belum dapat dimuat. Coba muat ulang."}</div>;
  }
  const nilai = lines.reduce((a, l) => a + (Number(l.debit) || 0), 0);
  const { sudah, menunggu } = susunRincian({ ...jadwal, nilai }, jurnal, semuaId, new Date());
  const berhasil = sudah.filter((b) => b.status === "Tereksekusi");

  return <>
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
      <Link href="/keuangan/jurnal-berulang" className="back-btn"><i className="ti ti-arrow-left" /> Transaksi Berulang</Link>
      <span style={{ color: "var(--td)" }}>·</span><span style={{ fontSize: 13, fontWeight: 500 }}>Rincian</span>
    </div>
    <div className="crm-sec">
      <h2 style={{ fontSize: 16, margin: "0 0 2px" }}>{jadwal.nama}</h2>
      {jadwal.deskripsi && <p style={{ margin: 0, fontSize: 11.5, color: "var(--tm)" }}>{jadwal.deskripsi}</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 8, fontSize: 12, marginTop: 10 }}>
        <div><div className="flab">Cabang</div>{jadwal.branches?.name ?? "Pusat"}</div>
        <div><div className="flab">Periode</div>Bulanan, tiap tanggal {jadwal.day_of_month}</div>
        <div><div className="flab">Nilai per bulan</div>{rp(nilai)}</div>
        <div><div className="flab">Sudah berjalan</div>{sudah.length} / {jadwal.max_occurrences ?? "tanpa batas"} kali</div>
        <div><div className="flab">Total tercatat</div>{rp(berhasil.reduce((a, b) => a + b.nilai, 0))}</div>
      </div>
      <div style={{ overflowX: "auto", marginTop: 12 }}>
        <table className="tbl" style={{ minWidth: 420 }}>
          <thead><tr><th>Akun</th><th style={{ textAlign: "right" }}>Debit</th><th style={{ textAlign: "right" }}>Kredit</th></tr></thead>
          <tbody>{lines.map((l, i) => <tr key={i}>
            <td style={{ fontSize: 11.5 }}>{l.code}{namaAkun.has(l.code) ? ` · ${namaAkun.get(l.code)}` : ""}</td>
            <td style={{ textAlign: "right", fontSize: 11.5 }}>{Number(l.debit) ? rp(Number(l.debit)) : "—"}</td>
            <td style={{ textAlign: "right", fontSize: 11.5 }}>{Number(l.credit) ? rp(Number(l.credit)) : "—"}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>
    <div className="crm-sec">
      <h3 style={{ fontSize: 13, margin: "0 0 8px" }}>Rincian per bulan</h3>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl" style={{ minWidth: 640 }}>
          <thead><tr><th style={{ width: 40 }}>No.</th><th>Tanggal</th><th>Nomor jurnal</th><th>Keterangan</th><th style={{ textAlign: "right" }}>Jumlah</th><th>Status</th></tr></thead>
          <tbody>
            {[...sudah, ...menunggu].map((b, i) => <tr key={`${b.periode}-${b.jurnal?.id ?? ""}`}>
              <td style={{ fontSize: 11.5 }}>{i + 1}</td>
              <td style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{tgl(b.tanggal)}</td>
              <td style={{ fontSize: 11.5, whiteSpace: "nowrap" }}>{b.jurnal
                ? <Link href={`/keuangan/jurnal?entry=${b.jurnal.id}`} style={{ color: "#2563eb", fontWeight: 600 }}>{b.jurnal.nomor}</Link> : "—"}</td>
              <td style={{ fontSize: 11, color: "var(--tm)" }}>{b.keterangan ?? jadwal.nama}</td>
              <td style={{ textAlign: "right", fontSize: 11.5, whiteSpace: "nowrap" }}>{b.jurnal ? rp(b.nilai) : "—"}</td>
              <td><span className={`bge ${WARNA[b.status]}`}>{b.status}</span></td>
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>
  </>;
}
