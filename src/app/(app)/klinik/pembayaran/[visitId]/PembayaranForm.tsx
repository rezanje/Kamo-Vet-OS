"use client";

import { NumberInput } from "@/components/NumberInput";
import { QtyInput } from "@/components/QtyInput";
import { aggregateServiceLines } from "@/lib/service-line-promos";

import { ServicePerformersField } from "@/components/ServicePerformersField";
import { bulkFillServicePerformers, emptyServicePerformers, servicePerformerNames, visitDefaultPerformers, type ServicePerformersSnapshot, type ServiceStaff } from "@/lib/service-performers";
import { PaymentPatientHeader, PaymentCashierHeader, PaymentLayout, PaymentSummary, PaymentMethodControls, PaymentChargeTotal, PaymentActions, PaymentPrintUnavailable, SumRow, type PaymentPatient } from "./PaymentPresentation";

import { kurangUangMuka, pesanDpMinimal } from "@/lib/dp-minimal";
import { validateSplitPaymentTotal, type SplitPaymentDraft } from "@/lib/clinic-split-payment";

import { quoteDemoPayments, type DemoFinancialPolicy } from "@/lib/clinic-demo-policy";
import type { PilihanPenjual } from "@/lib/penjual";
import type { ItemUnit } from "@/lib/satuan";
import { useClinicDraft } from "@/components/useClinicDraft";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SearchableItemPicker } from "@/components/SearchableItemPicker";
import { SubmitButton } from "@/components/SubmitButton";
import { Popup } from "@/components/Popup";
import { StokKurangDariPesan } from "@/components/StokKurangPopup";
import { StokBarisTagihan } from "@/components/StokKlinik";
import { bayarVisit } from "./actions";
import { DpAdmissionFields } from "./DpAdmissionFields";
import type { Kandang } from "@/lib/kandang";
import { hariIniWIB } from "@/lib/tanggal";
import { hitungPromoKeranjang } from "@/lib/promo-hitung";
import { rincianPromoLayar } from "@/lib/rincian-promo-layar";
import { labelPromo } from "@/lib/label-potongan";
import { diskonGolonganKeranjang } from "@/lib/harga-golongan";
import { pesanVoucherDitolak, potonganVoucher } from "@/lib/voucher";
import { bacaKode, pesanKampanyeDitolak, pesanVoucherLewatKampanye, promoDenganKode } from "@/lib/kode-kampanye";
import { hargaNetto, nilaiBaris, type BekalPotongan } from "@/lib/tagihan-klinik";
import { potonganKodeLoyaltiCabang } from "@/app/kasir/loyalti-actions";
import { usePraLoyalti } from "@/lib/use-loyalti-layar";
import { sisaBarisLoyalti } from "@/lib/grooming-loyalti";
import { InfoVoucherLoyalti } from "@/components/InfoVoucherLoyalti";
import { pecahPaket, type ResepPaket } from "@/lib/paket-klinik";
import { pulihkanMetodeDraf } from "@/lib/metode-bayar";
import { hargaMinimumUntuk, paketDiBawahHpp, parsePriceFloorRows, type PriceFloorRow } from "@/lib/price-floor-message";

type Line = {
  key?: string;
  /** Ephemeral view identity; never enters state, drafts or submission. */
  __viewKey?: string;
  salesperson_id?: string | null;
  salesperson_name?: string | null;
  source_invoice_item_id?: string | null;
  service_performers?: ServicePerformersSnapshot | null;
  /** Rawat inap: baris pending yang masih menunjuk invoice dibatalkan — pelaksana tersegel, pemilih tidak dibuka. */
  performers_sealed?: boolean;
  kategori?: string | null;
  deskripsi: string; qty: number; harga: number; item_id?: string | null; satuan?: string | null;
  prescription_item_id?: string | null; recipe_id?: string | null;
  /** Diskon baris dalam persen — permintaan Pak Aldi, meeting 14 Agustus. */
  diskon_persen?: number;
  /**
   * Baris yang jumlahnya dihitung sistem dan tidak boleh diketik ulang — sejauh
   * ini cuma lama rawat inap (keputusan Aldi, 19 Agustus: "ini minta dikunci").
   * Koreksi harganya lewat kolom diskon, yang tetap terbuka.
   */
  terkunci?: boolean;
  /** H05: package (Grup) this component line was sold in, and how many packages. */
  package_item_id?: string | null;
  package_qty?: number | null;
  /** Jenis baris. Isi paket berjenis jasa ikut tabel Obat supaya paket tampil satu baris. */
  jenis?: string | null;
  /** Rawat inap, racikan tersimpan: harga saat keranjang dibuka (Owner boleh mengubah; alasan wajib bila berubah). */
  harga_awal?: number;
  harga_reason?: string;
};
export type PackageOption = { id: string; name: string; componentIds: string[]; perPaket?: Record<string, number>;
  /** Resep lengkap: paket bisa dipilih utuh dari daftar Obat lalu dipecah jadi isinya. */
  resep?: ResepPaket };
const NO_PACKAGES: PackageOption[] = [];
export type MasterItem = { id: string; code: string; name: string; unit: string; harga: number; units?: ItemUnit[]; tindakan_kategori?: string | null;
  /** Barang: stok satuan dasar gudang klinik cabang; null = belum terbaca. Jasa: tidak ada. */
  stokGudang?: number | null;
  /** Barang bertipe Grup (paket): dipilih utuh, lalu dipecah jadi isinya. */
  paket?: boolean };
type Patient = PaymentPatient;

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
export function pesanKurangBayar(bayar: number, sisa: number): string | null {
  if (bayar >= sisa) return null;
  return `Uang diterima ${rp(bayar)}, sisa tagihan ${rp(sisa)}. Kurang ${rp(sisa - bayar)}. Lengkapi jumlah bayar, atau pilih Simpan untuk mencatat sebagai DP.`;
}

const labelMaster = (it: MasterItem) => `${it.code} — ${it.name}`;
const NO_OPEN_SOURCES: ReadonlySet<string> = new Set();
const NO_FLOOR: PriceFloorRow[] = [];
/** A recorded source with an explicit empty snapshot (no doctor/staff) was left for the cashier.
 * Recorded performers and pre-feature NULL snapshots stay sealed exactly as before. */
export function openServiceSourceIds(rows: Line[]): Set<string> {
  return new Set(rows.filter(row => row.prescription_item_id && !row.terkunci && row.service_performers != null
    && !row.service_performers.doctor_id && !row.service_performers.staff_id).map(row => row.prescription_item_id!));
}

