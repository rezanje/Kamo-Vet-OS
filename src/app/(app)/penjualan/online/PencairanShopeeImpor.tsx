"use client";

import { useRef, useState } from "react";
import { NumberInput } from "@/components/NumberInput";
import { konfirmasiPencairanShopee, previewPencairanShopee, type HasilKonfirmasiPencairan, type HasilPratinjauPencairan } from "./pencairan-shopee-actions";
import type { BatchPencairan, ItemPratinjau } from "@/lib/shopee-pencairan-cocok";

export type RekeningBank = { id: string; nama: string };
const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const fmtTgl = (t: string) => new Date(`${t}T00:00:00+07:00`).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });
const MAKS_BARIS = 200;

const KELOMPOK: { kunci: "cocok" | "sudahCair" | "tidakAda" | "anomali"; judul: string; warna: string; ket: string }[] = [
  { kunci: "cocok", judul: "Cocok", warna: "#15803d", ket: "Order belum cair di sistem dan dana di berkas wajar. Ini yang akan dibukukan." },
  { kunci: "sudahCair", judul: "Sudah cair / duplikat", warna: "#1d4ed8", ket: "Order sudah cair di sistem, atau nomor pesanannya ganda di berkas. Tidak dibukukan lagi." },
  { kunci: "tidakAda", judul: "Ada di Shopee, tidak ada di sistem", warna: "#b45309", ket: "Impor pesanannya dulu (tombol Impor dari Shopee), lalu impor pencairan lagi." },
  { kunci: "anomali", judul: "Anomali", warna: "#b91c1c", ket: "Dana melebihi total, nol/negatif, order batal, atau baris berkas rusak. Tidak dibukukan." },
];

