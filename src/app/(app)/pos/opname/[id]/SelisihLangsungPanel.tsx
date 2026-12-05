import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { bacaSelisihLangsung, barisKurangTanpaHarga, qtyTeks, rupiahSelisih } from "@/lib/opname-selisih-langsung";
import { SelisihLangsungTabel } from "./SelisihLangsungTabel";

// PR B (Andri 4 Des 2026): PANTAU SELISIH LANGSUNG — kondisi hasil hitung saat ini (minus/plus qty, HPP, harga jual, neto, terjual sejak kunci, belum dihitung).
// Blok TERPISAH dari layar hitung. Panel ini untuk Owner/Finance (rekap seluruh SO, Excel/CSV): petugas yang boleh menghitung (peran_lihat PETUGAS, keputusan pemilik
// 4 Des 2026) kini melihat angka langsung di layar hitung sendiri (HitungTabelLangsung), jadi panel tidak ditampilkan lagi untuknya. Database menolak peran tanpa hak hitung
// dengan 42501 dan panel tidak tampil; sebelum migrasi terpasang (fungsi belum ada) panel juga tidak tampil.
// Angka HPP = PERKIRAAN dari lapisan stok saat ini; angka final = kuitansi saat SO diposting. Hanya membaca; tidak ada tombol yang mengubah stok.

const SEMBUNYI = new Set(["42501", "PGRST202", "42883"]);
const kartu = { padding: "8px 10px", border: ".5px solid var(--bd, #e5e7eb)", borderRadius: 8 } as const;
const angka = { fontSize: 13, fontWeight: 700 } as const;