export function ItemTable({ title, icon, color, rows, setRows, master, listId, allowUnits = false, serviceStaff = [], serviceRows = false, sealedPerformers = false, packageQuantityLocked = sealedPerformers, defaultDoctorId = null, groomingDoctorRequired = false, groomingApplies = true, openSourceIds = NO_OPEN_SOURCES, packages = NO_PACKAGES, discountsDisabled = false, performersForNewRows = false, performersForPendingRows = false, performersInCorrection = false, onPickPackage, onPackageQty, onRemovePackage, lantaiHarga = NO_FLOOR, racikanHargaOwner = false, discountTitle }: {
  title: string; icon: string; color: string; rows: Line[]; setRows: (r: Line[]) => void;
  master: MasterItem[]; listId: string; allowUnits?: boolean;
  serviceStaff?: ServiceStaff[]; serviceRows?: boolean; sealedPerformers?: boolean; packageQuantityLocked?: boolean; groomingDoctorRequired?: boolean;
  /** Dokter PJ kunjungan — isian awal kolom Dokter pada baris baru. */
  defaultDoctorId?: string | null;
  groomingApplies?: boolean;
  /** S01: source rows saved with an explicit empty performer snapshot stay assignable by the cashier. */
  openSourceIds?: ReadonlySet<string>;
  /** H05: packages offered for tagging a component line (new invoices only). */
  packages?: PackageOption[];
  discountsDisabled?: boolean;
  /** Rawat inap: baris sumber/pending tetap tersegel (database tidak mengubah pelaksananya), tetapi baris BARU
   * yang ditambah kasir (manual atau isi paket) boleh diberi Dokter / Non-dokter seperti pembayaran rawat jalan. */
  performersForNewRows?: boolean;
  /** Rawat inap (Andri 4 Nov 2026: kasir boleh mengganti dokter): baris pending yang SUDAH masuk keranjang
   * juga boleh diganti Dokter / Non-dokter. Racikan (terkunci) dan baris tertagih tetap tersegel; database
   * menegakkan peran, karyawan aktif, cabang, dan hanya untuk keranjang pending kunjungan itu. */
  performersForPendingRows?: boolean;
  /** Koreksi tagihan (sesudah void & terbit ulang) oleh Owner/Admin/Finance: Dokter / Non-dokter tiap baris boleh
   * diganti (Reza, 11 Nov 2026). Racikan tetap tersegel. Database tetap memvalidasi karyawan aktif, cabang, jabatan,
   * dan perubahannya tercatat bersama alasan koreksi. */
  performersInCorrection?: boolean;
  /** Paket dipilih dari daftar: baris ini diganti isi paketnya (obat di sini, jasa di tabel Jasa). */
  onPickPackage?: (rowIndex: number, packageId: string) => void;
  /** Jumlah paket diubah: semua baris isi paket yang sama (obat & jasa) ikut menyesuaikan. */
  onPackageQty?: (packageId: string, jumlah: number) => void;
  /** Paket dihapus: semua isinya (obat & jasa) ikut terhapus. */
  onRemovePackage?: (packageId: string) => void;
  /** Baris yang ditolak aturan "jual di bawah HPP" (dibaca dari pesan galat database): diberi garis merah + harga minimum. */
  lantaiHarga?: PriceFloorRow[];
  /** Rawat inap, Owner saja: harga racikan tersimpan boleh diubah (alasan wajib); database yang menegakkan peran dan lantai HPP. */
  racikanHargaOwner?: boolean;
  /** Keterangan saat kolom diskon dikunci (bawaan: tahap rawat inap). */
  discountTitle?: string;
}) {
  const minimumUntuk = (row: Line) => hargaMinimumUntuk(lantaiHarga, row);
  const pendingEditable = (r: Line) => performersForPendingRows && !!r.prescription_item_id && !r.terkunci && !r.source_invoice_item_id && !r.performers_sealed;
  const performerLocked = (r: Line) => !!r.terkunci || (!performersInCorrection && !!r.prescription_item_id && !openSourceIds.has(r.prescription_item_id) && !pendingEditable(r));
  const rowSealed = (r: Line) => sealedPerformers && !performersInCorrection && !(performersForNewRows && !r.prescription_item_id && !r.terkunci && !r.source_invoice_item_id) && !pendingEditable(r);
  const set = (i: number, patch: Partial<Line>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => setRows([...rows, { key: crypto.randomUUID(), deskripsi: "", qty: 1, harga: 0, item_id: null, diskon_persen: 0, service_performers: visitDefaultPerformers(defaultDoctorId) }]);
  const del = (i: number) => setRows(rows.filter((_, j) => j !== i));
  // Andri 29 Okt: baris resep/racikan yang dihapus tidak pernah tertagih lagi (1 kunjungan
  // = 1 tagihan). Minta konfirmasi dulu; baris yang ditambah kasir sendiri langsung hapus.
  const subtotal = rows.reduce((a, r) => a + nilaiBaris(r), 0);

  // Cocokkan ketikan ke master SKU. Kalau kena, item_id + harga jual ikut terisi
  // supaya baris ini memotong stok saat disimpan; kalau tidak kena, item_id
  // dikosongkan lagi — baris lama yang namanya diedit tidak boleh menyeret
  // item_id barang yang berbeda.
  const byLabel = new Map(master.map((it) => [labelMaster(it), it]));
  // Paket ditandai di daftar pilihan supaya kasir tahu isinya akan dipecah otomatis.
  const pickerItems = master.some(it => it.paket) ? master.map(it => it.paket ? { ...it, name: `Paket · ${it.name}` } : it) : master;
  const byName = new Map<string,MasterItem|null>();
  for(const item of master){const key=item.name.trim().toLowerCase();byName.set(key,byName.has(key)?null:item);}
  const chooseMaster = (i:number,id:string) => {
    const item=master.find(row=>row.id===id);
    if(item?.paket && onPickPackage){ onPickPackage(i,item.id); return; }
    if(item){
      const changed=rows[i]?.item_id!==item.id || !!rows[i]?.recipe_id;
      set(i,{deskripsi:item.name,item_id:item.id,harga:item.harga,satuan:item.unit,kategori:item.tindakan_kategori,
        ...(changed ? {prescription_item_id:null,recipe_id:null,source_invoice_item_id:null,salesperson_id:null,salesperson_name:null,package_item_id:null,package_qty:null,...(discountsDisabled?{diskon_persen:0}:{})} : {})});
    }
  };
  const setNama = (i: number, v: string) => {
    const it = byLabel.get(v) ?? byName.get(v.trim().toLowerCase());
    if (it?.paket && onPickPackage) { onPickPackage(i, it.id); return; }
    const changed=it ? rows[i]?.item_id!==it.id || !!rows[i]?.recipe_id : v!==rows[i]?.deskripsi;
    // Baris yang diganti isinya jadi baris baru: tanpa izin diskon, diskon lama baris itu tidak ikut terbawa.
    const clearSource=changed ? {prescription_item_id:null,recipe_id:null,source_invoice_item_id:null,salesperson_id:null,salesperson_name:null,package_item_id:null,package_qty:null,...(discountsDisabled?{diskon_persen:0}:{})} : {};
    set(i, it
      ? { deskripsi: it.name, item_id: it.id, harga: it.harga, satuan: it.unit, kategori:it.tindakan_kategori, ...clearSource }
      : {
          deskripsi: v, item_id: null, kategori:null, ...clearSource,
          satuan: rows[i]?.satuan === "racikan" || rows[i]?.recipe_id ? "racikan" : null,
        });
  };

  return (
    <div style={{ border: ".5px solid var(--bd)", borderRadius: 10, padding: 12, marginBottom: 12 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, color }}>
          <i className={`ti ${icon}`} /> {title}
        </div>
        <button type="button" onClick={add} className="btn-def" style={{ padding: "3px 9px", fontSize: 10.5 }}><i className="ti ti-plus" /> Tambah</button>
      </div>
      {/* Tabel ikut menyempit di layar kecil sampai kolom Nama tidak terbaca —
          diberi lebar minimum lalu digeser mendatar, sama seperti tabel lain. */}
      <div style={{ overflowX: "auto" }}>
      <table className="tbl" style={{ minWidth: 520 }}>
        <thead><tr><th style={{ width: 26 }}>No.</th><th style={{ minWidth: 180 }}>Nama</th><th style={{ width: 54, textAlign: "center" }}>Qty</th>{allowUnits && <th style={{ width: 100 }}>Satuan</th>}<th style={{ width: 110, textAlign: "right" }}>Harga Satuan</th><th style={{ width: 66, textAlign: "center" }}>Disk %</th><th style={{ width: 100, textAlign: "right" }}>Subtotal</th><th style={{ width: 24 }} /></tr></thead>
        <tbody>
          {rows.map((r, i) => r.package_item_id && packages.some(option => option.id === r.package_item_id) ? (
            // Anisa 2 Nov: paket tampil satu baris — harga & jumlah paket; isinya kecil tanpa harga.
            rows.findIndex(row => row.package_item_id === r.package_item_id) === i
              ? <PaketTagihan key={`paket-${r.package_item_id}`} nomor={i + 1} nama={packages.find(option => option.id === r.package_item_id)!.name}
                  isi={rows.filter(row => row.package_item_id === r.package_item_id)} allowUnits={allowUnits} discountsDisabled={discountsDisabled}
                  staff={serviceStaff} performerLocked={rows.filter(row => row.package_item_id === r.package_item_id).some(row => rowSealed(row) || performerLocked(row))} quantityLocked={packageQuantityLocked} allowDetach={!sealedPerformers}
                  hargaMinimumPaket={paketDiBawahHpp(lantaiHarga, packages.find(option => option.id === r.package_item_id)!.name)} onJumlah={jumlah => onPackageQty ? onPackageQty(r.package_item_id!, jumlah) : undefined}
                  onDiskon={diskon => setRows(rows.map(row => row.package_item_id === r.package_item_id ? { ...row, diskon_persen: diskon } : row))}
                  onPelaksana={value => setRows(rows.map(row => row.package_item_id === r.package_item_id ? { ...row, service_performers: value } : row))}
                  onHapus={() => onRemovePackage ? onRemovePackage(r.package_item_id!) : setRows(rows.filter(row => row.package_item_id !== r.package_item_id))}
                  onLepas={() => setRows(rows.map(row => row.package_item_id === r.package_item_id ? { ...row, package_item_id: null, package_qty: null } : row))} />
              : null
          ) : (
            <tr key={r.key ?? r.source_invoice_item_id ?? r.prescription_item_id ?? i} data-harga-di-bawah-hpp={minimumUntuk(r) !== null || undefined}
              style={minimumUntuk(r) !== null ? { boxShadow: "inset 0 0 0 1.5px #dc2626", background: "#fef2f2" } : undefined}>
              <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{i + 1}</td>
              <td>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <div style={{flex:1,minWidth:0}}><SearchableItemPicker items={pickerItems} value={r.item_id??""} textValue={r.deskripsi} onTextChange={text=>setNama(i,text)} onChange={id=>chooseMaster(i,id)} readOnly={!!r.recipe_id} inputId={`${listId}-${i}-name`} ariaLabel={`Nama ${title.toLowerCase()} baris ${i+1}`} placeholder="Ketik / pilih dari master"/></div>
                  {r.deskripsi.trim() && !r.item_id && !r.recipe_id && (
                    <i className="ti ti-alert-triangle" title="Bukan dari master — stok tidak akan berkurang" style={{ color: "#d97706", fontSize: 13, flexShrink: 0 }} />
                  )}
                </div>
                <StokBarisTagihan baris={r} item={master.find(it => it.id === r.item_id)} />
                {rowSealed(r) || performerLocked(r)
                  ? <div style={{fontSize:10,color:"var(--tm)"}}>{servicePerformerNames(r.service_performers).join(" · ")}</div>
                  : <ServicePerformersField label={`Pelaksana ${r.deskripsi || `baris ${i+1}`}`} value={r.service_performers} staff={serviceStaff}
                    grooming={groomingApplies && serviceRows && (r.kategori === "Grooming" || master.some(item => item.id === r.item_id && item.tindakan_kategori === "Grooming"))}
                    doctorRequired={groomingDoctorRequired} onChange={value => set(i,{service_performers:value})} />}
                {/* Penjual SKU lama hanya ditampilkan untuk dokumen sebelum atribusi per baris; tidak ada lagi isiannya. */}
                {!!r.salesperson_name && <div style={{fontSize:10,color:'var(--tm)'}}>Penjual (data lama): {r.salesperson_name}</div>}
                {(() => {
                  const choices = !sealedPerformers && r.item_id && !r.recipe_id && !r.terkunci ? packages.filter(option => option.componentIds.includes(r.item_id!)) : [];
                  if (choices.length === 0) return null;
                  // Line qty follows the recipe: packages x component qty per package (in the line's unit).
                  const qtyUntuk = (packageId: string, jumlah: number) => {
                    const base = choices.find(option => option.id === packageId)?.perPaket?.[r.item_id!];
                    if (!base) return {};
                    const units = master.find(it => it.id === r.item_id)?.units ?? [];
                    const factor = units.find(unit => unit.unit === r.satuan)?.factor ?? 1;
                    const needed = jumlah * base; // base units, exactly as the database checks
                    const inUnit = needed / factor;
                    // Invoice lines hold whole quantities: when the chosen unit cannot express the
                    // recipe exactly, bill the component in its base unit instead of rounding.
                    if (Math.abs(inUnit - Math.round(inUnit)) < 1e-9 || factor === 1) return { qty: inUnit };
                    const baseUnit = units.find(unit => unit.factor === 1);
                    return baseUnit ? { qty: needed, satuan: baseUnit.unit, harga: baseUnit.sell_price } : { qty: inUnit };
                  };
                  return <div style={{display:'flex',gap:4,alignItems:'flex-end',marginTop:4}}>
                    <label style={{display:'block',fontSize:10,flex:1}}>Asal paket
                      <select className="fi" aria-label={`Asal paket ${r.deskripsi}`} value={r.package_item_id ?? ''}
                        onChange={event => set(i,{package_item_id:event.target.value || null,package_qty:event.target.value ? (r.package_qty ?? 1) : null,
                          ...(event.target.value ? qtyUntuk(event.target.value, r.package_qty ?? 1) : {})})} style={{height:25,fontSize:10}}>
                        <option value="">Bukan paket (penjualan biasa)</option>
                        {choices.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
                      </select></label>
                    {r.package_item_id && <label style={{display:'block',fontSize:10,width:70}}>Jml paket
                      <QtyInput className="fi" min={1} step="1" aria-label={`Jumlah paket ${r.deskripsi}`} value={r.package_qty ?? 1}
                        onValue={jumlah => { if (onPackageQty) onPackageQty(r.package_item_id!, jumlah); else set(i,{package_qty:jumlah,...qtyUntuk(r.package_item_id!, jumlah)}); }} style={{height:25,fontSize:10}} /></label>}
                  </div>;
                })()}
              </td>
              <td>
                <QtyInput className="fi" min={1} aria-label={`Jumlah ${r.deskripsi}`} value={r.qty}
                  onValue={(qty) => set(i, { qty })}
                  readOnly={r.terkunci || !!r.recipe_id} disabled={r.terkunci}
                  title={r.terkunci ? "Dihitung otomatis dari lama rawat inap" : r.recipe_id ? "Satu hasil racikan tersimpan" : undefined}
                  style={{ textAlign: "center", ...(r.terkunci ? { background: "#f3f4f6", cursor: "not-allowed" } : {}) }} />
              </td>
              {allowUnits && <td>
                {r.prescription_item_id || r.recipe_id || r.satuan === "racikan" || r.terkunci ? (
                  <span title="Satuan resep dan baris otomatis mengikuti catatan klinik">{r.satuan ?? "—"}</span>
                ) : (
                  <select className="fi" aria-label={`Satuan ${r.deskripsi || `baris ${i + 1}`}`}
                    disabled={!r.item_id} value={r.satuan ?? master.find(it => it.id === r.item_id)?.unit ?? ""}
                    onChange={e => {
                      const chosen = master.find(it => it.id === r.item_id)?.units?.find(unit => unit.unit === e.target.value);
                      if (chosen) set(i, { satuan: chosen.unit, harga: chosen.sell_price });
                    }}>
                    {!r.item_id && <option value="">Pilih barang dulu</option>}
                    {r.satuan && !master.find(it => it.id === r.item_id)?.units?.some(unit => unit.unit === r.satuan)
                      && <option value={r.satuan}>{r.satuan}</option>}
                    {(master.find(it => it.id === r.item_id)?.units ?? []).map(unit => (
                      <option key={unit.unit} value={unit.unit}>{unit.unit}{unit.factor > 1 ? ` (isi ${unit.factor})` : ""}</option>
                    ))}
                  </select>
                )}
              </td>}
              <td>
                {(() => {
                  const minimum = minimumUntuk(r);
                  const ownerRacikan = !!r.recipe_id && racikanHargaOwner;
                  const berubah = ownerRacikan && r.harga_awal !== undefined && Number(r.harga) !== Number(r.harga_awal);
                  const judul = ownerRacikan ? "Harga racikan (Owner): perubahan wajib diberi alasan dan tetap tidak boleh di bawah HPP"
                    : r.recipe_id ? `Harga racikan tersimpan dikunci. Untuk koreksi bahan buka /klinik/racik/${r.recipe_id} (Aksi koreksi racikan).` : undefined;
                  return <>
                    <NumberInput className="fi" type="number" min={0} step="any" value={r.harga} readOnly={!!r.recipe_id && !ownerRacikan} title={judul}
                      aria-label={ownerRacikan ? `Harga racikan (Owner) ${r.deskripsi}` : undefined} aria-invalid={minimum !== null || undefined}
                      onChange={(e) => set(i, { harga: Number(e.target.value) })}
                      style={{ textAlign: "right", ...(minimum !== null ? { borderColor: "#dc2626", boxShadow: "0 0 0 1px #dc2626" } : {}) }} />
                    {ownerRacikan && <div style={{ fontSize: 9.5, color: "var(--tm)", textAlign: "right" }}>Harga racikan (Owner)</div>}
                    {berubah && <input className="fi" aria-label={`Alasan ubah harga ${r.deskripsi}`} placeholder="Alasan ubah harga (min. 5 huruf)" maxLength={500}
                      value={r.harga_reason ?? ""} onChange={(e) => set(i, { harga_reason: e.target.value })} style={{ marginTop: 3, fontSize: 10 }} />}
                    {minimum !== null && <div role="note" data-harga-minimum style={{ fontSize: 10, color: "#b91c1c", textAlign: "right", marginTop: 2 }}>
                      {minimum > 0 ? `Harga minimum ${rp(minimum)}` : "Harga di bawah HPP"}</div>}
                    {r.recipe_id && <div style={{ textAlign: "right", fontSize: 10, marginTop: 2 }}>
                      <Link href={`/klinik/racik/${r.recipe_id}`}>Koreksi racikan</Link></div>}
                  </>;
                })()}
              </td>
              <td>
                <NumberInput className="fi" type="number" min={0} max={100} step="any"
                  aria-label={`Diskon ${r.deskripsi}`} readOnly={discountsDisabled} title={discountsDisabled ? discountTitle ?? "Diskon tidak berlaku pada invoice tahap rawat inap" : undefined}
                  value={r.diskon_persen ?? 0}
                  onChange={(e) => set(i, { diskon_persen: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })}
                  style={{ textAlign: "center" }} />
              </td>
              <td style={{ textAlign: "right", fontSize: 11, fontWeight: 500 }}>
                {rp(nilaiBaris(r))}
                {(r.diskon_persen ?? 0) > 0 && (
                  <div style={{ fontSize: 9, color: "var(--td)", textDecoration: "line-through" }}>{rp(r.qty * r.harga)}</div>
                )}
              </td>
              <td style={{ textAlign: "center" }}>
                {r.terkunci
                  ? <i className="ti ti-lock" title="Baris otomatis dari rawat inap" style={{ color: "var(--td)" }} />
                  : <HapusBaris row={r} label={`Hapus baris ${r.deskripsi || i + 1}`} onHapus={() => del(i)} />}
              </td>
            </tr>
          ))}
          {rows.length === 0 && <tr><td colSpan={allowUnits ? 8 : 7} style={{ textAlign: "center", color: "var(--td)", fontSize: 10.5, padding: "10px 0" }}>Belum ada item.</td></tr>}
        </tbody>
      </table>
      </div>
      {rows.some(row=>!rowSealed(row) && !performerLocked(row)) && <ServicePerformersBulk rows={rows} setRows={setRows} staff={serviceStaff} locked={row=>rowSealed(row) || performerLocked(row)} />}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 12, marginTop: 6, fontSize: 11.5 }}>
        <span style={{ fontWeight: 600, color: "var(--tm)" }}>Subtotal {title.split(" ")[0]}</span>
        <span style={{ fontWeight: 700 }}>{rp(subtotal)}</span>
      </div>
    </div>
  );
}

