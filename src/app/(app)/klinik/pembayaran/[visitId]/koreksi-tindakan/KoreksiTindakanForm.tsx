"use client";
import { useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { NumberInput } from "@/components/NumberInput";
import { kalimatSelisih, kalimatUangMukaIkut, nilaiBaru, ringkasanHasil, rupiah, susunTambahan, type HapusRpc, type HasilKoreksi, type KonteksKoreksi, type PilihanPengganti } from "@/lib/koreksi-tindakan";
import type { ResepPaket } from "@/lib/paket-klinik";
import { pratinjauKoreksiTindakan, simpanKoreksiTindakan } from "./actions";

type ItemKatalog = { id: string; kode: string; nama: string; satuan: string; harga: number; jasa: boolean; stok: number | null };
type PaketKatalog = { id: string; nama: string; harga: number; resep: ResepPaket };
type HargaItem = Record<string, { satuan: string; harga: number; units: { unit: string; factor: number; harga: number }[] }>;
type Baris = PilihanPengganti & { uid: string };

/**
 * Koreksi tindakan setelah bayar. Tiga langkah untuk pengguna: (1) tandai baris yang salah di sisi tagihan (dan baris rekam medis yang tertinggal),
 * (2) pilih pengganti dari katalog lalu "Lihat akibat uang", (3) "Simpan koreksi". Semua uang/stok/jurnal diputuskan database dalam satu transaksi.
 */
export function KoreksiTindakanForm({ visitId, invoiceId, konteks, katalog, paket, hargaItem, requestKey, kembaliHref }: {
  visitId: string; invoiceId: string; konteks: KonteksKoreksi; katalog: ItemKatalog[]; paket: PaketKatalog[]; hargaItem: HargaItem; requestKey: string; kembaliHref: string;
}) {
  const [hapus, setHapus] = useState<Set<string>>(new Set());
  const [tarikRm, setTarikRm] = useState<Set<string>>(new Set());
  const [baris, setBaris] = useState<Baris[]>([]);
  const [cari, setCari] = useState("");
  const [alasan, setAlasan] = useState("");
  const [paham, setPaham] = useState(false);
  const [pratinjau, setPratinjau] = useState<HasilKoreksi | null>(null);
  const [pesan, setPesan] = useState<string | null>(null);
  const [hasil, setHasil] = useState<HasilKoreksi | null>(null);
  const [key] = useState(requestKey);
  const [sibuk, mulai] = useTransition();
  const urut = useRef(0);

  const resep = useMemo(() => new Map(paket.map((p) => [p.id, p.resep])), [paket]);
  const hargaSatuan = (itemId: string, satuan: string, faktor: number) => {
    const h = hargaItem[itemId]; if (!h) return 0;
    if (satuan === h.satuan) return h.harga;
    return h.units.find((u) => u.unit === satuan)?.harga ?? h.harga * faktor;
  };
  const susun = useMemo(() => susunTambahan(baris, resep, hargaSatuan), [baris, resep]); // eslint-disable-line react-hooks/exhaustive-deps
  const tambahan = susun.ok ? susun.add : [];
  const totalBaru = nilaiBaru(konteks.invoice_lines, hapus, tambahan);
  const diterima = Number(konteks.received);
  const sisaTagihan = konteks.invoice_lines.filter((l) => !hapus.has(l.id)).length + tambahan.length;
  const ada = hapus.size + tarikRm.size + baris.length > 0;
  const hasilCari = cari.trim().length < 2 ? [] : [
    ...paket.filter((p) => p.nama.toLowerCase().includes(cari.trim().toLowerCase())).slice(0, 4).map((p) => ({ tipe: "paket" as const, id: p.id, nama: p.nama, harga: p.harga })),
    ...katalog.filter((i) => `${i.kode} ${i.nama}`.toLowerCase().includes(cari.trim().toLowerCase())).slice(0, 8).map((i) => ({ tipe: "item" as const, id: i.id, nama: i.nama, harga: i.harga })),
  ].slice(0, 10);

  const ubahSet = (set: Set<string>, id: string, simpan: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); simpan(n); setPratinjau(null); setPesan(null); };
  const tambah = (tipe: "item" | "paket", id: string) => {
    urut.current += 1; const uid = `${id}-${urut.current}`;
    if (tipe === "paket") { const p = paket.find((x) => x.id === id)!; setBaris([...baris, { uid, jenis: "paket", paket_id: id, nama: p.nama, jumlah: 1, harga: p.harga }]); }
    else { const i = katalog.find((x) => x.id === id)!; setBaris([...baris, { uid, jenis: "item", item_id: id, nama: i.nama, qty: 1, harga: i.harga, satuan: i.satuan }]); }
    setCari(""); setPratinjau(null); setPesan(null);
  };
  const ubahBaris = (uid: string, patch: Partial<{ qty: number; harga: number; jumlah: number }>) => { setBaris(baris.map((b) => (b.uid === uid ? ({ ...b, ...patch } as Baris) : b))); setPratinjau(null); setPesan(null); };

  const bentuk = () => {
    const rm: HapusRpc[] = [...[...hapus].map((id) => ({ invoice_item_id: id })), ...[...tarikRm].map((id) => ({ prescription_item_id: id }))];
    const f = new FormData();
    f.set("invoice_id", invoiceId); f.set("visit_id", visitId); f.set("reason", alasan); f.set("request_key", key);
    f.set("remove", JSON.stringify(rm)); f.set("add", JSON.stringify(tambahan));
    return f;
  };
  const lihat = () => mulai(async () => {
    setPesan(null); setPratinjau(null);
    if (!susun.ok) { setPesan(susun.pesan); return; }
    const r = await pratinjauKoreksiTindakan(bentuk());
    if (r.ok) setPratinjau(r.hasil); else setPesan(r.pesan);
  });
  const simpan = () => mulai(async () => {
    setPesan(null);
    const r = await simpanKoreksiTindakan(bentuk());
    if (r.ok) setHasil(r.hasil); else setPesan(r.pesan);
  });

  if (hasil) {
    return <div className="card" role="status">
      <div className="card-hd"><span><i className="ti ti-circle-check" /> Koreksi {hasil.invoice_no} tersimpan</span></div>
      <ul style={{ fontSize: 11.5, paddingLeft: 18 }}>{ringkasanHasil(hasil).map((t) => <li key={t}>{t}</li>)}</ul>
      <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
        <Link href={kembaliHref} className="btn-def"><i className="ti ti-arrow-left" /> Kembali ke tagihan{hasil.still_due > 0 ? " (terima selisih)" : ""}</Link>
        {hasil.advance && <Link href="/kas-bank/refund" className="btn-def"><i className="ti ti-cash-banknote" /> Refund Uang Muka</Link>}
      </div>
    </div>;
  }

  const siap = ada && sisaTagihan > 0 && alasan.replace(/\s/g, "").length >= 5 && !!pratinjau && paham && !sibuk;
  return <div className="card">
    {konteks.state === "B" && <div className="p2ban" role="alert" style={{ marginBottom: 8 }}>Penerimaan {rupiah(diterima)} sudah dibatalkan sebelumnya, tetapi pelanggan sudah membayar. Jangan tagih ulang: koreksi di sini lalu uangnya dicatat ulang sesuai tagihan baru.</div>}
    <p style={{ fontSize: 11 }}>Uang yang sudah diterima {rupiah(diterima)} ({konteks.parts.map((p) => `${p.method} ${rupiah(p.amount)}`).join(", ")}). Tagihan tetap SATU nomor ({konteks.invoice_no}); tidak ada tagihan baru.</p>
    {kalimatUangMukaIkut(konteks.advance_carry, konteks.advance_carry_nos) && <p style={{ fontSize: 11 }} data-testid="uang-muka-ikut">{kalimatUangMukaIkut(konteks.advance_carry, konteks.advance_carry_nos)}</p>}
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(280px,1fr))", gap: 12, marginTop: 8 }}>
      <section aria-label="Tagihan sekarang">
        <b style={{ fontSize: 12 }}>Tagihan sekarang</b>
        <ul style={{ listStyle: "none", padding: 0, margin: "6px 0" }}>
          {konteks.invoice_lines.map((l) => <li key={l.id} style={{ fontSize: 11.5, padding: "3px 0", opacity: hapus.has(l.id) ? 0.5 : 1 }}>
            <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input type="checkbox" disabled={l.locked} checked={hapus.has(l.id)} onChange={() => ubahSet(hapus, l.id, setHapus)} aria-label={`Ganti atau buang ${l.deskripsi}`} />
              <span style={{ textDecoration: hapus.has(l.id) ? "line-through" : undefined }}>{l.package_name ? `${l.package_name} — ` : ""}{l.deskripsi} × {l.qty} · {rupiah(l.harga)}</span>
            </label>
          </li>)}
        </ul>
      </section>
      <section aria-label="Rekam medis">
        <b style={{ fontSize: 12 }}>Rekam medis</b>
        <ul style={{ listStyle: "none", padding: 0, margin: "6px 0" }}>
          {konteks.record_rows.map((r) => {
            const yatim = !r.on_invoice && !r.withdrawn;
            const ikut = r.on_invoice ? konteks.invoice_lines.some((l) => l.prescription_item_id === r.id && hapus.has(l.id)) : false;
            return <li key={r.id} style={{ fontSize: 11.5, padding: "3px 0", opacity: r.withdrawn ? 0.5 : 1 }}>
              {yatim
                ? <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="checkbox" checked={tarikRm.has(r.id)} onChange={() => ubahSet(tarikRm, r.id, setTarikRm)} aria-label={`Tarik dari penagihan ${r.nama}`} />
                  <span>{r.nama} × {r.qty} <em style={{ color: "#92400e" }}>tidak ada di tagihan — centang untuk menarik dari penagihan</em></span>
                </label>
                : <span>{r.nama} × {r.qty} <em style={{ color: "var(--tm)" }}>{r.withdrawn ? "sudah ditarik" : ikut ? "akan ditarik bersama baris tagihan" : r.on_invoice ? "di tagihan" : ""}</em></span>}
            </li>;
          })}
        </ul>
      </section>
    </div>

    <div style={{ marginTop: 10 }}>
      <label className="flab" htmlFor="cari-pengganti">Item pengganti (barang, jasa, atau paket)</label>
      <input id="cari-pengganti" className="fi" value={cari} onChange={(e) => setCari(e.target.value)} placeholder="ketik minimal 2 huruf, mis. Pentacat" autoComplete="off" />
      {hasilCari.length > 0 && <ul role="listbox" aria-label="Hasil pencarian" style={{ listStyle: "none", padding: 0, margin: "4px 0", border: "1px solid var(--bd, #e5e7eb)", borderRadius: 6 }}>
        {hasilCari.map((h) => <li key={`${h.tipe}-${h.id}`}><button type="button" className="btn-def" style={{ width: "100%", textAlign: "left", border: 0 }} onClick={() => tambah(h.tipe, h.id)}>{h.tipe === "paket" ? "Paket · " : ""}{h.nama} · {rupiah(h.harga)}</button></li>)}
      </ul>}
      {baris.length > 0 && <ul style={{ listStyle: "none", padding: 0, margin: "6px 0" }}>
        {baris.map((b) => <li key={b.uid} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 11.5, padding: "3px 0", flexWrap: "wrap" }}>
          <b>{b.jenis === "paket" ? "Paket · " : ""}{b.nama}</b>
          <label>Jumlah <NumberInput type="number" min={1} step={1} className="fi" style={{ width: 64 }} value={b.jenis === "paket" ? b.jumlah : b.qty}
            onChange={(e) => ubahBaris(b.uid, b.jenis === "paket" ? { jumlah: Math.max(1, Math.floor(Number(e.target.value) || 1)) } : { qty: Math.max(1, Math.floor(Number(e.target.value) || 1)) })} /></label>
          <label>{b.jenis === "paket" ? "Harga per paket" : "Harga"} <NumberInput type="number" min={0} className="fi" style={{ width: 110 }} value={b.harga} onChange={(e) => ubahBaris(b.uid, { harga: Math.max(0, Number(e.target.value) || 0) })} /></label>
          <button type="button" className="btn-def" onClick={() => { setBaris(baris.filter((x) => x.uid !== b.uid)); setPratinjau(null); }}>Buang</button>
        </li>)}
      </ul>}
    </div>

    <div role="status" data-testid="akibat-uang" style={{ margin: "10px 0", padding: 8, background: "#f8fafc", borderRadius: 6, fontSize: 11.5 }}>
      <div>Total tagihan: {rupiah(konteks.total)} → <b>{rupiah(totalBaru)}</b></div>
      <div>{ada ? kalimatSelisih(totalBaru, diterima, konteks.has_customer) : "Pilih baris yang salah dan item penggantinya untuk melihat akibat uang."}</div>
      {sisaTagihan === 0 && ada && <div style={{ color: "#b91c1c" }}>Semua baris tidak boleh dikosongkan; untuk membatalkan seluruh tagihan pakai Batalkan tagihan.</div>}
    </div>

    <label className="flab" htmlFor="alasan-koreksi">Alasan *</label>
    <input id="alasan-koreksi" className="fi" value={alasan} maxLength={500} onChange={(e) => { setAlasan(e.target.value); setPesan(null); }} placeholder="mis. salah input, seharusnya Pentacat; sesuai dokter" />
    <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
      <button type="button" className="btn-def" disabled={!ada || sibuk || sisaTagihan === 0} onClick={lihat}>{sibuk && !pratinjau ? "Memeriksa…" : "Lihat akibat uang"}</button>
    </div>
    {pratinjau && <div role="note" data-testid="hasil-pratinjau" style={{ marginTop: 8, fontSize: 11.5 }}>
      <b>Pratinjau database:</b>
      <ul style={{ paddingLeft: 18, margin: "4px 0" }}>{ringkasanHasil({ ...pratinjau, replayed: false }).map((t) => <li key={t}>{t}</li>)}</ul>
    </div>}
    <label style={{ display: "flex", gap: 6, alignItems: "center", fontSize: 11, marginTop: 8 }}>
      <input type="checkbox" checked={paham} onChange={(e) => setPaham(e.target.checked)} />
      Saya paham: penerimaan lama dibalik lalu dicatat ulang; stok, HPP, dan rekam medis ikut diperbarui sekaligus.
    </label>
    {pesan && <div className="p2ban" role="alert" style={{ marginTop: 8 }}>{pesan}</div>}
    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
      <button type="button" className="btn-def" style={{ color: "#b91c1c", borderColor: "#fca5a5" }} disabled={!siap} onClick={simpan}>{sibuk && pratinjau ? "Memproses…" : "Simpan koreksi"}</button>
      <Link href={kembaliHref} className="btn-def">Tidak jadi</Link>
    </div>
  </div>;
}