export async function SelisihLangsungPanel({ orderId }: { orderId: string }) {
  let data: unknown; let error: { code?: string | null; message?: string } | null;
  try {
    const supabase = await createClient();
    ({ data, error } = await supabase.rpc("opname_selisih_langsung", { p_order_id: orderId }));
  } catch { data = null; error = { code: "THROWN" }; }
  if (error) {
    if (SEMBUNYI.has(String(error.code ?? ""))) return null;
    return <div id="selisih-langsung" className="p2ban" role="status">Pantau selisih belum dapat dimuat. Muat ulang halaman.</div>;
  }
  const h = bacaSelisihLangsung(data);
  if (!h) return <div id="selisih-langsung" className="p2ban" role="status">Pantau selisih tidak valid. Muat ulang halaman; bila berulang hubungi pengelola sistem.</div>;
  const r = h.ringkasan;
  if (r.peran_lihat === "PETUGAS") return null;
  const tanpaHarga = barisKurangTanpaHarga(h.baris);
  const jam = new Date(r.dihitung_pada).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div id="selisih-langsung" className="crm-sec">
      <SecHeader num="02B" title="PANTAU SELISIH (PERKIRAAN)"
        desc={`Kondisi hasil hitung saat ini untuk ${r.cakupan === "sebagian" ? "SO sebagian" : "SO penuh"}: minus, plus, dan nilainya. Angka HPP adalah PERKIRAAN dari lapisan stok sekarang; angka final tercatat saat SO diposting. Hanya Owner/Finance yang melihat bagian ini.`} />
      <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 8 }}>Dihitung {jam} WIB · gudang {r.gudang} · metode {r.metode_biaya === "moving_average" ? "rata-rata bergerak" : "FIFO"} · hanya barang yang sudah DIKUNCI yang terlihat</div>

      {r.posting_akan_ditolak && (
        <div className="p2ban" role="alert" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-triangle" /> Jika disimpan sekarang, posting akan DITOLAK: {r.alasan_posting_ditolak.join("; ")}.
        </div>
      )}

      {(tanpaHarga.length > 0 || r.peringatan_posting.length > 0) && (
        // SO-KURANG-TANPA-HPP (Mba Anisa 5 Des 2026): bukan penolakan. Posting lolos, stok tetap berkurang, nilai baris Rp 0; daftar ini tetap terlihat sampai HPP diisi.
        <div className="p2ban" role="status" data-tanpa-harga-kurang style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
          <i className="ti ti-alert-triangle" /> <b>{r.peringatan_posting.length ? r.peringatan_posting.join("; ") : `${tanpaHarga.length} barang kurang tanpa harga modal: lolos dengan nilai Rp 0, isi HPP nanti`}.</b>
          {tanpaHarga.length > 0 && (
            <ul style={{ margin: "4px 0 2px 18px", padding: 0 }}>
              {tanpaHarga.map((b) => <li key={b.item_id} data-tanpa-harga-baris>{b.nama} ({b.kode}) · kurang {qtyTeks(Math.abs(b.selisih_qty ?? 0))} {b.satuan} · gudang {r.gudang}</li>)}
            </ul>
          )}
          <div style={{ fontSize: 11 }}>Stok tetap berkurang; kerugian barang ini dicatat Rp 0 (tanpa jurnal) dan barangnya tercatat di hasil SO agar Finance bisa mengisi harga beli dan meminta koreksi nilai.</div>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 10, marginBottom: 10 }}>
        <div style={kartu} data-kartu="minus">
          <div className="flab">MINUS ({r.jumlah_kurang} barang)</div>
          <div style={{ ...angka, color: "#b91c1c" }}>{qtyTeks(r.minus_qty)} unit</div>
          <div style={{ fontSize: 11.5 }}>HPP (perkiraan): {rupiahSelisih(-r.minus_hpp)}</div>
          <div style={{ fontSize: 11.5 }}>Harga jual: {rupiahSelisih(-r.minus_jual)}</div>
        </div>
        <div style={kartu} data-kartu="plus">
          <div className="flab">PLUS ({r.jumlah_lebih} barang)</div>
          <div style={{ ...angka, color: "#15803d" }}>+{qtyTeks(r.plus_qty)} unit</div>
          <div style={{ fontSize: 11.5 }}>HPP (perkiraan): {rupiahSelisih(r.plus_hpp)}</div>
          <div style={{ fontSize: 11.5 }}>Harga jual: {rupiahSelisih(r.plus_jual)}</div>
        </div>
        <div style={kartu} data-kartu="neto">
          <div className="flab">NETO ({r.jumlah_dihitung} dihitung, {r.jumlah_sama} sama)</div>
          <div style={angka}>{r.neto_qty < 0 ? "−" : r.neto_qty > 0 ? "+" : ""}{qtyTeks(Math.abs(r.neto_qty))} unit</div>
          <div style={{ fontSize: 11.5 }}>HPP (perkiraan): <b>{rupiahSelisih(r.neto_hpp)}</b></div>
          <div style={{ fontSize: 11.5 }}>Harga jual: <b>{rupiahSelisih(r.neto_jual)}</b></div>
        </div>
        <div style={kartu} data-kartu="belum">
          <div className="flab">BELUM DIHITUNG (tidak dianggap nol)</div>
          <div style={angka}>{r.jumlah_belum_dihitung} barang · {qtyTeks(r.belum_dihitung_qty)} unit</div>
          <div style={{ fontSize: 11.5 }}>Potensi HPP: {rupiahSelisih(r.belum_dihitung_potensi_hpp)}</div>
          <div style={{ fontSize: 11.5 }}>Potensi harga jual: {rupiahSelisih(r.belum_dihitung_potensi_jual)}</div>
          <div style={{ fontSize: 10.5, color: "var(--tm)" }}>Tidak masuk total minus/plus. Posting hanya memproses barang yang dihitung.</div>
        </div>
        <div style={kartu} data-kartu="gerak">
          <div className="flab">SEJAK DIKUNCI (bukan selisih)</div>
          <div style={angka}>Terjual {qtyTeks(r.terjual_sejak_kunci_qty)} · masuk {qtyTeks(r.masuk_sejak_kunci_qty)} · keluar lain {qtyTeks(r.keluar_lain_sejak_kunci_qty)}</div>
          <div style={{ fontSize: 11.5 }}>{r.jumlah_bergerak_sejak_kunci} barang stoknya berubah sejak foto kunci pertama</div>
        </div>
        <div style={kartu} data-kartu="bendera">
          <div className="flab">PERLU DICEK</div>
          <div style={{ fontSize: 11.5 }}>Kurang tanpa HPP (lolos Rp 0): <b>{r.jumlah_hpp_kosong_kurang}</b> · lebih tanpa harga: <b>{r.jumlah_hpp_kosong_lebih}</b></div>
          <div style={{ fontSize: 11.5 }}>Hitungan perlu diulang: <b>{r.jumlah_perlu_ulang}</b> · di luar daftar: <b>{r.jumlah_di_luar_lingkup}</b> · barang tidak valid: <b>{r.jumlah_barang_tidak_valid}</b></div>
        </div>
      </div>

      <SelisihLangsungTabel orderId={orderId} baris={h.baris} stokNolTakTampil={r.jumlah_belum_dihitung_stok_nol} />
    </div>
  );
}
