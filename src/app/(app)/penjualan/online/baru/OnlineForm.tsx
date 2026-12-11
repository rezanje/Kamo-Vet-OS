"use client";

import { NumberInput } from "@/components/NumberInput";
import { BackLink } from "@/components/BackLink";
import { PelangganPicker } from "@/components/PelangganPicker";

// ponytail: baris item dinamis diserialisasi ke hidden JSON — pola sama dengan POForm.
import type { SaleReplacement } from "@/lib/sale-replacement";
import { useMemo, useState } from "react";
import { SearchableItemPicker } from "@/components/SearchableItemPicker";
import { SecHeader } from "@/components/SecHeader";
import { CHANNELS } from "@/lib/online";
import { buatPenjualanOnline } from "../actions";
import { type ItemUnit } from "@/lib/satuan";
import { usePreservedAction } from "@/components/LocalTransactionDraft";
import { PostingRequestIdentity } from "@/components/PostingRequestIdentity";
import { hariIniWIB } from "@/lib/tanggal";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { DEFINISI_KERANJANG, qtyTampil, ringkasKeranjang } from "@/lib/online-ringkasan";
import { KartuTotalJual } from "@/components/KartuTotalJual";
import { LampiranPicker } from "@/components/LampiranPicker";
import { kelompokPerCabang, labelTipeGudang, type GudangOnline } from "@/lib/online-gudang";

type Warehouse = GudangOnline;
type Item = { id: string; code: string; name: string; sell_price: number; units: ItemUnit[] };
type Customer = { id: string; name: string; phone: string | null };
// `nama` = nama bare yang diserialisasi ke server (kontrak actions.ts).
// `label` = nama yang tampil atau teks pencarian; draft lama boleh menyimpan label kode/nama.
type Row = { item_id: string; nama: string; label: string; satuan: string; qty: number; harga: number };

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const blank: Row = { item_id: "", nama: "", label: "", satuan: "", qty: 1, harga: 0 };
const itemLabel = (it: Item) => `${it.code} — ${it.name}`;

