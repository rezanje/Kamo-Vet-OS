import { catatanStrukMundur } from "@/lib/jual-tanggal-mundur";
import { printBranchHeading } from "@/components/print-branch-heading";
import { KopStruk } from "@/components/KopStruk";
import { bacaIdentitasKop } from "@/lib/cabang-identitas-server";
import { formatPosMoney } from "@/lib/pos-money";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { PrintButton, AutoPrint } from "@/components/PrintButton";
import { lineDiscount, linePromoApplied, type CartLine } from "@/lib/pos-calc";
import { labelDiskonManual, labelPromo } from "@/lib/label-potongan";
import { ClearKasirDraft } from "@/components/ClearKasirDraft";
import { KasirReceiptPaper, ReceiptHr as Hr, ReceiptRow as Row } from "@/components/KasirReceiptPaper";
import { receiptPaymentRows, saleMerchandiseTotal } from "@/lib/sale-payment-reporting";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}
const rp = formatPosMoney;

/** Satu baris struk tersimpan dalam bentuk yang dimengerti lib/pos-calc. */
type BarisTersimpan = { qty: number; harga: number; item_discount_type: string | null; item_discount_value: number | null; promo_discount?: number | null };
const barisStruk = (it: BarisTersimpan): CartLine => ({
  qty: Number(it.qty), harga: Number(it.harga),
  item_discount_type: (it.item_discount_type as "nominal" | "percent" | null) ?? null,
  item_discount_value: Number(it.item_discount_value) || 0,
  promo_discount: Number(it.promo_discount) || 0,
});

