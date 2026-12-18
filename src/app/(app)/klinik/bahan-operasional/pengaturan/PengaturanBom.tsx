"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { BOM_AKUN_DEFAULT, BOM_PERAN, BOM_PERAN_LABEL, akunAwal, type BomItemDaftar, type BomSetelan } from "@/lib/bahan-operasional-medis";
import { BomStatusControl } from "../BomStatusControl";
import { cariBarangBom, setelBom } from "../actions";

/** Pengaturan Owner: saklar, akun beban, peran yang boleh mencatat, batas mundur, dan DAFTAR BARANG. Bukan <form>. */
export function PengaturanBom({ setelan, akun, daftar }: {
  setelan: BomSetelan; akun: { code: string; name: string }[]; daftar: BomItemDaftar[];
}) {
  const router = useRouter();
  const [pending, mulai] = useTransition();
  const [aktif, setAktif] = useState(setelan.aktif);
  const [code, setCode] = useState(akunAwal(setelan.beban_code, akun));
  const [peran, setPeran] = useState<string[]>(setelan.peran);
  const [mundur, setMundur] = useState(String(setelan.mundur_hari));
  const [kata, setKata] = useState("");
  const [hasilCari, setHasilCari] = useState<BomItemDaftar[] | null>(null);
  const [hasil, setHasil] = useState<{ ok: boolean; teks: string } | null>(null);
  const jalan = (fn: () => Promise<{ ok: true; pesan: string } | { ok: false; error: string }>) => mulai(async () => {
    const res = await fn();
    setHasil(res.ok ? { ok: true, teks: res.pesan } : { ok: false, teks: res.error });
    if (res.ok) router.refresh();
  });
  return (
    <div onKeyDownCapture={jagaEnterForm} style={{ display: "grid", gap: 14 }}>
      <div style={{ display: "grid", gap: 8 }}>
        <label style={{ fontSize: 12 }}><input type="checkbox" checked={aktif} onChange={e => setAktif(e.target.checked)} /> Fitur aktif (perawat/admin boleh mencatat)</label>
        <label style={{ fontSize: 11 }}>Akun beban (jurnal: Beban di debit, Persediaan di kredit)
          <select className="fi" value={code} onChange={e => setCode(e.target.value)} style={{ display: "block", width: 360 }}>
            <option value="">— belum diatur —</option>
            {akun.map(a => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
          </select>
          {!setelan.beban_code && !akun.some(a => a.code === BOM_AKUN_DEFAULT) && <span style={{ display: "block", color: "#b45309", marginTop: 3 }}>Akun {BOM_AKUN_DEFAULT} (Beban Operasional Medis) tidak ditemukan atau tidak aktif di COA. Aktifkan akun itu di COA, atau pilih akun beban lain.</span>}
          {!setelan.beban_code && akun.some(a => a.code === BOM_AKUN_DEFAULT) && <span style={{ display: "block", color: "var(--tm)", marginTop: 3 }}>Terpilih otomatis: {BOM_AKUN_DEFAULT} (keputusan 18 Des). Belum tersimpan sampai Anda menekan Simpan setelan.</span>}
        </label>
        <div style={{ fontSize: 11 }}>Peran yang boleh mencatat (Owner selalu boleh)
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 4 }}>
            {BOM_PERAN.map(p => (
              <label key={p} style={{ fontSize: 11.5 }}><input type="checkbox" checked={peran.includes(p)} onChange={e => setPeran(cur => e.target.checked ? [...cur, p] : cur.filter(x => x !== p))} /> {BOM_PERAN_LABEL[p]}</label>
            ))}
          </div>
        </div>
        <label style={{ fontSize: 11 }}>Boleh mundur tanggal (hari) untuk non-Owner
          <input className="fi" inputMode="numeric" value={mundur} onChange={e => setMundur(e.target.value)} style={{ display: "block", width: 80 }} />
        </label>
        <div style={{ fontSize: 10.5, color: "var(--tm)" }}>Mencentang Aktif juga memberlakukan aturan BMHP baru: barang &quot;hanya Bahan Operasional&quot; tidak bisa lagi dipilih sebagai BMHP.</div>
        <div><button type="button" className="btn-acc" disabled={pending} onClick={() => jalan(() => setelBom({ aktif, beban_code: code, peran, mundur_hari: Number(mundur) }))}>Simpan setelan</button></div>
      </div>

      <div>
        <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 6 }}>Daftar barang Bahan Operasional Medis ({daftar.length})</div>
        <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 6 }}>Hanya barang di daftar ini yang bisa dicatat di layar Bahan Operasional Medis; barang lain (mis. spuit) ditolak database. Setelah fitur aktif, barang &quot;hanya Bahan Operasional&quot; tidak bisa lagi dipilih sebagai BMHP baru; barang &quot;juga boleh di BMHP&quot; tetap bisa. Barang susulan: cari di bawah atau ubah di layar edit barang, tanpa kode baru.</div>
        <div style={{ display: "grid", gap: 8, marginBottom: 10 }}>
          {daftar.length === 0 && <span style={{ fontSize: 11, color: "var(--td)" }}>Daftar masih kosong. Tambahkan barang di bawah (atau jalankan skrip usulan setelah di-ACC).</span>}
          {daftar.map(d => (
            <div key={d.item_id} style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap", borderBottom: ".5px solid var(--bd, #e5e7eb)", paddingBottom: 6 }}>
              <div style={{ width: 260, fontSize: 12 }}>{d.name}<div style={{ fontSize: 10.5, color: "var(--td)" }}>{d.code ?? "—"} · {d.unit}{d.nonaktif ? " · nonaktif/bukan persediaan (tidak bisa dicatat)" : ""}</div></div>
              <BomStatusControl itemId={d.item_id} status={d.status} />
            </div>
          ))}
        </div>
        <div style={{ fontSize: 12, fontWeight: 500, marginBottom: 6 }}>Tambah barang ke daftar</div>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <input className="fi" placeholder="Cari nama atau kode barang (min. 2 huruf)" value={kata} onChange={e => setKata(e.target.value)} style={{ width: 320 }} />
          <button type="button" className="btn-def" disabled={pending || kata.trim().length < 2} onClick={() => mulai(async () => {
            const res = await cariBarangBom(kata);
            if (res.ok) { setHasilCari(res.hasil); setHasil(null); } else setHasil({ ok: false, teks: res.error });
          })}>Cari</button>
        </div>
        {hasilCari && (
          <div style={{ display: "grid", gap: 8 }}>
            {hasilCari.length === 0 && <span style={{ fontSize: 11, color: "var(--td)" }}>Tidak ada barang persediaan aktif yang cocok.</span>}
            {hasilCari.map(d => (
              <div key={d.item_id} style={{ display: "flex", gap: 10, alignItems: "flex-start", flexWrap: "wrap" }}>
                <div style={{ width: 260, fontSize: 12 }}>{d.name}<div style={{ fontSize: 10.5, color: "var(--td)" }}>{d.code ?? "—"} · {d.unit}</div></div>
                <BomStatusControl itemId={d.item_id} status={d.status} />
              </div>
            ))}
          </div>
        )}
      </div>
      {hasil && (
        <div className="p2ban" role={hasil.ok ? "status" : "alert"} style={hasil.ok
          ? { background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" } : { background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          {hasil.teks}
        </div>
      )}
    </div>
  );
}
