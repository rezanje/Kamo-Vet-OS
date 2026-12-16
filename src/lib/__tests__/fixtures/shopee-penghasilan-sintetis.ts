// Pembuat berkas SINTETIS dengan tata letak yang sama dengan berkas Income Shopee nyata (diverifikasi 15 Des 2026, akun bogorpetonline):
// 5 sheet (Summary, Adjustment, Shipping Fee Discrepancy, Seller Fee, Penghasilan); di "Penghasilan": baris 1-2 = judul kelompok, baris 3 = nama kolom,
// data mulai baris 4; tiap order = 1 baris "Order" + >=1 baris "Sku" (nilai uang berulang). Nama kolom = nama kolom Shopee; SEMUA isi sel
// (nomor pesanan, nama pembeli, nominal) ADALAH PALSU — tidak ada data berkas nyata di repo.
import ExcelJS from "exceljs";

export const KOLOM_PENGHASILAN = [
  "No.", "Lihat berdasarkan", "No. Pesanan", "No. Pengajuan", "ID Produk", "Nama Produk", "Waktu Pesanan Dibuat", "Tanggal Dana Dilepaskan",
  "Metode Pelepasan Dana", "Tipe Pesanan", "Total Penghasilan", "Harga Produk", "Jumlah Pengembalian Dana ke Pembeli", "Ongkir Dibayar Pembeli",
  "Ongkos Kirim yang Dibayarkan ke Jasa Kirim", "Potongan Ongkos Kirim dari Jasa Kirim", "Gratis Ongkir dari Shopee", "Ongkos Kirim Pengembalian Barang",
  "Return to Seller Fee", "Pengembalian Biaya Kirim", "Voucher disponsor oleh Penjual", "Cashback Koin disponsori Penjual", "Diskon Produk dari Shopee",
  "Voucher co-fund disponsor oleh Penjual", "Cashback Koin Co-fund disponsori Penjual", "Biaya Administrasi", "Biaya Proses Pesanan",
  "Biaya Gratis Ongkir XTRA - Ukuran Biasa (Kategori H)", "Biaya Gratis Ongkir XTRA - Ukuran Khusus (Kategori H)", "Biaya Gratis Ongkir XTRA - Ukuran Biasa (Kategori G)",
  "Biaya Layanan Promo XTRA", "Biaya Kampanye", "Biaya Komisi AMS", "Biaya Isi Saldo Otomatis (dari Penghasilan)", "Premi", "FBS Fee", "PPh 22",
  "Username (Pembeli)", "Jumlah Dibayar Pembeli", "Metode pembayaran pembeli",
] as const;

const GRUP_1: Record<string, string> = { "No.": "Informasi Pesanan", "Total Penghasilan": "Rincian Jumlah Pelepasan Dana", "Username (Pembeli)": "Buyer Info" };
const GRUP_2: Record<string, string> = { "Total Penghasilan": "Total Penghasilan", "Harga Produk": "Subtotal Pesanan", "Ongkir Dibayar Pembeli": "Subtotal Ongkos Kirim", "Biaya Administrasi": "Biaya Platform", "PPh 22": "Pajak" };

export type OrderSintetis = {
  no: string; tanggalDana?: string | null; dana: number; harga: number; pembeli?: string;
  admin?: number; proses?: number; xtra?: number; promoXtra?: number; pph?: number; skuRows?: number;
};
export type OpsiBerkas = {
  orders: OrderSintetis[];
  /** Teks pada kolom pembeda (default "Lihat berdasarkan"); null = tanpa kolom itu. */
  kolomLihat?: string | null; labelOrder?: string; labelSku?: string;
  hanyaSku?: boolean; namaSheet?: string; angkaSebagaiTeks?: boolean;
};

export async function bangunBerkasPenghasilan(o: OpsiBerkas): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const adaLihat = o.kolomLihat !== null;
  const kolom = KOLOM_PENGHASILAN.filter(k => adaLihat || k !== "Lihat berdasarkan").map(k => (k === "Lihat berdasarkan" && o.kolomLihat ? o.kolomLihat : k));
  const asli = KOLOM_PENGHASILAN.filter(k => adaLihat || k !== "Lihat berdasarkan");

  wb.addWorksheet("Summary").addRows([["Ringkasan Penghasilan (SINTETIS)"], ["Total Penghasilan", 123]]);
  wb.addWorksheet("Adjustment").addRows([["Adjustment"], ["No. Pesanan", "Jumlah"]]);
  wb.addWorksheet("Shipping Fee Discrepancy").addRows([["Selisih ongkir"], ["No. Pesanan", "Selisih"]]);
  // Sheet pengecoh: punya "No. Pesanan" + kolom biaya, tapi TIDAK punya dana/tanggal dilepas -> tak boleh dipilih.
  const sf = wb.addWorksheet("Seller Fee");
  sf.addRow(["Rincian Biaya Penjual"]);
  sf.addRow(["No. Pesanan", "Biaya Platform", "Biaya Gratis Ongkir XTRA", "Biaya Layanan", "Biaya Promosi", "Biaya Lainnya"]);
  o.orders.forEach(x => sf.addRow([x.no, 1, 2, 3, 4, 5]));

  const ws = wb.addWorksheet(o.namaSheet ?? "Penghasilan");
  ws.addRow(asli.map(k => GRUP_1[k] ?? null));
  ws.addRow(asli.map(k => GRUP_2[k] ?? null));
  ws.addRow(kolom);
  const num = (n: number) => (o.angkaSebagaiTeks ? String(n) : n);
  let nomor = 0;
  for (const x of o.orders) {
    const biaya = { "Biaya Administrasi": -(x.admin ?? 0), "Biaya Proses Pesanan": -(x.proses ?? 0), "Biaya Gratis Ongkir XTRA - Ukuran Khusus (Kategori H)": -(x.xtra ?? 0), "Biaya Layanan Promo XTRA": -(x.promoXtra ?? 0), "PPh 22": -(x.pph ?? 0) } as Record<string, number>;
    const baris = (lihat: string) => {
      nomor++;
      return asli.map(k => {
        if (k === "No.") return nomor;
        if (k === "Lihat berdasarkan") return lihat;
        if (k === "No. Pesanan") return x.no;
        if (k === "Tanggal Dana Dilepaskan") return x.tanggalDana === undefined ? "2026-12-10" : x.tanggalDana;
        if (k === "Tipe Pesanan") return "Normal Order";
        if (k === "Total Penghasilan") return num(x.dana);
        if (k === "Harga Produk") return num(x.harga);
        if (k === "Username (Pembeli)") return x.pembeli ?? "pembeli_palsu";
        if (k in biaya) return num(biaya[k]);
        if (k === "Nama Produk") return lihat === (o.labelSku ?? "Sku") ? "Produk Palsu" : "-";
        return "0";
      });
    };
    const order = baris(o.labelOrder ?? "Order");
    if (!o.hanyaSku) ws.addRow(order);
    for (let i = 0; i < (x.skuRows ?? 1); i++) ws.addRow(baris(o.labelSku ?? "Sku"));
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