export default async function KasirStrukPage({ params, searchParams }: { params: Promise<{ saleId: string }>; searchParams: Promise<{ print?: string; draft_done?: string }> }) {
  const { saleId } = await params;
  const { print, draft_done } = await searchParams;
  const autoPrint = print === "1";
  const supabase = await createClient();

  const { data: sale } = await supabase
    .from("sales")
    .select("id, no_struk, cashier_name, cashier_id, branch_id, shift_id, subtotal, discount, total, merchant_fee_total, metode_bayar, bayar, kembali, payment_plan, payments_finalized_at, voided_at, sale_payments(method, amount, fee_percent, fee_amount), poin_earned, poin_digunakan, voucher_code, created_at, customers(name), branches(name, code)")
    .eq("id", saleId).is("channel", null).maybeSingle();
  if (!sale) notFound();
  const paymentRows = receiptPaymentRows(sale);

  const { data: items } = await supabase
    .from("sale_items")
    .select("nama, qty, satuan, harga, item_discount_type, item_discount_value, promo_discount, promos(name), sale_item_group_components(component_name, qty_per_group, unit, sort_order)")
    .eq("sale_id", saleId).order("created_at");

  const cust = one(sale.customers);
  const branch = one(sale.branches);
  // Kop = alamat/telepon cabang PENERBIT struk (branch_id tersimpan pada penjualan), bukan cabang terpilih; gagal baca = nama cabang saja.
  const identitas = await bacaIdentitasKop(supabase, sale.branch_id);
  const tgl = new Date(sale.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  // Struk bertanggal mundur: tanggal di atas = tanggal pembukuan; waktu nyata pencatatan = waktu finalisasi pembayaran.
  const catatanMundur = catatanStrukMundur(sale.created_at, (sale as { payments_finalized_at?: string | null }).payments_finalized_at);

  return (
    <>
      {sale.voided_at && <div role="status" className="p2ban">STRUK DIBATALKAN — hanya untuk riwayat</div>}
      <ClearKasirDraft
        draftContext={sale.cashier_id && sale.branch_id && sale.shift_id ? `${sale.cashier_id}:${sale.branch_id}:${sale.shift_id}` : undefined}
        checkoutKey={draft_done}
      />
      {autoPrint && <AutoPrint />}

      <div className="no-print" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, maxWidth: 560, marginLeft: "auto", marginRight: "auto" }}>
        <Link href="/kasir" className="back-btn"><i className="ti ti-arrow-left" /> Transaksi baru</Link>
        <PrintButton label="Cetak Struk" />
      </div>

      <KasirReceiptPaper>
        <KopStruk nama={printBranchHeading(branch)} alamat={identitas.alamat} telepon={identitas.telepon} />
        <Hr />
        <Row k="No" v={sale.no_struk ?? "-"} />
        <Row k="Tgl" v={tgl} />
        {catatanMundur && <Row k="Catatan" v={catatanMundur} />}
        <Row k="Kasir" v={sale.cashier_name || "Belum tercatat"} />
        <Row k="Pelanggan" v={cust?.name ?? "Umum"} />
        <Hr />
        {(items ?? []).map((it, i) => {
          // Addendum §6: struk breakdown — potongan per item tampil di bawah barisnya.
          // Potongan promo ikut dihitung: tanpa promo_discount baris yang hanya
          // kena promo tercetak tanpa potongan, lalu angkanya muncul lagi di
          // "Diskon transaksi" — pelanggan melihat total benar tapi rincian salah.
          const disc = lineDiscount(barisStruk(it));
          const promo = linePromoApplied(barisStruk(it)) > 0 ? one(it.promos as Rel<{ name: string }>) : null;
          const components = ([...((it.sale_item_group_components ?? []) as {
            component_name: string; qty_per_group: number; unit: string; sort_order: number;
          }[])]).sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
          return (
            <div key={i} style={{ marginBottom: 3 }}>
              <div>{it.nama}</div>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 4, alignItems: "start" }}>
                {/* Satuan ikut tercetak (permintaan Bu Nisa, meeting 14 Agustus):
                    "2 x 35.000" tidak memberi tahu 2 botol atau 2 dus. */}
                <span style={{ minWidth: 0 }}>{it.qty} {it.satuan || "pcs"} x {rp(it.harga)}</span><span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>{rp(it.qty * it.harga)}</span>
              </div>
              {components.map((component) => (
                <div key={`${component.sort_order}-${component.component_name}`} style={{ paddingLeft: 10, fontSize: 9.5 }}>
                  ↳ {Number(it.qty) * Number(component.qty_per_group)} {component.unit} {component.component_name}
                </div>
              ))}
              {disc > 0 && (
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10 }}>
                  <span>&nbsp;&nbsp;{promo ? labelPromo(promo.name) : labelDiskonManual(it.item_discount_type === "percent" ? Number(it.item_discount_value) : null)}</span>
                  <span>-{rp(disc)}</span>
                </div>
              )}
            </div>
          );
        })}
        <Hr />
        {(() => {
          const itemDisc = (items ?? []).reduce((a, it) => a + lineDiscount(barisStruk(it)), 0);
          const txnDisc = Math.max(0, Number(sale.discount) - itemDisc - Number(sale.poin_digunakan));
          return (
            <>
              {/* Reza 8 Nov: potongan per barang cukup di bawah barangnya; bagian bawah
                  khusus diskon transaksi. Subtotal = jumlah baris setelah potongannya. */}
              <Row k="Subtotal" v={rp(Number(sale.subtotal) - itemDisc)} />
              {txnDisc > 0 && <Row k={sale.voucher_code ? `Diskon + voucher ${sale.voucher_code}` : "Diskon transaksi"} v={`-${rp(txnDisc)}`} />}
              {!txnDisc && sale.voucher_code ? <Row k={`Voucher ${sale.voucher_code}`} v="✓" /> : null}
              {sale.poin_digunakan > 0 && <Row k="Poin dipakai" v={`-${rp(sale.poin_digunakan)}`} />}
            </>
          );
        })()}
        {Number(sale.merchant_fee_total) > 0 && <>
          <Row k="Total barang" v={rp(saleMerchandiseTotal(sale))} />
          <Row k="Fee merchant" v={rp(sale.merchant_fee_total)} />
        </>}
        <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700, fontSize: 12, marginTop: 2 }}><span>TOTAL</span><span>{rp(sale.total)}</span></div>
        <Hr />
        {paymentRows.map(row => <Row key={row.label} k={row.label} v={rp(row.amount)} />)}
        {Number(sale.kembali) > 0 && <Row k="Kembali" v={rp(sale.kembali)} />}
        {sale.poin_earned > 0 && <Row k="Poin didapat" v={`+${sale.poin_earned}`} />}
        <Hr />
        <div style={{ textAlign: "center", fontSize: 10, marginTop: 6 }}>Terima kasih 🐾<br />Barang dibeli tidak dapat dikembalikan</div>
      </KasirReceiptPaper>
    </>
  );
}