/** Satu paket di tagihan: nama & harga paket, jumlah paket, diskon untuk seluruh isi, isi tanpa harga. */
function PaketTagihan({ nomor, nama, isi, allowUnits, discountsDisabled, staff, performerLocked, quantityLocked = false, allowDetach = true, hargaMinimumPaket = null, onJumlah, onDiskon, onPelaksana, onHapus, onLepas }: {
  nomor: number; nama: string; isi: Line[]; allowUnits: boolean; discountsDisabled: boolean; staff: ServiceStaff[]; performerLocked: boolean; quantityLocked?: boolean; allowDetach?: boolean;
  /** Paket yang ditolak aturan di bawah HPP: total harga minimum paket (0 = tidak terhitung). */
  hargaMinimumPaket?: number | null;
  onJumlah: (jumlah: number) => void; onDiskon: (diskon: number) => void; onPelaksana: (value: ServicePerformersSnapshot) => void; onHapus: () => void;
  /** Kenali-ulang yang keliru: isi dikembalikan jadi baris penjualan biasa. */
  onLepas: () => void;
}) {
  const utama = isi[0];
  const jumlah = Math.max(1, Number(utama.package_qty) || 1);
  const kotor = isi.reduce((sum, row) => sum + row.qty * row.harga, 0);
  const bersih = isi.reduce((sum, row) => sum + nilaiBaris(row), 0);
  const diskon = utama.diskon_persen ?? 0;
  const mixedDiscount = new Set(isi.map(row => Number(row.diskon_persen) || 0)).size > 1;
  const sumber = isi.find(row => row.prescription_item_id) ?? utama;
  const merah = hargaMinimumPaket !== null;
  return <tr data-paket={utama.package_item_id} data-harga-di-bawah-hpp={merah || undefined} style={merah ? { boxShadow: "inset 0 0 0 1.5px #dc2626", background: "#fef2f2" } : undefined}>
    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{nomor}</td>
    <td>
      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <strong style={{ fontSize: 12 }}>{nama}</strong><span className="bge g" style={{ fontSize: 8 }}>paket</span>
      </div>
      {performerLocked
        ? <div style={{ fontSize: 10, color: "var(--tm)" }}>{servicePerformerNames(utama.service_performers).join(" · ")}</div>
        : <ServicePerformersField label={`Pelaksana ${nama}`} value={utama.service_performers} staff={staff} onChange={value => onPelaksana(value as ServicePerformersSnapshot)} />}
      {/* Bahan tetap di payload untuk stok/HPP; tidak ditampilkan pada pembayaran. */}
      {allowDetach && <button type="button" className="btn-def" aria-label={`Lepas paket ${nama}`} title="Tampilkan isinya sebagai baris biasa (bukan paket)"
        style={{ marginTop: 3, padding: "1px 7px", fontSize: 9.5 }} onClick={onLepas}>Bukan paket</button>}
    </td>
    <td>
      {quantityLocked ? <span title="Jumlah paket tersimpan">{jumlah}</span> : <QtyInput className="fi" min={1} step="1" aria-label={`Jumlah paket ${nama}`} value={jumlah} onValue={onJumlah} style={{ textAlign: "center" }} />}
    </td>
    {allowUnits && <td><span>paket</span></td>}
    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(kotor / jumlah)}
      {merah && <div role="note" data-harga-minimum style={{ fontSize: 10, color: "#b91c1c" }}>{hargaMinimumPaket > 0 ? `Harga minimum paket ${rp(hargaMinimumPaket)}` : "Harga paket di bawah HPP"}</div>}
    </td>
    <td>
      {mixedDiscount ? <span style={{ fontSize: 10 }}>Diskon campuran {rp(kotor - bersih)}</span> : <NumberInput className="fi" type="number" min={0} max={100} step="any" aria-label={`Diskon ${nama}`} readOnly={discountsDisabled}
        value={diskon} onChange={(e) => onDiskon(Math.min(100, Math.max(0, Number(e.target.value) || 0)))} style={{ textAlign: "center" }} />}
    </td>
    <td style={{ textAlign: "right", fontSize: 11, fontWeight: 500 }}>
      {rp(bersih)}
      {kotor > bersih && <div style={{ fontSize: 9, color: "var(--td)", textDecoration: "line-through" }}>{rp(kotor)}</div>}
    </td>
    <td style={{ textAlign: "center" }}><HapusBaris row={sumber} label={`Hapus paket ${nama}`} onHapus={onHapus} /></td>
  </tr>;
}

