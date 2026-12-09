import { NumberInput } from "@/components/NumberInput";
import { PreservedForm } from "@/components/LocalTransactionDraft";
import { PurchaseRecoveryComplete } from "@/components/PurchaseRequestKey";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { KategoriUmur } from "./KategoriUmur";
import { depreciationPerMonth } from "@/lib/aging";
import { catchUpDepreciation } from "@/lib/depreciation";
import { PilihRekening, loadRekeningAktif } from "@/components/PilihRekening";
import { tambahPembelianAset, tambahSaldoAwalAset, jalankanPenyusutan } from "./actions";
import { hariIniWIB } from "@/lib/tanggal";
import { InputTampil, LaporanBelumDitampilkan } from "@/components/GerbangLaporan";
import { laporanDiminta } from "@/lib/report-gate";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const fmtDate = (s: string) => (s ? new Date(s).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }) : "—");

export default async function AsetPage({ searchParams }: { searchParams: Promise<{ request_done?: string; request_scope?: string; success?: string; error?: string; n?: string; tampil?: string }> }) {
  const sp = await searchParams;
  const { request_done, request_scope, success, error, n } = sp;
  // A1 (meeting 12 Nov 2026): daftar aset + seluruh riwayat penyusutan baru dibaca setelah
  // Tampilkan ditekan. Formulir pembelian/saldo awal tetap tersedia (isiannya ringan).
  const siap = laporanDiminta(sp);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const rekening = await loadRekeningAktif(supabase);

  // Penyusutan otomatis (lazy catch-up): periode yang belum disusutkan langsung
  // dijalankan saat halaman dibuka. Idempotent — aman dipanggil berulang.
  const autoRuns = await catchUpDepreciation(supabase);

  const [{ data: assets }, { data: deps }, { data: branches }, { data: katData }] = await Promise.all([
    siap
      ? supabase.from("fixed_assets").select("id, nama, kategori, tanggal_perolehan, harga_perolehan, nilai_sisa, umur_bulan, is_active, status").order("tanggal_perolehan")
      : { data: [] },
    siap ? supabase.from("asset_depreciations").select("asset_id, amount") : { data: [] },
    supabase.from("branches").select("id, name").order("name"),
    supabase.from("asset_categories").select("id, nama, umur_bulan").eq("is_active", true).order("nama"),
  ]);

  const asetKategori = (katData ?? []).map((k) => ({
    id: k.id as string, nama: k.nama as string, umur_bulan: Number(k.umur_bulan),
  }));

  const depSum = new Map<string, number>();
  for (const d of deps ?? []) depSum.set(d.asset_id, (depSum.get(d.asset_id) ?? 0) + Number(d.amount));

  const rows = (assets ?? []).map((a) => {
    const akum = depSum.get(a.id) ?? 0;
    return {
      ...a,
      perBulan: depreciationPerMonth(Number(a.harga_perolehan), Number(a.nilai_sisa), a.umur_bulan),
      akum,
      nilaiBuku: Number(a.harga_perolehan) - akum,
    };
  });

  const totalPerolehan = rows.reduce((a, r) => a + Number(r.harga_perolehan), 0);
  const totalAkum = rows.reduce((a, r) => a + r.akum, 0);
  const periodeNow = new Date().toISOString().slice(0, 7);

  return (
    <>
      <PurchaseRecoveryComplete userId={user?.id} scope={request_scope} requestKey={request_done} />
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/keuangan" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Aset Tetap</span>
        <form method="get" style={{ marginLeft: "auto" }}>
          <InputTampil />
          <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        </form>
      </div>

      {autoRuns.length > 0 && (
        <div className="p2ban" style={{ background: "#eff6ff", border: ".5px solid #93c5fd", color: "#1d4ed8" }}>
          <i className="ti ti-refresh-dot" /> Penyusutan otomatis: {autoRuns.length} periode diproses (
          {autoRuns.map((r) => r.periode).join(", ")}), total {rp(autoRuns.reduce((a, r) => a + r.total, 0))} dijurnal.
        </div>
      )}

      {(success === "pembelian" || success === "saldo-awal") && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success === "pembelian" ? "Pembelian aset dan jurnal tersimpan." : "Saldo awal aset tersimpan tanpa jurnal historis."}
        </div>
      )}
      {success === "susut" && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> Penyusutan {n} aset dijurnal (Dr Beban Penyusutan / Cr Akumulasi Penyusutan).
        </div>
      )}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-triangle" /> {error}
        </div>
      )}

      <div className="crm-sec">
        <SecHeader num="01" title="DAFTAR ASET TETAP" desc={siap ? `Total perolehan ${rp(totalPerolehan)} · akumulasi penyusutan ${rp(totalAkum)} · nilai buku ${rp(totalPerolehan - totalAkum)}.` : "Klik Tampilkan untuk melihat daftar aset dan nilai bukunya."}
          action={
            <form action={jalankanPenyusutan} style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input className="fi" type="month" name="periode" defaultValue={periodeNow} style={{ width: 130 }} />
              <button type="submit" className="btn-def" style={{ padding: "6px 10px", fontSize: 10.5 }}>
                <i className="ti ti-calculator" /> Jalankan Penyusutan
              </button>
            </form>
          } />
        {!siap ? <LaporanBelumDitampilkan pesan="Klik Tampilkan untuk melihat daftar aset tetap, akumulasi penyusutan, dan nilai bukunya." /> : <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 720 }}>
            <thead>
              <tr><th>Aset</th><th>Kategori</th><th>Perolehan</th><th style={{ textAlign: "right" }}>Harga</th><th style={{ textAlign: "right" }}>Susut/bln</th><th style={{ textAlign: "right" }}>Akumulasi</th><th style={{ textAlign: "right" }}>Nilai Buku</th><th>Umur</th><th style={{ width: 90 }}>Status</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ fontSize: 12 }}>
                    <Link href={`/keuangan/aset/${r.id}`} style={{ color: "#2563eb", textDecoration: "none", fontWeight: 600 }}>
                      {r.nama}
                    </Link>
                  </td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.kategori}</td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDate(r.tanggal_perolehan)}</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(Number(r.harga_perolehan))}</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.perBulan)}</td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.akum)}</td>
                  <td style={{ textAlign: "right", fontSize: 11, fontWeight: 600 }}>{rp(r.nilaiBuku)}</td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.umur_bulan} bln</td>
                  <td>
                    <span className={`bge ${r.status === "dilepas" ? "x" : "g"}`}>
                      {r.status === "dilepas" ? "Dilepas" : "Aktif"}
                    </span>
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={9} style={{ textAlign: "center", color: "var(--td)", padding: "16px 0", fontSize: 11 }}>Belum ada aset tetap.</td></tr>
              )}
            </tbody>
          </table>
        </div>}
      </div>

      <div className="crm-sec">
        <SecHeader num="02" title="PEMBELIAN ASET BARU" desc="Aset dan jurnal pembelian disimpan sebagai satu transaksi." />
        <PreservedForm action={tambahPembelianAset}>

          <div className="frow" style={{ marginBottom: 10 }}>
            <div>
              <label className="flab">Nama aset</label>
              <input className="fi" name="nama" placeholder="mis. Mesin X-Ray" required />
            </div>
            <div>
              <label className="flab">Tanggal perolehan</label>
              <input className="fi" type="date" name="tanggal" defaultValue={hariIniWIB()} />
            </div>
          </div>
          <div className="frow" style={{ marginBottom: 10 }}>
            <KategoriUmur userId={user?.id ?? ""} purchase kategori={asetKategori} />
          </div>
          <div className="frow" style={{ marginBottom: 10 }}>
            <div>
              <label className="flab">Harga perolehan</label>
              <NumberInput className="fi" type="number" name="harga" min={1} step="any" required />
            </div>
            <div>
              <label className="flab">Nilai sisa</label>
              <NumberInput className="fi" type="number" name="nilai_sisa" min={0} step="any" defaultValue={0} />
            </div>
          </div>
          <div className="frow" style={{ marginBottom: 12 }}>
            <div>
              <label className="flab">Sumber dana</label>
              <select className="fi" name="sumber" defaultValue="" required>
                <option value="">— pilih sumber dana —</option>
                <option value="Tunai">Kas (jurnal otomatis)</option>
                <option value="Bank">Bank (jurnal otomatis)</option>
              </select>
            </div>
            <PilihRekening rekening={rekening} label="Rekening (opsional)" width={200} />
            <div>
              <label className="flab">Cabang</label>
              <select className="fi" name="branch_id" defaultValue="">
                <option value="">— Pusat / tanpa cabang —</option>
                {(branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <button type="submit" className="pay-btn"><i className="ti ti-plus" /> Simpan Pembelian &amp; Jurnal</button>
        </PreservedForm>
      </div>

      <div className="crm-sec">
        <SecHeader num="03" title="SALDO AWAL ASET" desc="Khusus aset yang sudah dimiliki sebelum memakai Kamo Group. Tidak membuat jurnal historis." />
        <PreservedForm action={tambahSaldoAwalAset}>
          <div className="frow" style={{ marginBottom: 10 }}>
            <div><label className="flab">Nama aset</label><input className="fi" name="nama" required /></div>
            <div><label className="flab">Tanggal perolehan</label><input className="fi" type="date" name="tanggal" defaultValue={hariIniWIB()} required /></div>
          </div>
          <div className="frow" style={{ marginBottom: 10 }}><KategoriUmur userId={user?.id ?? ""} kategori={asetKategori} /></div>
          <div className="frow" style={{ marginBottom: 10 }}>
            <div><label className="flab">Harga perolehan</label><NumberInput className="fi" type="number" name="harga" min={1} step="any" required /></div>
            <div><label className="flab">Nilai sisa</label><NumberInput className="fi" type="number" name="nilai_sisa" min={0} step="any" defaultValue={0} /></div>
            <div><label className="flab">Cabang</label><select className="fi" name="branch_id" defaultValue=""><option value="">— Pusat / tanpa cabang —</option>{(branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          </div>
          <button type="submit" className="btn-def"><i className="ti ti-history" /> Simpan Saldo Awal Tanpa Jurnal</button>
        </PreservedForm>
      </div>
    </>
  );
}