export function OnlineForm({
  warehouses, userId, confirmedScope, confirmedKey, replacement,
  items,
  initialCustomer = null,
}: {
  replacement?: SaleReplacement;
  confirmedScope?:string; confirmedKey?:string; userId?: string; warehouses: Warehouse[];
  items: Item[];
  /** Pelanggan order sumber (saat membuat pengganti). Pelanggan lain dicari di server. */
  initialCustomer?: Customer | null;
}) {
  const {save,failure} = usePreservedAction(buatPenjualanOnline);
  const [rows, setRows] = useState<Row[]>(replacement?.sale_items.map(row => ({ ...row, qty: Number(row.qty), harga: Number(row.harga), label: items.find(item => item.id === row.item_id) ? items.find(item => item.id === row.item_id)!.name : row.nama })) ?? [{ ...blank }]);
  const [channel, setChannel] = useState<string>(replacement?.channel ?? "Shopee");

  // Ribuan item tiap render kalau dibangun ulang tiap keystroke — cukup saat items berubah.
  const byLabel = useMemo(() => new Map(items.map((it) => [itemLabel(it), it])), [items]);

  const set = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  // Wajib pilih dari master SKU — stok & HPP FIFO butuh item_id (teks bebas ditolak server).
  // Pilihan eksplisit memakai ID; tempelan label datalist lama tetap dikenali.
  const selectItem = (i: number, id: string) => {
    const it = items.find(item => item.id === id);
    if (it) set(i, { nama: it.name, item_id: it.id, harga: Number(it.sell_price) || 0, label: it.name, satuan: it.units[0]?.unit ?? "" });
  };
  const displayName = (r: Row) => {
    const it = items.find(item => item.id === r.item_id);
    return it && r.label === itemLabel(it) ? it.name : r.label;
  };
  const setNama = (i: number, v: string) => {
    const it = byLabel.get(v);
    set(i, it
      ? { nama: it.name, item_id: it.id, harga: Number(it.sell_price) || 0, label: it.name, satuan: it.units[0]?.unit ?? "" }
      // Tak match SKU manapun — item_id kosong (baris ini akan di-drop saat submit), jadi harga
      // lama juga direset ke 0 supaya tak ada harga basi nempel di SKU yang sudah tak valid.
      : { nama: v, item_id: "", label: v, harga: 0, satuan: "" });
  };
  const add = () => setRows((rs) => [...rs, { ...blank }]);
  const del = (i: number) => setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs));

  // WIB (UTC+7), bukan UTC — samakan dengan todayJakarta() di actions.ts. Server Vercel
  // jalan di UTC; tanpa offset ini, order pagi WIB (00:00–07:00) prefill tanggal kemarin (I2).
  const today = hariIniWIB();
  // Baris tanpa item_id (kosong / teks bebas tak match SKU) di-drop sebelum kirim — server
  // menolak SELURUH submit kalau ada satu saja baris tanpa item_id (I3). Kalau hasilnya
  // nol baris, tetap kirim apa adanya (array kosong) supaya pesan server "Minimal 1 barang"
  // yang tampil, bukan submit senyap tanpa umpan balik.
  const itemsToSubmit = rows
    .filter((r) => r.item_id)
    .map(({ item_id, nama, qty, harga, satuan }) => ({ item_id, nama, qty, harga, satuan }));
  // Total dihitung dari itemsToSubmit (bukan seluruh rows) supaya preview selalu sama dengan
  // yang benar-benar tersimpan — baris tanpa item_id valid ikut di-drop dari total juga (I3).
  const total = itemsToSubmit.reduce((a, r) => a + (Number(r.qty) || 0) * (Number(r.harga) || 0), 0);
  // Total berjalan di bawah keranjang: dari baris yang sama dengan yang dikirim (baris tanpa SKU master tidak dihitung).
  const ringkas = ringkasKeranjang(rows.filter((r) => r.item_id || r.label.trim()));

  return (
    // Enter di isian mana pun TIDAK pernah menyimpan order (stok & jurnal ikut berubah); hanya klik "Simpan order".
    <form action={save} onKeyDownCapture={jagaEnterForm}>
      {replacement && <div className="p2ban">Pengganti {replacement.no_struk}. Pilih gudang cabang sumber, lalu periksa barang, harga, dan pembayaran sebelum menyimpan.</div>}
      {failure && <div role="alert" className="p2ban">{failure}</div>}
      <PostingRequestIdentity scope={replacement ? `online-replacement:${replacement.id}` : "online"} userId={userId} confirmedScope={confirmedScope} confirmedKey={confirmedKey} state={{snapshot:{rows,channel},reset:()=>{setRows([{...blank}]);setChannel("Shopee");},restore:value=>{
        if(!Array.isArray(value.rows)||value.rows.length>100||!value.rows.every(r=>r&&typeof r==="object"&&typeof r.item_id==="string"&&typeof r.nama==="string"&&typeof r.label==="string"&&typeof r.satuan==="string"&&Number.isFinite(r.qty)&&Number.isFinite(r.harga))||typeof value.channel!=="string")return false;
        // Pelanggan terpilih dipulihkan lewat field customer_id (PelangganPicker).
        setRows(value.rows as Row[]);setChannel(value.channel);return true;
      }}} />
      <input type="hidden" name="items" value={JSON.stringify(itemsToSubmit)} />
      {/* Channel selain WA tidak boleh link pelanggan (invarian marketplace): customer_id selalu kosong. */}
      {channel !== "WA" && <input type="hidden" name="customer_id" value="" />}

      <div className="grid2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 360px), 1fr))" }}>
        <div className="crm-sec" style={{ marginBottom: 0, minWidth: 0 }}>
          <SecHeader num="01" title="DETAIL ORDER" desc="Channel, gudang & data pembeli." />

          <div className="fg" style={{ marginBottom: 10 }}>
            <label className="flab">Channel *</label>
            <select
              className="fi"
              name="channel"
              required
              value={channel}
              onChange={(e) => {
                const v = e.target.value;
                setChannel(v);
                // Channel selain WA tidak boleh link pelanggan (invarian marketplace): pemilih
                // pelanggan ikut hilang sehingga customer_id terkirim kosong (M5).
              }}
            >
              {CHANNELS.map((c) => (
                <option key={c} value={c}>{c === "WA" ? "WA / Transfer Manual" : c}</option>
              ))}
            </select>
          </div>

          <div className="fg" style={{ marginBottom: 10 }}>
            <label className="flab">Cabang &amp; gudang *</label>
            <select className="fi" name="warehouse_id" required>
              <option value="">Pilih gudang</option>
              {kelompokPerCabang(warehouses).map((k) => (
                <optgroup key={k.cabang} label={k.cabang}>
                  {k.gudang.map((w) => (
                    <option key={w.id} value={w.id}>{w.name} · {labelTipeGudang(w.type)} · {w.branch_name}</option>
                  ))}
                </optgroup>
              ))}
            </select>
            <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 3 }}>
              Stok dipotong dari gudang ini, dan penjualan tercatat di cabangnya.
            </div>
          </div>

          <div className="fg" style={{ marginBottom: 10 }}>
            <label className="flab">Nama pembeli</label>
            <input className="fi" name="buyer_name" defaultValue={replacement?.buyer_name ?? ""} placeholder="Nama pembeli di marketplace" />
          </div>

          <div className="fg" style={{ marginBottom: 10 }}>
            <label className="flab">No. order / referensi</label>
            <input className="fi" name="external_ref" defaultValue={replacement?.external_ref ?? ""} placeholder="Contoh: 250726ABCDEFG" />
          </div>

          {channel === "WA" && (
            <div className="fg" style={{ marginBottom: 10 }}>
              <label className="flab">Link pelanggan (opsional)</label>
              <PelangganPicker initial={initialCustomer ? { ...initialCustomer, phone: initialCustomer.phone ?? "" } : null}
                placeholder="Cari nama / no HP pelanggan" />
              <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 3 }}>
                Kalau dilink, order ini menambah poin &amp; tier pelanggan. Order marketplace tidak masuk CRM.
              </div>
            </div>
          )}

          <div className="fg" style={{ marginBottom: 10 }}>
            <label className="flab">Tanggal order</label>
            <input className="fi" type="date" name="tanggal" defaultValue={today} />
          </div>

          <div className="fg" style={{ marginBottom: 10 }}>
            <label className="flab">Bukti order (opsional)</label>
            <LampiranPicker folder="penjualan-online" />
            <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 3 }}>
              Screenshot pesanan Shopee/Tokopedia atau bukti transfer. Bisa ditambah lagi nanti dari detail order.
            </div>
          </div>

          {total > 0 && (
            <div style={{
              marginTop: 14, padding: "10px 14px", background: "var(--bg2, #f9fafb)",
              borderRadius: 6, border: ".5px solid var(--bd)", fontSize: 13, fontWeight: 700,
              display: "flex", justifyContent: "space-between",
            }}>
              <span style={{ color: "var(--tm)", fontWeight: 500 }}>Total Order</span>
              <span>{rp(total)}</span>
            </div>
          )}
        </div>

        <div className="crm-sec" style={{ marginBottom: 0, minWidth: 0 }}>
          <SecHeader
            num="02"
            title="DAFTAR BARANG"
            desc="Pilih dari master SKU — stok gudang terpilih otomatis berkurang."
            action={
              <button type="button" onClick={add} className="btn-def" style={{ padding: "4px 10px", fontSize: 10.5 }}>
                + Tambah baris
              </button>
            }
          />

          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {rows.map((r, i) => {
              // Teks diisi tapi belum match SKU manapun — baris ini akan di-drop saat submit (I3),
              // beri tanda visual supaya operator sadar sebelum klik Simpan.
              const belumValid = !r.item_id && r.label.trim().length > 0;
              return (
              <div key={i} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                  <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                    <SearchableItemPicker items={items} value={r.item_id} ariaLabel={`Barang online ${i + 1}`}
                      textValue={displayName(r)} onTextChange={text => setNama(i, text)} onChange={id => selectItem(i, id)} />
                  </div>
                  <NumberInput
                    className="fi" type="number" min={0.000001} step="any" value={r.qty}
                    onChange={(e) => set(i, { qty: Number(e.target.value) })}
                    style={{ width: 70 }} title="Qty" placeholder="Qty"
                  />
                  <select className="fi" title="Satuan" value={r.satuan} onChange={(e) => {
                    const unit = items.find(it => it.id === r.item_id)?.units.find(u => u.unit === e.target.value);
                    if (unit) set(i, { satuan: unit.unit, harga: unit.sell_price });
                  }} style={{ width: 90 }}>
                    {(items.find(it => it.id === r.item_id)?.units ?? []).map(u => <option key={u.unit} value={u.unit}>{u.unit}</option>)}
                  </select>
                  <NumberInput
                    className="fi" type="number" min={0} step="any" value={r.harga}
                    onChange={(e) => set(i, { harga: Number(e.target.value) })}
                    style={{ width: 110 }} title="Harga jual" placeholder="Harga"
                  />
                  <button
                    type="button" onClick={() => del(i)} className="btn-def"
                    style={{ padding: "0 9px", color: "#b91c1c", flexShrink: 0 }} title="Hapus baris"
                  >
                    <i className="ti ti-trash" />
                  </button>
                </div>
                {belumValid && (
                  <div style={{ fontSize: 9.5, color: "#f59e0b" }}>
                    Belum cocok dengan SKU manapun — baris ini tidak akan ikut tersimpan.
                  </div>
                )}
              </div>
              );
            })}
          </div>

          <div data-keranjang style={{ marginTop: 10 }}>
            <KartuTotalJual label="Total keranjang order" kartu={[
              { label: "Produk", nilai: ringkas.produk, catatan: "barang master berbeda" },
              { label: "Total qty", nilai: qtyTampil(ringkas.qty), catatan: "satuan per baris" },
              { label: "Total harga", nilai: rp(ringkas.total), catatan: "qty × harga diisi" },
            ]} />
            {ringkas.barisDiabaikan > 0 && (
              <div data-baris-diabaikan style={{ fontSize: 9.5, color: "#b45309", marginTop: 3 }}>
                {ringkas.barisDiabaikan} baris belum dipilih dari master SKU — tidak dihitung dan tidak disimpan.
              </div>
            )}
            <details style={{ marginTop: 3 }}>
              <summary style={{ cursor: "pointer", fontSize: 9.5, color: "var(--tm)" }}>Arti angka</summary>
              <ul style={{ fontSize: 9.5, color: "var(--tm)", margin: "3px 0 0 14px", padding: 0 }}>
                {DEFINISI_KERANJANG.map((d) => <li key={d}>{d}</li>)}
              </ul>
            </details>
          </div>

          <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 7 }}>
            Baris tanpa barang dari master SKU otomatis dihapus saat disimpan (stok &amp; HPP butuh
            SKU terdaftar) — tidak perlu dihapus manual sebelum submit.
          </div>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 12 }}>
        <BackLink href="/penjualan/online" className="btn-def" style={{ textDecoration: "none" }}>Batal</BackLink>
        <button type="submit" className="btn-acc">
          <i className="ti ti-device-floppy" /> Simpan order
        </button>
      </div>
    </form>
  );
}