function HapusBaris({ row, label, onHapus }: { row: Line; label: string; onHapus: () => void }) {
  const [tanya, setTanya] = useState(false);
  const perluTanya = !!row.prescription_item_id || !!row.recipe_id;
  return <>
    <i className="ti ti-x" role="button" aria-label={label} onClick={() => perluTanya ? setTanya(true) : onHapus()} style={{ cursor: "pointer", color: "#dc2626" }} />
    <HapusItemDialog row={tanya ? row : null} onConfirm={() => { setTanya(false); onHapus(); }} onCancel={() => setTanya(false)} />
  </>;
}

function HapusItemDialog({ row, onConfirm, onCancel }: { row: Line | null; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (row && !ref.current?.open) ref.current?.showModal(); }, [row]);
  if (!row) return null;
  const racikan = !!row.recipe_id || row.satuan === "racikan";
  return <dialog ref={ref} role="alertdialog" aria-label="Hapus item tagihan" onCancel={(event) => { event.preventDefault(); onCancel(); }}
    style={{ margin: "auto", border: ".5px solid #fca5a5", borderRadius: 12, padding: 20, maxWidth: 440, width: "calc(100% - 32px)" }}>
    <div style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 700, color: "#b91c1c", marginBottom: 8 }}>
      <i className="ti ti-alert-triangle" style={{ fontSize: 20 }} /> Hapus {row.deskripsi || "item ini"}?
    </div>
    <div style={{ fontSize: 13, color: "var(--sb)", marginBottom: 16, lineHeight: 1.5 }}>
      Item ini tidak bisa ditagih lagi di pembayaran berikutnya.{racikan ? " Bahan racikan sudah keluar dari stok saat diracik." : ""}{" "}
      Kalau uang pemilik kurang, jangan hapus item — isi jumlah yang dibayar lalu klik <b>Simpan</b> (tercatat DP/Belum Lunas, sisanya jadi piutang).
    </div>
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
      <button type="button" className="btn-acc" autoFocus onClick={onCancel}>Batal</button>
      <button type="button" className="btn-def" style={{ color: "#b91c1c" }} onClick={onConfirm}>Tetap hapus</button>
    </div>
  </dialog>;
}

function ServicePerformersBulk({rows,setRows,staff,locked}:{rows:Line[];setRows:(rows:Line[])=>void;staff:ServiceStaff[];locked:(row:Line)=>boolean}) {
  const [value,setValue]=useState(emptyServicePerformers);
  return <div>
    <ServicePerformersField label="Isi pelaksana sekaligus" value={value} staff={staff} onChange={setValue} />
    <button type="button" className="btn-def" onClick={()=>setRows(bulkFillServicePerformers(rows,value).map((row,index)=>locked(rows[index]) ? rows[index] : row))}>Isi baris kosong</button>
  </div>;
}

const TANPA_IZIN_DISKON = "Diskon manual hanya bisa diberikan Owner/Admin";

/** Pembayaran campuran dimulai tanpa metode: kasir memilih sendiri tiap bagian. */
const SPLIT_KOSONG: SplitPaymentDraft[] = [{ method: "", amount: 0 }, { method: "", amount: 0 }];