function TabelItem({ items }: { items: ItemPratinjau[] }) {
  return (
    <div style={{ overflowX: "auto", maxHeight: 320, overflowY: "auto" }}>
      <table className="tbl" style={{ minWidth: 760 }}>
        <thead><tr>
          <th>No. Pesanan</th><th>Nomor #</th><th>Toko</th><th>Tgl dana</th>
          <th style={{ textAlign: "right" }}>Total order</th><th style={{ textAlign: "right" }}>Dana diterima</th>
          <th style={{ textAlign: "right" }}>Potongan</th><th>Keterangan</th>
        </tr></thead>
        <tbody>
          {items.slice(0, MAKS_BARIS).map((x, i) => (
            <tr key={`${x.orderNo}-${x.baris}-${i}`}>
              <td style={{ fontSize: 11.5, fontWeight: 500 }}>{x.orderNo}</td>
              <td style={{ fontSize: 11 }}>{x.noStruk ?? "—"}</td>
              <td style={{ fontSize: 11 }}>{x.toko ?? "—"}</td>
              <td style={{ fontSize: 11 }}>{x.tanggalDana ? fmtTgl(x.tanggalDana) : "—"}</td>
              <td style={{ textAlign: "right", fontSize: 11.5 }}>{x.totalOrder === null ? "—" : rp(x.totalOrder)}</td>
              <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 600 }}>{rp(x.dana)}</td>
              <td style={{ textAlign: "right", fontSize: 11 }}>
                {x.potongan === null ? "—" : rp(x.potongan)}
                {x.potonganFile !== null && x.potongan !== null && Math.abs(x.potongan - x.potonganFile) > 1 && (
                  <div style={{ color: "#b45309", fontSize: 10 }}>biaya di berkas {rp(x.potonganFile)}</div>
                )}
              </td>
              <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{x.alasan ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {items.length > MAKS_BARIS && <div style={{ fontSize: 10.5, color: "var(--tm)", padding: 6 }}>Menampilkan {MAKS_BARIS} dari {items.length} baris.</div>}
    </div>
  );
}

function KartuKonfirmasi({ batch, rekening, file, onSelesai }: { batch: BatchPencairan; rekening: RekeningBank[]; file: File; onSelesai: (h: HasilKonfirmasiPencairan) => void }) {
  const [mutasi, setMutasi] = useState("");
  const [rek, setRek] = useState("");
  const [busy, setBusy] = useState(false);
  const [hasil, setHasil] = useState<HasilKonfirmasiPencairan | null>(null);
  const busyRef = useRef(false);
  const mutasiN = Number(mutasi) || 0;
  const cocokDenganBerkas = mutasiN === batch.danaBank;
  const piutang = batch.danaCocok + batch.potonganCocok;
  const namaRek = rekening.find(r => r.id === rek)?.nama ?? "Bank (ikut peta rekening)";

  async function catat() {
    if (busyRef.current || !cocokDenganBerkas || !batch.bolehKonfirmasi) return;
    busyRef.current = true; setBusy(true);
    try {
      const fd = new FormData();
      fd.set("file", file); fd.set("branch_id", batch.branchId); fd.set("tanggal", batch.tanggal); fd.set("account_id", rek); fd.set("dana_masuk", String(mutasiN));
      const r = await konfirmasiPencairanShopee(fd);
      setHasil(r); onSelesai(r);
    } catch { setHasil({ ok: false, error: "Hasil belum dapat dipastikan (koneksi terputus). Muat ulang halaman dan cek daftar order sebelum mengulang." }); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return (
    <div data-batch={batch.key} style={{ border: ".5px solid var(--bd, #ddd)", borderRadius: 8, padding: 12, marginTop: 10 }}>
      <div style={{ fontWeight: 600, fontSize: 12.5 }}>Shopee · {batch.branchName} · dana dilepas {fmtTgl(batch.tanggal)}</div>
      <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>{batch.jumlahCocok} order akan dibukukan dari {batch.lines.length} baris berkas.</div>

      <div style={{ marginTop: 8, fontSize: 11.5 }}>
        <div style={{ fontWeight: 500, marginBottom: 3 }}>Jurnal yang akan dibuat</div>
        <table className="tbl" data-jurnal style={{ maxWidth: 520 }}>
          <thead><tr><th>Akun</th><th style={{ textAlign: "right" }}>Debit</th><th style={{ textAlign: "right" }}>Kredit</th></tr></thead>
          <tbody>
            <tr><td>Dr {namaRek}</td><td style={{ textAlign: "right" }}>{rp(batch.danaCocok)}</td><td /></tr>
            {batch.potonganCocok > 0 && <tr><td>Dr 740020 Beban Komisi Marketplace</td><td style={{ textAlign: "right" }}>{rp(batch.potonganCocok)}</td><td /></tr>}
            <tr><td>&nbsp;&nbsp;Cr 130009 Piutang Marketplace</td><td /><td style={{ textAlign: "right" }}>{rp(piutang)}</td></tr>
          </tbody>
        </table>
      </div>

      {batch.danaDikecualikan > 0 && (
        <div data-dikecualikan className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309", marginTop: 8, fontSize: 11 }}>
          <i className="ti ti-alert-triangle" /> {rp(batch.danaDikecualikan)} dari berkas ini TIDAK ikut dibukukan (anomali, sudah cair, atau tidak ada di sistem). Jurnal di atas hanya {rp(batch.danaCocok)};
          selisihnya harus dicocokkan manual karena belum ada jurnalnya.
        </div>
      )}

      <div className="frow" style={{ marginTop: 8 }}>
        {rekening.length > 0 && (
          <div>
            <label className="flab" htmlFor={`rek-${batch.key}`}>Masuk ke rekening</label>
            <select id={`rek-${batch.key}`} className="fi" value={rek} onChange={e => setRek(e.target.value)}>
              <option value="">— ikut peta rekening —</option>
              {rekening.map(r => <option key={r.id} value={r.id}>{r.nama}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="flab" htmlFor={`mut-${batch.key}`}>Mutasi bank — dana yang masuk (Rp) *</label>
          <NumberInput id={`mut-${batch.key}`} className="fi" type="number" min={1} step="any" value={mutasi} onChange={e => setMutasi(e.target.value)} placeholder="sesuai mutasi bank" />
        </div>
      </div>
      <div data-aturan-blokir style={{ fontSize: 10.5, color: "var(--tm)", marginTop: 4 }}>
        Aturan database: mutasi bank harus SAMA PERSIS dengan jumlah dana semua baris berkas untuk toko dan tanggal ini ({rp(batch.danaBank)}). Bila beda, tidak ada yang dibukukan.
      </div>
      {mutasiN > 0 && !cocokDenganBerkas && <div style={{ color: "#b91c1c", fontSize: 11, marginTop: 4 }}>Mutasi bank {rp(mutasiN)} tidak sama dengan jumlah di berkas {rp(batch.danaBank)} (selisih {rp(mutasiN - batch.danaBank)}).</div>}
      {!batch.bolehKonfirmasi && <div style={{ color: "#b91c1c", fontSize: 11, marginTop: 4 }}>{batch.alasanBlok}</div>}

      <div style={{ marginTop: 8 }}>
        <button type="button" className="btn-acc" onClick={catat} disabled={busy || !!hasil?.ok || !batch.bolehKonfirmasi || !cocokDenganBerkas} style={{ background: "var(--posb)" }}>
          {busy ? "Menyimpan…" : `Catat pencairan ${batch.jumlahCocok} order`}
        </button>
      </div>

      {hasil && (
        <div data-hasil style={{ marginTop: 8, fontSize: 11.5, color: hasil.ok ? "#15803d" : "#b91c1c" }}>
          {hasil.ok ? <>
            <b>{hasil.message}</b>
            {!hasil.idempotent && <div>{hasil.orders} order lunas, dana masuk {rp(hasil.nominal ?? 0)}, potongan platform {rp(hasil.komisi ?? 0)}.</div>}
            {(hasil.danaDikecualikan ?? 0) > 0 && <div style={{ color: "#b45309" }}>{rp(hasil.danaDikecualikan ?? 0)} tidak dibukukan — cocokkan manual.</div>}
            {!!hasil.anomali?.length && (
              <ul style={{ margin: "4px 0 0 16px", color: "#b45309" }}>
                {hasil.anomali.map((a, i) => <li key={i}>Baris {a.baris} {a.order_ref ?? ""}: {a.alasan.replace(/_/g, " ")}</li>)}
              </ul>
            )}
          </> : hasil.error}
        </div>
      )}
    </div>
  );
}

// Tanpa <form>: Enter di isian mana pun tidak pernah mengirim apa pun. Pembukuan hanya lewat klik tombol "Catat pencairan".
export function PencairanShopeeImpor({ rekening }: { rekening: RekeningBank[] }) {
  const [buka, setBuka] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [pr, setPr] = useState<HasilPratinjauPencairan | null>(null);
  const [busy, setBusy] = useState(false);
  const [pesan, setPesan] = useState("");
  const [versi, setVersi] = useState(0);
  const busyRef = useRef(false);

  async function baca() {
    if (busyRef.current) return;
    if (!file) { setPesan("Pilih file Excel (.xlsx) laporan pencairan (Income) dari Shopee dulu."); return; }
    busyRef.current = true; setBusy(true); setPr(null); setPesan("");
    try {
      const fd = new FormData(); fd.set("file", file);
      const r = await previewPencairanShopee(fd);
      setPr(r); setVersi(v => v + 1);
      if (r.error) setPesan(r.error);
    } catch { setPesan("Pratinjau gagal dimuat. Coba lagi."); }
    finally { busyRef.current = false; setBusy(false); }
  }
  const p = pr?.pratinjau;

  return (
    <div data-pencairan-shopee>
      <button type="button" className="btn-def" onClick={() => setBuka(b => !b)} aria-expanded={buka}>
        <i className="ti ti-file-import" /> Impor Pencairan Shopee
      </button>
      {buka && (
        <div style={{ marginTop: 10, padding: 12, border: ".5px solid var(--bd, #ddd)", borderRadius: 8 }}>
          <div style={{ fontSize: 11.5, color: "var(--tm)", marginBottom: 8 }}>
            Unggah laporan pencairan (Income) dari Seller Centre Shopee. Sistem mencocokkan No. Pesanan dengan order Shopee Anda, menampilkan pratinjau, dan BARU membukukan setelah Anda mengisi mutasi bank dan menekan &ldquo;Catat pencairan&rdquo;.
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <input type="file" accept=".xlsx" aria-label="Berkas pencairan Shopee (.xlsx)" onChange={e => { setFile(e.target.files?.[0] ?? null); setPr(null); setPesan(""); }} />
            <button type="button" className="btn-def" onClick={baca} disabled={busy}>{busy ? "Membaca…" : "Baca berkas"}</button>
          </div>
          {pesan && (
            <div role="alert" className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginTop: 8 }}>
              <i className="ti ti-alert-circle" /> {pesan}
              {pr?.kolomDitemukan && pr.kolomDitemukan.length > 0 && (
                <div data-kolom-ditemukan style={{ marginTop: 4, fontSize: 10.5 }}>Kolom yang ditemukan: {pr.kolomDitemukan.join(" | ")}</div>
              )}
            </div>
          )}

          {pr && p && file && (
            <div key={versi} data-pratinjau>
              <div style={{ marginTop: 10, fontSize: 11.5 }}>
                Berkas <b>{pr.namaFile}</b> (sheet {pr.sheet}): {pr.jumlahBaris} baris dibaca{pr.dilewati ? `, ${pr.dilewati} baris ringkasan dilewati` : ""}{pr.barisSkuDiabaikan ? `, ${pr.barisSkuDiabaikan} baris per-SKU diabaikan (dihitung sekali per order)` : ""}.
                {" "}Order Shopee di sistem yang belum cair tapi belum muncul di berkas: <b data-tidak-di-berkas>{p.orderSistemTidakDiBerkas}</b>.
              </div>
              <div data-catatan-akun style={{ marginTop: 4, fontSize: 10.5, color: "#6b7280" }}>
                Berkas Shopee ini hanya memuat <b>satu akun toko</b>. Order toko lain akan tampil sebagai &quot;tidak ada di sistem&quot;, dan order sistem toko lain sebagai &quot;belum muncul di berkas&quot; — itu wajar; impor berkas tiap akun sendiri-sendiri.
              </div>
              {p.gandaDiBerkas.length > 0 && (
                <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginTop: 6 }}>
                  Nomor pesanan ganda di berkas: {p.gandaDiBerkas.join(", ")}. Perbaiki berkasnya dulu — pembukuan dikunci.
                </div>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                {KELOMPOK.map(k => (
                  <div key={k.kunci} data-kelompok={k.kunci} style={{ border: ".5px solid var(--bd, #ddd)", borderRadius: 6, padding: "6px 10px", minWidth: 150 }}>
                    <div style={{ fontSize: 10.5, color: k.warna }}>{k.judul}</div>
                    <div style={{ fontWeight: 600 }}>{p.kelompok[k.kunci].length} baris</div>
                    <div style={{ fontSize: 10.5 }}>{rp(p.kelompok[k.kunci].reduce((a, x) => a + x.dana, 0))}</div>
                  </div>
                ))}
              </div>

              <div style={{ display: "flex", gap: 24, flexWrap: "wrap", marginTop: 10, fontSize: 11.5 }}>
                <div data-per-toko>
                  <div style={{ fontWeight: 500 }}>Per toko</div>
                  {p.perToko.length === 0 ? <div>—</div> : p.perToko.map(t => <div key={t.toko}>{t.toko}: {t.jumlah} baris · {rp(t.dana)}</div>)}
                </div>
                <div data-per-tanggal>
                  <div style={{ fontWeight: 500 }}>Per tanggal dana dilepas</div>
                  {p.perTanggal.length === 0 ? <div>—</div> : p.perTanggal.map(t => <div key={t.tanggal}>{fmtTgl(t.tanggal)}: {t.jumlah} baris · {rp(t.dana)}</div>)}
                </div>
              </div>

              {KELOMPOK.map(k => p.kelompok[k.kunci].length > 0 && (
                <details key={k.kunci} open={k.kunci !== "sudahCair"} style={{ marginTop: 10 }}>
                  <summary style={{ cursor: "pointer", fontWeight: 500, fontSize: 12, color: k.warna }}>{k.judul} ({p.kelompok[k.kunci].length})</summary>
                  <div style={{ fontSize: 10.5, color: "var(--tm)", margin: "2px 0 4px" }}>{k.ket}</div>
                  <TabelItem items={p.kelompok[k.kunci]} />
                </details>
              ))}

              <div style={{ marginTop: 14, fontWeight: 600, fontSize: 12.5 }}>Konfirmasi per toko dan tanggal</div>
              {p.batch.length === 0 && <div style={{ fontSize: 11.5, color: "var(--tm)" }}>Tidak ada kelompok yang bisa dibukukan dari berkas ini.</div>}
              {p.batch.map(b => <KartuKonfirmasi key={b.key} batch={b} rekening={rekening} file={file} onSelesai={() => { /* halaman direvalidasi server */ }} />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
