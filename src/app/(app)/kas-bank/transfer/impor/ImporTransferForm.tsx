"use client";

import { useRef, useState, useTransition } from "react";
import { periksaImporTransfer, postingImporTransfer } from "./actions";
import type { HasilImporTransfer, PratinjauImporTransfer } from "./types";

const rp = (n: number | null | undefined) => n === null || n === undefined ? "—" : "Rp " + Number(n).toLocaleString("id-ID", { maximumFractionDigits: 2 });
const merah = { background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" } as const;
const hijau = { background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" } as const;

function unduhXlsx(base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url; a.download = "Hasil-Impor-Transfer-KamoGroup.xlsx"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ImporTransferForm() {
  const [pratinjau, setPratinjau] = useState<Extract<PratinjauImporTransfer, { ok: true }> | null>(null);
  const [hasil, setHasil] = useState<Extract<HasilImporTransfer, { ok: true }> | null>(null);
  const [error, setError] = useState("");
  const [yakin, setYakin] = useState(false);
  const [yakinDuplikat, setYakinDuplikat] = useState(false);
  const [pending, startTransition] = useTransition();
  const berkas = useRef<File | null>(null);
  const busy = useRef(false);

  const reset = () => { setPratinjau(null); setHasil(null); setError(""); setYakin(false); setYakinDuplikat(false); };
  const kirim = (file: File, extra: Record<string, string> = {}) => {
    const data = new FormData();
    data.set("file", file);
    for (const [k, v] of Object.entries(extra)) data.set(k, v);
    return data;
  };
  const periksa = (form: HTMLFormElement) => {
    if (busy.current) return;
    const file = new FormData(form).get("file");
    if (!(file instanceof File) || !file.size) { setError("Pilih berkas Excel (.xlsx) atau CSV."); return; }
    busy.current = true; berkas.current = file;
    startTransition(async () => {
      reset();
      try {
        const r = await periksaImporTransfer(kirim(file));
        if (!r.ok) setError(r.error); else setPratinjau(r);
      } catch { setError("Hasil pemeriksaan belum diterima. Coba periksa ulang."); }
      finally { busy.current = false; }
    });
  };
  const posting = () => {
    const file = berkas.current;
    if (!file || busy.current) return;
    busy.current = true;
    startTransition(async () => {
      setError("");
      try {
        const r = await postingImporTransfer(kirim(file, { konfirmasi: yakin ? "1" : "0", konfirmasi_peringatan: yakinDuplikat ? "1" : "0" }));
        if (!r.ok) setError(r.error); else { setHasil(r); setPratinjau(null); }
      } catch { setError("Respons posting tidak diterima. Unggah berkas yang sama lagi untuk memeriksa; sistem mencegah posting ganda."); }
      finally { busy.current = false; }
    });
  };

  const adaPeringatan = (pratinjau?.jumlahPeringatan ?? 0) > 0;
  return <div style={{ display: "grid", gap: 12 }}>
    <form onSubmit={(e) => { e.preventDefault(); periksa(e.currentTarget); }} onChange={() => { if (pratinjau || hasil) reset(); }}
      style={{ display: "flex", gap: 10, alignItems: "end", flexWrap: "wrap" }}>
      <label className="flab">Berkas Excel (.xlsx) atau CSV *
        <input className="fi" type="file" name="file" required accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={pending} />
      </label>
      <button type="submit" className="btn-def" disabled={pending}>{pending && !pratinjau && !hasil ? "Memeriksa…" : "Periksa berkas"}</button>
    </form>

    {error && <div className="p2ban" role="alert" style={merah}>{error}</div>}

    {pratinjau && <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: 8 }}>
        <div className="card" style={{ background: pratinjau.jumlahError ? "#fef2f2" : "#e8f5ee" }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: "var(--tm)" }}>SIAP DIPOSTING</div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{pratinjau.jumlahOk} transfer · {rp(pratinjau.totalOk)}</div>
        </div>
        <div className="card" style={{ background: pratinjau.jumlahError ? "#fef2f2" : "var(--sf1)" }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: "var(--tm)" }}>BERMASALAH</div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{pratinjau.jumlahError} baris</div>
        </div>
        {pratinjau.jumlahSudah > 0 && <div className="card" style={{ background: "var(--sf1)" }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: "var(--tm)" }}>SUDAH TERPOSTING (BERKAS INI)</div>
          <div style={{ fontSize: 13, fontWeight: 700 }}>{pratinjau.jumlahSudah} baris</div>
        </div>}
        <div className="card" style={{ background: "var(--sf1)" }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: "var(--tm)" }}>BERKAS</div>
          <div style={{ fontSize: 12, fontWeight: 600, wordBreak: "break-all" }}>{pratinjau.namaBerkas}</div>
        </div>
      </div>

      {pratinjau.jumlahError > 0 && <div className="p2ban" role="alert" style={merah}>
        Ada {pratinjau.jumlahError} baris bermasalah. <strong>Tidak ada yang bisa diposting</strong> sampai semuanya diperbaiki di berkas; perbaiki lalu periksa ulang.
      </div>}
      {adaPeringatan && <div className="p2ban" role="status" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
        {pratinjau.jumlahPeringatan} baris punya peringatan kemungkinan duplikat (lihat kolom Status). Peringatan tidak memblokir, tetapi periksa dulu sebelum memposting.
      </div>}

      <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 1180 }}>
        <thead><tr><th>Baris</th><th>Tanggal</th><th>Cabang asal</th><th>Rekening asal</th><th>Cabang tujuan</th><th>Rekening tujuan</th><th style={{ textAlign: "right" }}>Nominal</th><th style={{ textAlign: "right" }}>Biaya admin</th><th>Keterangan</th><th>Status</th></tr></thead>
        <tbody>{pratinjau.rows.map((r) => <tr key={r.baris} style={r.status === "error" ? { background: "#fef2f2" } : undefined}>
          <td style={{ fontSize: 11 }}>{r.baris}</td>
          <td style={{ fontSize: 11 }}>{r.tanggal ?? "—"}</td>
          <td style={{ fontSize: 11 }}>{r.asalCabangNama}</td>
          <td style={{ fontSize: 11 }}>{r.asalNama}{r.asalKode && <div style={{ color: "var(--td)", fontSize: 10 }}>{r.asalKode}</div>}</td>
          <td style={{ fontSize: 11 }}>{r.tujuanCabangNama}{r.antarCabang && <div style={{ color: "var(--tm)", fontSize: 10 }}>Antar cabang</div>}</td>
          <td style={{ fontSize: 11 }}>{r.tujuanNama}{r.tujuanKode && <div style={{ color: "var(--td)", fontSize: 10 }}>{r.tujuanKode}</div>}</td>
          <td style={{ fontSize: 11, textAlign: "right" }}>{rp(r.nominal)}</td>
          <td style={{ fontSize: 11, textAlign: "right" }}>{r.biaya > 0 ? rp(r.biaya) : "—"}</td>
          <td style={{ fontSize: 11 }}>{[r.keterangan, r.referensi && `(Ref: ${r.referensi})`].filter(Boolean).join(" ")}</td>
          <td style={{ fontSize: 11 }}>
            <span className={`bge ${r.status === "error" ? "x" : "g"}`}>{r.status === "ok" ? "OK" : r.status === "sudah" ? "Sudah terposting" : "Error"}</span>
            {r.status === "sudah" && r.noTransferSebelumnya && <div style={{ fontSize: 10 }}>{r.noTransferSebelumnya}</div>}
            {r.errors.map((e) => <div key={e} style={{ color: "#b91c1c", fontSize: 10.5 }}>{e}</div>)}
            {r.warnings.map((w) => <div key={w} style={{ color: "#92400e", fontSize: 10.5 }}>⚠ {w}</div>)}
            {r.notes.map((n) => <div key={n} style={{ color: "var(--tm)", fontSize: 10.5 }}>{n}</div>)}
          </td>
        </tr>)}</tbody>
        <tfoot><tr><th colSpan={6}>Total siap diposting</th><th style={{ textAlign: "right" }}>{rp(pratinjau.totalOk)}</th><th colSpan={3}>{pratinjau.jumlahOk} transfer</th></tr></tfoot>
      </table></div>

      {pratinjau.bisaPosting ? <div style={{ display: "grid", gap: 8, maxWidth: 720 }}>
        {adaPeringatan && <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "flex-start" }}>
          <input type="checkbox" checked={yakinDuplikat} onChange={(e) => setYakinDuplikat(e.target.checked)} disabled={pending} />
          Saya sudah memeriksa peringatan duplikat dan transfer ini memang harus dicatat.
        </label>}
        <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "flex-start" }}>
          <input type="checkbox" checked={yakin} onChange={(e) => setYakin(e.target.checked)} disabled={pending} />
          Saya sudah memeriksa pratinjau: {pratinjau.jumlahOk} transfer senilai {rp(pratinjau.totalOk)} akan dicatat dan mengubah saldo rekening.
        </label>
        <div><button type="button" className="btn-acc" onClick={posting} disabled={pending || !yakin || (adaPeringatan && !yakinDuplikat)}>
          {pending ? "Memposting…" : `Posting ${pratinjau.jumlahOk} transfer`}
        </button></div>
      </div> : pratinjau.jumlahError === 0 && <p style={{ fontSize: 12, color: "var(--tm)" }}>Tidak ada transfer baru untuk diposting.</p>}
    </>}

    {hasil && <>
      <div className="p2ban" role="status" style={hasil.lengkap ? hijau : merah}>
        {hasil.pesan} Total {rp(hasil.totalPosted)}.
      </div>
      <div><button type="button" className="btn-def" onClick={() => unduhXlsx(hasil.xlsxBase64)}>Unduh hasil (.xlsx)</button>{" "}
        {!hasil.lengkap && <button type="button" className="btn-acc" onClick={posting} disabled={pending}>
          {pending ? "Melanjutkan…" : "Coba lagi baris yang belum terposting"}
        </button>}</div>
      <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 640 }}>
        <thead><tr><th>Baris</th><th>Status</th><th>Nomor transfer</th><th>Pesan</th></tr></thead>
        <tbody>{hasil.rows.map((r) => <tr key={r.baris}>
          <td style={{ fontSize: 11 }}>{r.baris}</td>
          <td style={{ fontSize: 11 }}><span className={`bge ${r.status === "posted" || r.status === "sudah" ? "g" : "x"}`}>{r.status === "posted" ? "Terposting" : r.status === "sudah" ? "Sudah ada" : r.status === "gagal" ? "Gagal" : "Belum diproses"}</span></td>
          <td style={{ fontSize: 11, fontWeight: 600 }}>{r.noTransfer ?? "—"}</td>
          <td style={{ fontSize: 11, color: r.status === "gagal" ? "#b91c1c" : undefined }}>{r.pesan}</td>
        </tr>)}</tbody>
      </table></div>
    </>}
  </div>;
}
