"use client";
import { useState, type ReactNode } from "react";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import { PilihRekening, type RekeningOpsi } from "@/components/PilihRekening";
import { SubmitButton } from "@/components/SubmitButton";
import { sahkanPenggajian } from "../actions";
import { rp } from "../ui";

export type SiapBayar = { id: string; nama: string; jabatan: string | null; grup: string; grupNama: string; total: number; tunai: number; gajiKosong: boolean; tertahan: boolean };

/** Pilih siapa yang dibayar: per kelompok slip atau per karyawan. `awal` = pilihan dari halaman kelompok; null = semua. */
export function BayarGaji({ periode, userId, rekening, slip, awal }: { periode: string; userId: string; rekening: RekeningOpsi[]; slip: SiapBayar[]; awal: string[] | null }) {
  const [pilih, setPilih] = useState(() => new Set(awal ?? slip.map((s) => s.id))), [buka, setBuka] = useState<Set<string>>(() => new Set(awal ? slip.filter((s) => awal.includes(s.id)).map((s) => s.grup) : []));
  const dipilih = slip.filter((s) => pilih.has(s.id)), total = dipilih.reduce((a, s) => a + s.total, 0), tunai = dipilih.reduce((a, s) => a + Math.min(s.tunai, s.total), 0);
  const kosong = dipilih.filter((s) => s.gajiKosong).length, tertahan = dipilih.filter((s) => s.tertahan);
  const grup = [...new Set(slip.map((s) => s.grup))].map((id) => { const isi = slip.filter((s) => s.grup === id); return { id, nama: isi[0].grupNama, isi, n: isi.filter((s) => pilih.has(s.id)).length }; });
  const ubah = (ids: string[], pakai: boolean) => setPilih((p) => { const n = new Set(p); for (const id of ids) if (pakai) n.add(id); else n.delete(id); return n; });
  const kotak = (label: string, ids: string[], n: number, isi: ReactNode) => (
    <label className="gh-sebaris" style={{ flex: 1, flexWrap: "nowrap", cursor: "pointer", minWidth: 0 }}>
      <input type="checkbox" aria-label={label} checked={n === ids.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < ids.length; }} onChange={() => ubah(ids, n < ids.length)} />{isi}
    </label>
  );
  return (
    <section className="gh-kartu">
      <h2>Pembayaran</h2>
      <p className="gh-sub">Pilih kelompok atau karyawan yang dibayar sekarang. Slip yang dibayar masuk pembukuan dan terkunci, sisanya tetap bisa diubah dan dibayar nanti.</p>
      <div className="gh-bayar-daftar">
        {grup.map((g) => (
          <div key={g.id}>
            <div className="gh-item">
              {kotak(`Pilih semua di ${g.nama}`, g.isi.map((s) => s.id), g.n, <span className="nama"><b>{g.nama}</b><small>{g.n} dari {g.isi.length} karyawan dipilih</small></span>)}
              <b>{rp(g.isi.reduce((a, s) => a + (pilih.has(s.id) ? s.total : 0), 0))}</b>
              <button type="button" className="gh-ikon" aria-expanded={buka.has(g.id)} aria-label={`Pilih karyawan ${g.nama}`} onClick={() => setBuka((b) => { const n = new Set(b); if (!n.delete(g.id)) n.add(g.id); return n; })}><i className={`ti ${buka.has(g.id) ? "ti-chevron-up" : "ti-chevron-down"}`} /></button>
            </div>
            {buka.has(g.id) && <div style={{ paddingLeft: 26 }}>{g.isi.map((s) => (
              <div className="gh-item" key={s.id}>
                {kotak(`Bayar ${s.nama}`, [s.id], pilih.has(s.id) ? 1 : 0, <span className="nama">{s.nama}<small>{s.jabatan ?? "—"}</small></span>)}
                {s.tertahan && <span className="gh-pill m">Perlu diperiksa</span>}{s.gajiKosong && <span className="gh-pill m">Gaji kosong</span>}<span>{rp(s.total)}</span>
              </div>))}</div>}
          </div>
        ))}
      </div>
      {tertahan.length > 0 && <div className="gh-pesan m" style={{ marginTop: 12 }}><i className="ti ti-alert-triangle" /> <span>{tertahan.slice(0, 5).map((s) => s.nama).join(", ")}{tertahan.length > 5 && `, dan ${tertahan.length - 5} lainnya`} perlu diperiksa dulu. Bereskan slipnya atau lepas dari pilihan.</span></div>}
      <TransactionForm userId={userId} scope={`payroll-authorize:${periode}`} action={sahkanPenggajian} className="gh-bayar" style={{ marginTop: 14 }}
        onSubmit={(e) => { if (!confirm(`Bayar gaji ${dipilih.length} karyawan, total ${rp(total)}? Slip yang sudah dibayar tidak bisa diubah lagi.`)) e.preventDefault(); }}>
        <input type="hidden" name="periode" value={periode} />
        <input type="hidden" name="karyawan" value={dipilih.map((s) => s.id).join(",")} />
        <PilihRekening rekening={rekening} label={tunai > 0 ? `Transfer ${rp(total - tunai)} dari` : "Gaji dibayar dari"} width={260} />
        {tunai > 0 && <PilihRekening rekening={rekening} name="tunai_account_id" label={`Tunai ${rp(tunai)} dari`} width={260} />}
        {kosong > 0 && (
          <label className="gh-sebaris" style={{ fontSize: 13, maxWidth: 300, minHeight: 38, flexWrap: "nowrap" }}>
            <input type="checkbox" name="setuju_gaji_kosong" value="1" required /> Tetap bayar walau {kosong} gaji pokok masih Rp 0
          </label>
        )}
        <SubmitButton className="gh-btn hijau" icon="ti-lock" pendingText="Membayar…" disabled={!dipilih.length || tertahan.length > 0}>Bayar {dipilih.length} karyawan · {rp(total)}</SubmitButton>
      </TransactionForm>
    </section>
  );
}