export function PembayaranForm({ visitId, requestKey, targetInvoiceId, serverError = null, patient, initialObat, initialJasa, masterObat = [], masterJasa = [], bekal, catatanResep, ppnRate = 0, initialDiscount = 0, initialDpAmount = 0, initialCreditAmount = 0, initialDpDate = null, initialMetode = "", editMode = false, initialSalespersonId = "", serviceStaff = [], visitDoctorId = null, groomingDoctorRequired = false, groomingApplies = true, cashierName = "Akun kasir", sealedSalespersonName = "Tanpa penjual", manualUnitsEnabled = false, demoPolicy = null, demoStaff = [], draftUserId = "", sourceVersion = "", draftScope = `payment:${visitId}:new`, packages = NO_PACKAGES, racikanPending = false, minDpPercent = 0, bolehTerobosDp = false, allowDpAdmission = false, initialDpAdmission = false, kandang = null, kandangBranchId = null, performersInCorrection = false, bolehDiskon = true }: {
  visitId: string; requestKey: string; patient: Patient; initialObat: Line[]; initialJasa: Line[]; catatanResep: string | null;
  targetInvoiceId?: string;
  /** Pesan galat server (?error=) dari penyimpanan sebelumnya; baris yang disebut aturan di bawah HPP diberi tanda. */
  serverError?: string | null;
  masterObat?: MasterItem[]; masterJasa?: MasterItem[]; bekal: BekalPotongan;
  /** Ada racikan kunjungan ini yang masih menunggu diracik. */
  racikanPending?: boolean;
  allowDpAdmission?: boolean; initialDpAdmission?: boolean;
  /** Kandang cabang ini untuk pilihan saat masuk rawat inap; null = fitur kandang belum terpasang. */
  kandang?: Kandang[] | null; kandangBranchId?: string | null;
  draftUserId?: string; draftScope?: string; sourceVersion?: string;
  packages?: PackageOption[];
  demoPolicy?: DemoFinancialPolicy | null; demoStaff?: PilihanPenjual[];
  manualUnitsEnabled?: boolean;
  serviceStaff?: ServiceStaff[]; cashierName?: string;
  /** Dokter PJ kunjungan — isian awal kolom Dokter pada baris yang belum punya atribusi. */
  visitDoctorId?: string | null;
  groomingDoctorRequired?: boolean;
  groomingApplies?: boolean;
  salespeople?: PilihanPenjual[]; initialSalespersonId?: string; sealedSalespersonName?: string;
  ppnRate?: number;
  /** Diskon manual (diskon % per baris & diskon total) hanya Owner/Admin — dibaca server dari izin Akses Grup. Diskon lama tetap terlihat. */
  bolehDiskon?: boolean;
  initialDiscount?: number; initialDpAmount?: number; initialCreditAmount?: number; initialDpDate?: string | null; initialMetode?: string; editMode?: boolean;
  /** Uang muka minimal tagihan klinik (persen). 0 = aturannya dimatikan. */
  minDpPercent?: number;
  /** Peran kasir boleh menyimpan di bawah minimum dengan alasan (OWNER/ADMIN/FINANCE). */
  bolehTerobosDp?: boolean;
  /** Mode koreksi + peran OWNER/ADMIN/FINANCE: pemilih Dokter / Non-dokter tiap baris dibuka. */
  performersInCorrection?: boolean;
}) {
  const [admitAfterDp, setAdmitAfterDp] = useState(allowDpAdmission && initialDpAdmission);
  const [draftSourceVersion, setDraftSourceVersion] = useState(sourceVersion);
  const sourceChanged = !!sourceVersion && draftSourceVersion !== sourceVersion;
  const latestSourceSubtotal = [...initialObat, ...initialJasa].reduce((sum,row)=>sum+nilaiBaris(row),0);
  const [openSourceIds] = useState(() => openServiceSourceIds([...initialObat, ...initialJasa]));
  // Baris yang masih boleh diisi kasir berangkat dari dokter PJ kunjungan.
  const berikanDefault = (rows: Line[]) => editMode ? rows : rows.map(row => row.terkunci
    || (!!row.prescription_item_id && !openSourceIds.has(row.prescription_item_id))
    || row.service_performers?.doctor_id || row.service_performers?.staff_id
    ? row : { ...row, service_performers: visitDefaultPerformers(visitDoctorId) });
  // Group only explicit persisted origin or a deliberate package pick. Matching
  // a current recipe/price is NOT evidence that ordinary goods were a package.
  const [obat, setObat] = useState<Line[]>(() => berikanDefault(initialObat));
  const [jasa, setJasa] = useState<Line[]>(() => berikanDefault(initialJasa));
  // Project fresh and restored state through the SAME package view. Recovered
  // uncertain payloads are NOT rewritten: authoritative source IDs supply display
  // origin only; the original state/draft/submission retains its exact old fields.
  const originKey = (row: Line) => row.source_invoice_item_id ? `invoice:${row.source_invoice_item_id}` : row.prescription_item_id ? `rx:${row.prescription_item_id}` : undefined;
  const sourceOrigin = new Map([...initialObat, ...initialJasa]
    .filter(row => originKey(row) && row.package_item_id)
    .map(row => [originKey(row)!, row]));
  const originOf = (row: Line) => {
    const key = originKey(row);
    return key && sourceOrigin.has(key) ? sourceOrigin.get(key) : row.package_item_id ? row : undefined;
  };
  const packageOf = (row: Line) => originOf(row)?.package_item_id;
  const viewSources = new Map<string, { row: Line; kind: "obat" | "jasa" }>();
  const project = (row: Line, kind: "obat" | "jasa", index: number): Line => {
    const key = `${kind}:${index}`;
    viewSources.set(key, { row, kind });
    const origin = originOf(row);
    return { ...row, __viewKey: key, jenis: row.jenis ?? kind,
      ...(origin?.package_item_id ? { package_item_id: origin.package_item_id, package_qty: origin.package_qty } : {}) };
  };
  const projectedObat = obat.map((row, index) => project(row, "obat", index));
  const projectedJasa = jasa.map((row, index) => project(row, "jasa", index));
  const displayObat = [...projectedObat, ...projectedJasa.filter(row => row.package_item_id)];
  const displayJasa = projectedJasa.filter(row => !row.package_item_id);
  const unproject = (row: Line): Line => {
    const source = row.__viewKey ? viewSources.get(row.__viewKey)?.row : undefined;
    const clean = { ...row }; delete clean.__viewKey;
    if (source) {
      if (source.jenis === undefined) delete clean.jenis;
      const key = originKey(source);
      if (!source.package_item_id && key && sourceOrigin.has(key)) {
        if (source.package_item_id === undefined) delete clean.package_item_id; else clean.package_item_id = source.package_item_id;
        if (source.package_qty === undefined) delete clean.package_qty; else clean.package_qty = source.package_qty;
      }
    }
    return clean;
  };
  const setDisplayObat = (next: Line[]) => {
    const fromJasa = next.filter(row => row.__viewKey && viewSources.get(row.__viewKey)?.kind === "jasa");
    const updates = new Map(fromJasa.map(row => [viewSources.get(row.__viewKey!)!.row, unproject(row)]));
    setObat(next.filter(row => !row.__viewKey || viewSources.get(row.__viewKey)?.kind !== "jasa").map(unproject));
    setJasa(current => current.flatMap(row => packageOf(row) ? updates.has(row) ? [updates.get(row)!] : [] : [row]));
  };
  const setDisplayJasa = (next: Line[]) => setJasa([...jasa.filter(row => packageOf(row)), ...next.map(unproject)]);
  const [pesanPaket, setPesanPaket] = useState<string | null>(null);
  /** Harga normal per satuan isi paket — bobot pembagian harga paket. */
  const hargaNormal = (itemId: string, satuan: string, faktor: number) => {
    const item = masterObat.find(row => row.id === itemId) ?? masterJasa.find(row => row.id === itemId);
    if (!item) return 0;
    return item.units?.find(unit => unit.unit === satuan)?.sell_price ?? item.harga * faktor;
  };
  /** Jumlah paket berubah: qty tiap baris isi paket mengikuti (qty per paket x jumlah). */
  const aturJumlahPaket = (packageId: string, jumlah: number) => {
    if (!Number.isInteger(jumlah) || jumlah < 1) return;
    const skala = (rows: Line[]) => rows.map(row => row.package_item_id === packageId && Number(row.package_qty) > 0
      ? { ...row, qty: Math.round((row.qty / Number(row.package_qty)) * jumlah * 1e6) / 1e6, package_qty: jumlah } : row);
    setObat(skala); setJasa(skala);
  };
  const hapusPaket = (packageId: string) => {
    setObat(rows => rows.filter(row => packageOf(row) !== packageId));
    setJasa(rows => rows.filter(row => packageOf(row) !== packageId));
  };
  /** Paket dipilih di baris obat `i`: baris itu diganti isi paket (jasa masuk tabel Jasa). */
  const pilihPaket = (i: number, packageId: string) => {
    const option = packages.find(row => row.id === packageId);
    const item = masterObat.find(row => row.id === packageId);
    if (!option?.resep || !item) { setPesanPaket("Isi paket ini belum terbaca. Muat ulang halaman lalu coba lagi."); return; }
    const sudah = [...obat, ...jasa].find(row => row.package_item_id === packageId);
    if (sudah) {
      // Paket yang sama dipilih lagi: jumlah paketnya ditambah, bukan baris dobel.
      setObat(rows => rows.filter((_, j) => j !== i));
      aturJumlahPaket(packageId, Number(sudah.package_qty ?? 1) + 1);
      return;
    }
    const hasil = pecahPaket(option.resep, item.harga, 1, hargaNormal, { satuanDasarSaja: !manualUnitsEnabled });
    if (hasil.error !== null) { setPesanPaket(hasil.error); return; }
    // Semua isi (obat & jasa) di tabel Obat sebagai satu paket; jenis tiap baris tetap dibawa.
    const baru = hasil.baris.map((row): Line => ({
      key: crypto.randomUUID(), deskripsi: row.nama, qty: row.qty, harga: row.harga, item_id: row.item_id, satuan: row.satuan,
      kategori: row.kategori, diskon_persen: 0, package_item_id: packageId, package_qty: 1, jenis: row.jenis,
      service_performers: visitDefaultPerformers(visitDoctorId),
    }));
    setObat(rows => [...rows.slice(0, i), ...baru, ...rows.slice(i + 1)]);
  };
  const [discount, setDiscount] = useState(initialDiscount);
  const [metode, setMetode] = useState(initialMetode);
  const [pesanMetodeDraf, setPesanMetodeDraf] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [voucher, setVoucher] = useState("");
  const [salesperson, setSalesperson] = useState(initialSalespersonId);
  const [demoEnabled, setDemoEnabled] = useState(!editMode && !!demoPolicy && demoStaff.length > 0 && /^DEMO\b/i.test(patient.owner));
  const [demoPolicyId, setDemoPolicyId] = useState(demoPolicy?.id ?? "");
  const [demoEmployees, setDemoEmployees] = useState(demoStaff.map(person => person.id));
  const [dpOverrideReason, setDpOverrideReason] = useState("");
  const [mixed, setMixed] = useState(false);
  const [splitPayments, setSplitPayments] = useState<SplitPaymentDraft[]>(SPLIT_KOSONG);

  const barisSemua = [...obat, ...jasa].filter((r) => r.deskripsi.trim() && r.qty > 0);
  // Diskon per baris dipotong lebih dulu; promo/voucher/golongan menghitung dari
  // harga yang sudah didiskon, urutannya sama dengan kasir petshop.
  const subtotal = barisSemua.reduce((a, r) => a + nilaiBaris(r), 0);

  // Kode kampanye (C05): terikat voucher → syarat voucher itu; terikat promo → promo itu ikut dipotong.
  const kodeTerbaca = bacaKode(voucher, bekal.kodeKampanye ?? []);
  const kampanye = kodeTerbaca.kampanye;
  const promoEfektif = promoDenganKode(bekal.promos, kodeTerbaca.promoId);
  const voucherRow = kodeTerbaca.voucherCode ? bekal.vouchers.find((v) => v.code === kodeTerbaca.voucherCode) : undefined;
  // VOUCHER LOYALTI BERDIRI SENDIRI (Andri 8 Des 2026): baris grooming yang ditebus ditanyakan ke database dari harga KOTOR (promo 0) lalu DIKELUARKAN dari promo dan diskon golongan (sama dengan server).
  // Sama dengan server: harga bersih setelah diskon baris + penanda diskon baris (baris berdiskon tidak layak ditebus). Belum dijawab / gagal: tidak ada baris dikeluarkan dan potongan voucher 0 (total lebih TINGGI).
  const barisHitung = [
    ...obat.map(row => ({...row, item_type:row.jenis === "jasa" ? "Jasa" : "Persediaan"})),
    ...jasa.map(row => ({...row, item_type:row.item_id ? "Jasa" : "Persediaan"})),
  ].filter(row => row.deskripsi.trim() && row.qty > 0);
  const barisRpc = barisHitung.filter((row) => row.item_id);
  const praLoyalti = usePraLoyalti({ kode: !editMode && voucherRow && bekal.customerId && bekal.branchId && /^LYLV-/i.test(voucherRow.code) ? voucherRow.code : null, customerId: bekal.customerId ?? null,
    ambil: (k, c, l) => potonganKodeLoyaltiCabang(k, c, bekal.branchId ?? "", l),
    lines: barisRpc.map((row) => ({ item_id: row.item_id ?? null, qty: row.qty, harga: hargaNetto(row), promo: 0, diskon_persen: row.diskon_persen ?? 0 })) });
  const barisLyl = praLoyalti && praLoyalti.baris !== null ? (barisRpc[praLoyalti.baris] ?? null) : null;

  // Potongan ditampilkan di layar dengan rumus yang sama dengan server. Server
  // tetap menghitung ulang saat menyimpan — ini supaya kasir bisa menyebut angka
  // ke pemilik SEBELUM menekan bayar, bukan supaya layar menentukan uang.
  // Only pricing groups equivalent services; saved rows retain their separate performers.
  const barisPotongan = aggregateServiceLines(barisHitung.filter((row) => row !== barisLyl).map(row => ({
    item_id:row.item_id ?? "", qty:row.qty, harga:hargaNetto(row), satuan:row.satuan, item_type:row.item_type,
    // Promo gratis pada paket (Andri 29 Nov): penanda paket sama persis dengan yang dikirim ke server (butuh item_id dan jumlah paket > 0).
    ...(row.package_item_id && row.item_id && Number(row.package_qty) > 0 ? { package_item_id: row.package_item_id } : {}),
  })));
  const hasilPromo = editMode ? [] : hitungPromoKeranjang(promoEfektif, barisPotongan);
  const promoVal = hasilPromo.reduce((a, p) => a + p.potongan, 0);
  // Andri 9 Nov: kasir harus tahu promo APA yang memotong dan di barang mana,
  // bukan cuma angka "Promo otomatis". Rinciannya dari hasil hitung yang sama.
  const rincianPromo = rincianPromoLayar(hasilPromo, barisSemua);
  const golonganVal = editMode ? 0 : diskonGolonganKeranjang(
    barisPotongan, bekal.aturanDiskon, bekal.golonganPersen, new Map(Object.entries(bekal.infoBarang)),
  );
  const dasarVoucher = Math.max(0, subtotal - promoVal);
  const tolakKampanye = kampanye && !editMode ? pesanKampanyeDitolak(kampanye,
    promoEfektif.some((p) => p.id === kodeTerbaca.promoId), hasilPromo.some((p) => p.promoId === kodeTerbaca.promoId)) : null;
  const tolakVoucher = voucher.trim() === "" ? null : tolakKampanye ?? (editMode ? null : pesanVoucherLewatKampanye(kodeTerbaca, bekal.kodeKampanye ?? [])) ?? (kampanye && !kampanye.voucher_code ? null : pesanVoucherDitolak(voucherRow ?? null, bekal.hariIni, {
    dasar: dasarVoucher, adaPromoOtomatis: promoVal > 0,
    customerId: bekal.customerId, categoryId: bekal.categoryId,
  }));
  // GROOMING LOYALTI V1: kode loyalti hanya memotong SATU baris grooming termurah; jumlahnya dari database (sama dengan yang diwajibkan server saat bayar). Belum dijawab / gagal / tidak dapat dipratinjau
  // (ada promo otomatis di keranjang, atau pelanggan/cabang tidak diketahui) = 0: total di layar lebih TINGGI, tidak pernah lebih rendah dari yang ditagih; kasir diberi catatan.
  const adalahKodeLoyalti = !editMode && !!voucherRow && !tolakVoucher && /^LYLV-/i.test(voucherRow.code);
  const loyaltiBatas = praLoyalti === null ? null : praLoyalti.potongan;   // jawaban database (harga KOTOR baris yang bersih)
  const voucherLama = !editMode && voucherRow && !tolakVoucher ? potonganVoucher(dasarVoucher, voucherRow) : 0;
  const voucherVal = adalahKodeLoyalti ? Math.min(voucherLama, loyaltiBatas ?? 0) : voucherLama;

  const potonganOtomatis = Math.min(subtotal, promoVal + golonganVal + voucherVal);

  const dppSebelumPoin = Math.max(0, subtotal - discount - potonganOtomatis);

  // Poin: mesin & batasnya sama dengan kasir petshop (1 poin = Rp1), dan hanya
  // dipotong saat tagihan dilunasi — server menegakkan ulang batas ini.
  const [poinPakai, setPoinPakai] = useState(0);
  // poin tidak boleh menyentuh sisa baris grooming yang ditebus voucher loyalti (sama dengan server)
  const sisaLyl = barisLyl && adalahKodeLoyalti ? sisaBarisLoyalti(barisLyl.qty, hargaNetto(barisLyl), voucherVal) : 0;
  const poinMaks = Math.min(bekal.poinSaldo, Math.max(0, dppSebelumPoin - sisaLyl));
  const poinDipakai = Math.min(Math.max(0, Math.floor(poinPakai)), poinMaks);

  const dpp = Math.max(0, dppSebelumPoin - poinDipakai);
  // Tarif PPN datang dari pengaturan Mode PKP, BUKAN dipatok 11% di sini.
  // Dulu angkanya hardcoded sementara server sudah benar → layar menagih
  // Rp11.330 lebih besar dari yang tersimpan di invoice.
  const tax = Math.round((dpp * ppnRate) / 100);
  const baseTotal = dpp + tax;
  let demoError: string | null = null;
  let customerFee = 0; let companyFee = 0;
  if (demoEnabled && demoPolicy) {
    if (demoPolicyId !== demoPolicy.id) demoError = "Versi aturan draf sudah berubah. Periksa aturan lalu aktifkan ulang sebelum checkout baru.";
    else {
      try {
        const quote = quoteDemoPayments(demoPolicy, mixed ? splitPayments : [{method: metode, amount: baseTotal}]);
        customerFee = quote.customerFee; companyFee = quote.companyFee;
      } catch (error) { demoError = error instanceof Error ? error.message : "Periksa pembayaran DEMO."; }
    }
    if (!demoEmployees.length) demoError = "Pilih petugas penerima insentif.";
  }
  const total = baseTotal + customerFee;
  const dpPaid = initialDpAmount;
  const sisa = Math.max(0, total - dpPaid - initialCreditAmount);

  const [bayarKetik, setBayar] = useState(0);
  // Samakan dengan kasir petshop (Andri 29 Okt): selain Tunai, jumlah bayar otomatis
  // = sisa tagihan. Kasir tetap boleh mengubahnya (mis. DP sebagian lewat transfer).
  //
  // KOREKSI tidak menerima uang (kolomnya pun dimatikan), jadi otomatisasi itu tidak
  // berlaku di sana: kalau ikut terbawa, form mengirim status "Lunas" untuk tagihan
  // yang tersimpan belum lunas dan aksinya menolak koreksi tersebut.
  const [bayarManual, setBayarManual] = useState(false);
  const bayar = !editMode && !!metode && metode !== "Tunai" && !bayarManual ? sisa : bayarKetik;
  const [kurangBayar, setKurangBayar] = useState<string | null>(null);
  // Racikan belum siap tidak menolak pembayaran; kasir hanya diminta mengkonfirmasi sekali.
  const [konfirmasiRacikan, setKonfirmasiRacikan] = useState<FormData | null>(null);
  const racikanDikonfirmasi = useRef(false);
  const splitAmount = splitPayments.reduce((sum, part) => sum + part.amount, 0);
  const totalDiterima = dpPaid + initialCreditAmount + (mixed ? splitAmount + customerFee : bayar);
  const kembalian = mixed ? 0 : Math.max(0, bayar - sisa);
  let splitError: string | null = null;
  // Metode bayar wajib dipilih kasir, tidak ada bawaan Tunai (Mas Aldi, 29 Nov 2026; sama dengan kasir petshop).
  const metodeBelumDipilih = !editMode && (mixed ? splitPayments.some(part => !part.method) : !metode);
  if (mixed) {
    try { validateSplitPaymentTotal(splitPayments, baseTotal); }
    catch (error) { splitError = error instanceof Error ? error.message : "Periksa rincian pembayaran."; }
  }
  const paidStatus = totalDiterima >= total && total > 0 ? "Lunas" : totalDiterima > 0 ? "DP" : "Belum Lunas";
  // Uang muka minimal (Andri, 29 Oktober 2026). Database yang menolak; layar hanya
  // memberi tahu lebih awal supaya kasir tidak menyebut angka yang nanti ditolak.
  const kurangDp = editMode || mixed ? 0 : kurangUangMuka(total, totalDiterima, minDpPercent);

  const { submissionKey, attachForm, capture, recovered, discard, storageError, saveError, submit, leaving } = useClinicDraft({
    userId: draftUserId, scope: draftScope, requestKey,
    uncertainMessage: "Hasil pembayaran belum dapat dipastikan. Isian dan kunci percobaan tetap tersimpan. Periksa invoice sebelum mencoba lagi; jangan menerima pembayaran ulang.",
    snapshot: { sourceVersion: draftSourceVersion, obat, jasa, discount, metode, reason, voucher, poinPakai, bayar, salesperson, mixed, splitPayments, demoEnabled, demoPolicyId, demoEmployees },
    optionalSnapshotKeys: ["sourceVersion", "mixed", "splitPayments", "demoEnabled", "demoPolicyId", "demoEmployees"],
    restore: value => {
      const changed = !!sourceVersion && value.sourceVersion !== sourceVersion;
      setDraftSourceVersion(typeof value.sourceVersion === "string" ? value.sourceVersion : sourceVersion ? "legacy-unknown" : "");
      const restoreRows = (saved: Line[], initial: Line[]) => {
        // Never alter an uncertain retry payload silently. Explicit source review
        // discards this browser draft and obtains a fresh request identity.
        if (changed) return saved;
        const restored = saved.map(row => {
        const locked = initial.find(source => source.terkunci && source.item_id === row.item_id);
          return locked ? { ...row, deskripsi: locked.deskripsi, item_id: locked.item_id,
            satuan: locked.satuan, prescription_item_id: locked.prescription_item_id,
            recipe_id: locked.recipe_id, qty: locked.qty, terkunci: true } : row;
        });
        return [...restored, ...initial.filter(source => source.terkunci
          && !restored.some(row => row.item_id === source.item_id))];
      };
      // Tanpa izin diskon manual: diskon dari draf tidak boleh melebihi yang sudah tersimpan di tagihan (baris asal / diskon total).
      const batasiDiskon = (rows: Line[], initial: Line[]) => bolehDiskon ? rows : rows.map(row => {
        const tersimpan = row.source_invoice_item_id ? Number(initial.find(source => source.source_invoice_item_id === row.source_invoice_item_id)?.diskon_persen) || 0 : 0;
        return (Number(row.diskon_persen) || 0) > tersimpan ? { ...row, diskon_persen: tersimpan } : row;
      });
      setObat(batasiDiskon(restoreRows(value.obat, initialObat), initialObat)); setJasa(batasiDiskon(restoreRows(value.jasa, initialJasa), initialJasa));
      setDiscount(bolehDiskon ? value.discount : Math.min(Number(value.discount) || 0, initialDiscount)); const metodeDraf = pulihkanMetodeDraf(value.metode, value.bayar); setMetode(metodeDraf.metode); setPesanMetodeDraf(metodeDraf.pesan); setReason(value.reason);
      setVoucher(value.voucher); setPoinPakai(value.poinPakai); setBayar(metodeDraf.bayar); setBayarManual(metodeDraf.bayarManual); setSalesperson(value.salesperson);
      setDemoEnabled(!editMode && !!demoPolicy && value.demoEnabled === true);
      setDemoPolicyId(typeof value.demoPolicyId === "string" ? value.demoPolicyId : demoPolicy?.id ?? "");
      setDemoEmployees(Array.isArray(value.demoEmployees) ? value.demoEmployees.filter(id => demoStaff.some(person => person.id === id)) : demoStaff.map(person => person.id));
      setMixed(!editMode && value.mixed === true);
      setSplitPayments(Array.isArray(value.splitPayments) ? value.splitPayments : SPLIT_KOSONG);
    },
  });

  const lantaiHarga = parsePriceFloorRows(saveError || serverError);
  const items = JSON.stringify([
    ...obat.map((r) => ({ ...r, jenis: r.jenis === "jasa" ? "jasa" : "obat" })),
    ...jasa.map((r) => ({ ...r, jenis: "jasa" })),
  ].filter((r) => r.deskripsi.trim()));
  const today = hariIniWIB();

  return (<>
    {/* Di luar <form>: dialog punya form method="dialog" sendiri. */}
    <Popup message={kurangBayar} title="Pembayaran kurang" onClose={() => setKurangBayar(null)} />
    {!kurangBayar && <Popup message={pesanPaket} title="Paket belum bisa dipakai" onClose={() => setPesanPaket(null)} />}
    {/* Stok klinik benar-benar keluar saat pembayaran: penolakan "Stok tidak cukup"
        dari database naik jadi popup yang sama dengan proses stok lain. */}
    {!kurangBayar && <StokKurangDariPesan pesan={saveError}
      petunjuk="Kurangi jumlahnya atau ganti dengan obat lain yang stoknya ada, lalu simpan ulang." />}
    <RacikanBelumSiapDialog open={!!konfirmasiRacikan}
      onCancel={() => setKonfirmasiRacikan(null)}
      onConfirm={() => {
        const data = konfirmasiRacikan;
        racikanDikonfirmasi.current = true;
        setKonfirmasiRacikan(null);
        if (data) void submit(data, bayarVisit);
      }} />
    <form action={data => {
      if (sourceChanged) return Promise.resolve();
      // "Bayar & Selesai" dicatat lunas di server berapa pun nominalnya, jadi uang kurang ditahan di sini.
      const kurang = !mixed && data.get("finalize") === "1" ? pesanKurangBayar(bayar, sisa) : null;
      if (kurang) { setKurangBayar(kurang); return Promise.resolve(); }
      if (racikanPending && !racikanDikonfirmasi.current) { setKonfirmasiRacikan(data); return Promise.resolve(); }
      return submit(data, bayarVisit);
    }} ref={attachForm} onInput={capture} onChange={capture}>
      <input type="hidden" name="visitId" value={visitId} />
      {editMode && targetInvoiceId && <input type="hidden" name="target_invoice_id" value={targetInvoiceId}/>}
      <input type="hidden" name="requestKey" value={submissionKey} />
      {/* Versi keranjang dasar isian ini; server menolak bila rekam medis sudah berubah. */}
      {!editMode && <input type="hidden" name="source_version" value={draftSourceVersion} />}
      {demoEnabled && !editMode && <>
        <input type="hidden" name="demo_policy_id" value={demoPolicyId}/>
        <input type="hidden" name="demo_employee_ids" value={JSON.stringify(demoEmployees)}/>
        <input type="hidden" name="demo_received" value={bayar}/>
      </>}
      <input type="hidden" name="items" value={items} />
      <input type="hidden" name="discount" value={discount} />
      <input type="hidden" name="voucherCode" value={voucher} />
      <input type="hidden" name="poinDigunakan" value={poinDipakai} />
      <input type="hidden" name="paid_status" value={paidStatus} />
      <input type="hidden" name="metode_bayar" value={metode} />
      {mixed && !editMode && <input type="hidden" name="split_payments" value={JSON.stringify(splitPayments)} />}
      <input type="hidden" name="dp_amount" value={editMode ? dpPaid : totalDiterima} />
      <input type="hidden" name="dp_date" value={initialDpDate ?? today} />
      {editMode && <input type="hidden" name="edit_reason" value={reason} />}
      {kurangDp > 0 && bolehTerobosDp && <input type="hidden" name="dp_override_reason" value={dpOverrideReason} />}

      {recovered && <div className="p2ban">Draf dipulihkan. Periksa isian sebelum menyimpan.
        <button type="button" className="btn-def" onClick={discard}>Buang draf</button>
      </div>}
      {pesanMetodeDraf && !metode && <div className="p2ban" role="alert">{pesanMetodeDraf}</div>}
      {sourceChanged && <div className="p2ban" role="alert">
        <div>Data tagihan sumber berubah atau draf lama belum memiliki pembanding. Draf pembayaran lama belum dapat disimpan.
          <br />Subtotal rekam medis terbaru: <b>{rp(latestSourceSubtotal)}</b> sebelum diskon dan pajak.
          <br />Periksa invoice yang sudah tersimpan sebelum mengganti draf. Memuat tagihan terbaru mengganti isian pembayaran yang belum tersimpan.</div>
        <button type="button" className="btn-def" onClick={discard}>Muat tagihan terbaru</button>
      </div>}
      {(storageError || saveError) && <div className="p2ban" role="alert" style={{ whiteSpace: "pre-line" }}>{storageError || saveError}</div>}

      {/* Header pasien */}
      <PaymentPatientHeader patient={patient} />

      {!editMode && demoPolicy && demoStaff.length > 0 && <div className="card" style={{marginBottom:12}}>
        <label><input type="checkbox" checked={demoEnabled} onChange={e=>{setDemoEnabled(e.target.checked);setDemoPolicyId(demoPolicy.id);}}/> Gunakan aturan DEMO</label>
        <p style={{fontSize:12}}>{demoPolicy.name} · pool jasa {demoPolicy.incentivePercent}%. Checkout awal lunas. <Link href="/klinik/aturan-demo">Lihat aturan</Link></p>
        {demoEnabled && <>
          <p style={{fontSize:12}}>Pilih penerima dari petugas yang tercatat menangani pasien. Satu pool dibagi rata; admin tidak masuk dasar insentif.</p>
          {demoStaff.map(person=><label key={person.id} style={{display:"block",fontSize:12}}><input type="checkbox" checked={demoEmployees.includes(person.id)} onChange={e=>setDemoEmployees(e.target.checked ? [...demoEmployees,person.id] : demoEmployees.filter(id=>id!==person.id))}/>{person.nama} — {person.jabatan}</label>)}
          <p style={{fontSize:12}}>Biaya admin {demoPolicy.feeBearer==="customer" ? "pelanggan" : "perusahaan"}: {rp(customerFee+companyFee)}. {mixed ? "Nominal bagian diisi sebelum admin; biaya pelanggan ditambahkan ke metode masing-masing." : "Total pelanggan sudah termasuk admin."}</p>
          {demoError && <div role="alert">{demoError}</div>}
        </>}
      </div>}
      <PaymentCashierHeader name={cashierName} historical={editMode} historicalName={sealedSalespersonName} />

      <PaymentLayout catatanResep={catatanResep} cart={<>
          <ItemTable title="OBAT" icon="ti-pill" color="#7c3aed" rows={displayObat} setRows={setDisplayObat} master={masterObat} listId="mst-obat" allowUnits={manualUnitsEnabled} serviceStaff={serviceStaff} sealedPerformers={editMode} performersInCorrection={editMode && performersInCorrection} defaultDoctorId={visitDoctorId} openSourceIds={openSourceIds} packages={packages} lantaiHarga={lantaiHarga} discountsDisabled={!bolehDiskon} discountTitle={TANPA_IZIN_DISKON}
            onPickPackage={editMode ? undefined : pilihPaket} onPackageQty={editMode ? undefined : aturJumlahPaket} onRemovePackage={hapusPaket} />
          <ItemTable title="JASA / Tindakan" icon="ti-stethoscope" color="var(--posb)" rows={displayJasa} setRows={setDisplayJasa} master={masterJasa} listId="mst-jasa" serviceRows serviceStaff={serviceStaff} sealedPerformers={editMode} performersInCorrection={editMode && performersInCorrection} defaultDoctorId={visitDoctorId} openSourceIds={openSourceIds} groomingDoctorRequired={groomingDoctorRequired} groomingApplies={groomingApplies} packages={packages} lantaiHarga={lantaiHarga} discountsDisabled={!bolehDiskon} discountTitle={TANPA_IZIN_DISKON} onPackageQty={editMode ? undefined : aturJumlahPaket} onRemovePackage={hapusPaket} />

        </>} chargeSummary={<>
              {customerFee > 0 && <SumRow label="Admin pembayaran DEMO" value={rp(customerFee)}/>}
              <SumRow label="Subtotal (Obat + Jasa)" value={rp(subtotal)} />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "5px 0" }}>
                <span style={{ fontSize: 11.5, color: "var(--tm)" }}>Diskon</span>
                <NumberInput className="fi" type="number" min={0} step={1} value={discount} readOnly={!bolehDiskon} title={!bolehDiskon ? TANPA_IZIN_DISKON : undefined} onChange={(e) => setDiscount(Number(e.target.value))} style={{ width: 100, textAlign: "right" }} />
              </div>
              {promoVal > 0 && <SumRow label="Promo otomatis" value={`- ${rp(promoVal)}`} />}
              {rincianPromo.length > 0 && (
                <div data-testid="rincian-promo" style={{ fontSize: 10.5, color: "#15803d", margin: "-2px 0 4px" }}>
                  {rincianPromo.map((p) => (
                    <div key={p.promoId} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span><i className="ti ti-discount-2" /> {labelPromo(p.nama)}{p.barang.length > 0 ? ` · ${p.barang.join(", ")}` : ""}</span>
                      <span style={{ whiteSpace: "nowrap" }}>- {rp(p.potongan)}</span>
                    </div>
                  ))}
                </div>
              )}
              {golonganVal > 0 && <SumRow label="Diskon golongan pelanggan" value={`- ${rp(golonganVal)}`} />}

              {/* Kode voucher: mesin & syaratnya sama dengan kasir petshop. */}
              {!editMode && <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "5px 0", gap: 8 }}>
                <span style={{ fontSize: 11.5, color: "var(--tm)" }}>Kode voucher / kampanye</span>
                <input className="fi" value={voucher} placeholder="opsional"
                  onChange={(e) => setVoucher(e.target.value)}
                  style={{ width: 120, textAlign: "right", textTransform: "uppercase", borderColor: tolakVoucher ? "#fca5a5" : undefined }} />
              </div>}
              {tolakVoucher && (
                <div style={{ fontSize: 10, color: "#b91c1c", textAlign: "right", marginTop: -2 }}>{tolakVoucher}</div>
              )}
              {adalahKodeLoyalti
                ? <InfoVoucherLoyalti pra={praLoyalti} potongan={voucherVal} namaLayanan={barisLyl?.deskripsi} />
                : voucherVal > 0 && <SumRow label="Potongan voucher" value={`- ${rp(voucherVal)}`} />}

              {/* Poin loyalty — sama seperti kasir petshop: 1 poin = Rp1, hanya
                  terpotong kalau tagihan dilunasi sekarang. */}
              {!editMode && bekal.poinSaldo > 0 && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "5px 0", gap: 8 }}>
                  <span style={{ fontSize: 11.5, color: "var(--tm)" }}>
                    Pakai poin <span style={{ fontSize: 9.5, color: "var(--td)" }}>(saldo {bekal.poinSaldo.toLocaleString("id-ID")})</span>
                  </span>
                  <NumberInput className="fi" type="number" min={0} max={poinMaks} step={1}
                    value={poinPakai || ""} placeholder="0"
                    onChange={(e) => setPoinPakai(Number(e.target.value))}
                    style={{ width: 100, textAlign: "right" }} />
                </div>
              )}
              {poinDipakai > 0 && <SumRow label="Potongan poin" value={`- ${rp(poinDipakai)}`} />}

              <SumRow label={`PPN ${ppnRate}%`} value={rp(tax)} />
              <PaymentChargeTotal total={total} />
        </>} afterSummary={editMode && (
            <div style={{ marginTop: 12 }}>
              <label className="flab">Alasan perubahan (wajib bila nominal/item berubah)</label>
              <input className="fi" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="mis. salah input harga obat" />
            </div>
          )} paymentPanel={<>
          <PaymentSummary total={total} totalDiterima={totalDiterima} remaining={Math.max(0, total - totalDiterima)} paidStatus={paidStatus} initialCreditAmount={initialCreditAmount} dpPaid={dpPaid} initialDpDate={initialDpDate} sisa={sisa} />
          <PaymentMethodControls mixed={mixed} onMixed={setMixed} splitPayments={splitPayments} onSplit={setSplitPayments} metode={metode}
            onMethod={method => { setMetode(method); setPesanMetodeDraf(null); setBayarManual(false); if (method !== "Tunai") setBayar(0); }}
            bayar={bayar} onAmount={amount => { setBayarManual(true); setBayar(amount); }} bayarManual={bayarManual} editMode={editMode} splitError={splitError} kembalian={kembalian} />

          {metodeBelumDipilih && <div className="p2ban" role="alert" style={{ marginBottom: 8 }}>
            <i className="ti ti-alert-circle" /> {mixed ? "Pilih metode pembayaran di setiap bagian dulu." : "Pilih metode pembayaran dulu."}
          </div>}
          {kurangDp > 0 && (
            <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", marginBottom: 8 }}>
              <i className="ti ti-alert-triangle" /> {pesanDpMinimal(total, totalDiterima, minDpPercent)}
              {bolehTerobosDp
                ? " Isi alasan di bawah untuk tetap menyimpan."
                : " Minta OWNER/ADMIN/FINANCE yang menyimpan di bawah minimum."}
            </div>
          )}
          {kurangDp > 0 && bolehTerobosDp && (
            <div className="fg" style={{ marginBottom: 8 }}>
              <label className="flab" htmlFor="dp-override-reason">Alasan di bawah uang muka minimal</label>
              <input className="fi" id="dp-override-reason" maxLength={500} value={dpOverrideReason}
                onChange={(e) => setDpOverrideReason(e.target.value)}
                placeholder="Mis. pelanggan lama, sisanya transfer besok" />
            </div>
          )}

          {allowDpAdmission && !editMode && <DpAdmissionFields selected={admitAfterDp} onChange={setAdmitAfterDp} kandang={kandang} branchId={kandangBranchId} />}
          {allowDpAdmission && <Link href={`/klinik/rekam-medis/${visitId}#persetujuan-rawat-inap`} className="back-btn">Periksa persetujuan / dokter Rawat Inap</Link>}

          {/* P03: alasan penolakan muncul setelah simpan; aturannya diberitahukan lebih dulu. */}
          <div role="status" style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 6 }}>
            Obat/barang (termasuk paket berisi barang) dengan harga neto nol atau di bawah HPP akan ditolak saat disimpan, kecuali digratiskan penuh oleh promo gratis (100%) yang aktif. Jasa/tindakan tetap boleh gratis.
          </div>
          {/* Aksi */}
          <PaymentActions print={editMode ? (
              <Link href={`/klinik/pembayaran/${visitId}/invoice${targetInvoiceId ? `?invoice_id=${targetInvoiceId}` : ""}`} className="btn-def" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 5, padding: "9px 12px", fontSize: 11, textDecoration: "none" }}>
                <i className="ti ti-printer" /> Cetak
              </Link>
            ) : (
              <PaymentPrintUnavailable />
            )} save={
            <SubmitButton className="btn-acc" name="finalize" value="0" disabled={metodeBelumDipilih || sourceChanged || !!splitError || !!demoError || (demoEnabled && !mixed && bayar < total)} busy={leaving} icon="ti-device-floppy" pendingText="Menyimpan…" style={{ justifyContent: "center", padding: "9px 0", background: "var(--posb)" }}>{demoEnabled ? "Simpan lunas DEMO" : "Simpan"}</SubmitButton>
            } finish={!editMode && <SubmitButton className="kpos-bayar" name="finalize" value="1" disabled={metodeBelumDipilih || admitAfterDp || sourceChanged || !!splitError || !!demoError || (demoEnabled && !mixed && bayar < total)} busy={leaving} icon="ti-circle-check" pendingText="Memproses…" style={{ background: "#16a34a" }}>Bayar &amp; Selesai</SubmitButton>}
          />
        </>} />
    </form>
  </>);
}

/** G: peringatan racikan belum siap. Pembayaran tetap boleh diteruskan setelah dikonfirmasi. */
function RacikanBelumSiapDialog({ open, onConfirm, onCancel }: { open: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open && !ref.current?.open) ref.current?.showModal(); }, [open]);
  if (!open) return null;
  return <dialog ref={ref} role="alertdialog" aria-label="Racikan belum siap"
    style={{ margin: "auto", border: ".5px solid #fcd34d", borderRadius: 12, padding: 20, maxWidth: 420, width: "calc(100% - 32px)" }}>
    <div style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 700, color: "#92400e", marginBottom: 8 }}>
      <i className="ti ti-alert-triangle" style={{ fontSize: 20 }} /> Racikan belum siap
    </div>
    <div style={{ fontSize: 13, color: "var(--sb)", marginBottom: 16 }}>Ada racikan yang belum siap diserahkan. Lanjutkan pembayaran?</div>
    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
      <button type="button" className="btn-def" onClick={onCancel}>Batal</button>
      <button type="button" className="btn-acc" autoFocus onClick={onConfirm}>Lanjutkan pembayaran</button>
    </div>
  </dialog>;
}
