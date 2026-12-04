import { PurchasePaymentForm, type PurchasePaymentDefaults } from "@/components/PurchasePaymentForm";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { AGING_BUCKETS, AGING_LABEL, TANPA_TANGGAL, agingFaktur, type AgingBucket, type AgingBucketFaktur } from "@/lib/aging";
import { sisaFakturablePerBaris } from "@/lib/faktur-beli";
import { loadRekeningAktif } from "@/components/PilihRekening";
import { muatCabangPembukuan } from "@/lib/cabang-pembukuan";
import { NoDok } from "@/components/NoDok";
import { hariIniWIB } from "@/lib/tanggal";
import { PurchaseCorrectionQuickRequest } from "@/components/PurchaseCorrectionQuickRequest";
import { InputTampil, LaporanBelumDitampilkan } from "@/components/GerbangLaporan";
import { laporanDiminta } from "@/lib/report-gate";
import { readCompleteList } from "@/lib/checked-list";
import { bacaFilterHutang, dalamRentang, pembayaranBerlaku, queryFilterHutang, ringkasFaktur, ringkasPembayaran } from "@/lib/hutang-pembayaran";
import { loadBranchNames, loadJournalBranches, loadPaymentAccounts } from "@/lib/payment-accounts";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const fmtDate = (s: string | null) => (s ? new Date(s + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" }) : "—");

type FakturRow = {
  id: string; no_faktur: string; no_faktur_pemasok: string | null; po_no: string | null; po_id: string | null;
  /** Kosong hanya pada faktur saldo awal yang di Accurate tidak punya tanggal ini (M05). */
  tanggal: string | null; jatuh_tempo: string | null; supplier: string; supplier_id: string | null;
  total: number; dibayar: number; retur: number; sisa: number; days: number | null; bucket: AgingBucketFaktur; saldoAwal: boolean;
  /** Cabang faktur (atau cabang PO bila faktur tanpa cabang): bawaan pilihan Cabang pembukuan. */
  branch_id: string | null;
};

type BayarRow = {
  id: string; invoice_id: string; tanggal: string; amount: number; metode: string; catatan: string | null;
  dari_uang_muka: number | null; journal_id: string | null; voided_at: string | null; reversal_of: string | null; replaces_payment_id: string | null;
  purchase_invoices: Rel<{ no_faktur: string; branch_id: string | null; suppliers: Rel<{ nama: string }> }>;
};
type Rel<T> = T | T[] | null;
const satuRel = <T,>(v: Rel<T>): T | null => (Array.isArray(v) ? (v[0] ?? null) : v);

type UangMukaSiap = { id: string; no_um: string; sisa: number };

type PoBelum = { id: string; no_po: string | null; supplier: string; tanggal: string; nilai: number; warning: string | null };

export default async function HutangPage({ searchParams }: { searchParams: Promise<{ success?: string; error?: string; replace_payment?: string; koreksi?: string; koreksi_error?: string; tampil?: string; tampilan?: string; dari?: string; sampai?: string }> }) {
  const sp = await searchParams;
  const { success, error, replace_payment, koreksi, koreksi_error } = sp;

  // A1 (meeting 12 Nov 2026): daftar hutang (seluruh faktur, PO, retur) baru dibaca setelah
  // Tampilkan ditekan. Tautan "Siapkan pembayaran pengganti" (replace_payment) dari halaman
  // faktur langsung menuju satu faktur di daftar ini, jadi ikut dianggap minta tampil.
  const siap = laporanDiminta(sp) || !!replace_payment;
  const today = hariIniWIB();
  // Rincian pembayaran pembelian: Tampilkan Semua / Sudah dibayar saja + rentang tanggal (bawaan bulan berjalan).
  // Tautan "Siapkan pembayaran pengganti" membuka satu faktur lama: tanpa tanggal di URL, jangan dipersempit ke bulan ini.
  const filter = bacaFilterHutang(sp, today);
  if (replace_payment && sp.dari === undefined && sp.sampai === undefined) { filter.dari = ""; filter.sampai = ""; }
  const dibayarSaja = filter.tampilan === "dibayar";
  const kepala = (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/keuangan" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Hutang Usaha (AP)</span>
        <BackLink href="/keuangan/hutang/pembantu" className="back-btn" style={{ marginLeft: "auto" }}>
          <i className="ti ti-book-2" /> Buku Besar Pembantu
        </BackLink>
      </div>

      <form method="get" className="crm-sec" aria-label="Filter rincian pembayaran pembelian" style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
        <InputTampil />
        <div>
          <label className="flab" htmlFor="hp-tampilan" style={{ fontSize: 10 }}>Tampilkan</label>
          <select id="hp-tampilan" className="fi" name="tampilan" defaultValue={filter.tampilan} style={{ fontSize: 11.5, width: "min(100%, 240px)" }}>
            <option value="semua">Semua faktur &amp; pembayaran</option>
            <option value="dibayar">Sudah dibayar saja</option>
          </select>
        </div>
        <div>
          <label className="flab" htmlFor="hp-dari" style={{ fontSize: 10 }}>Dari tanggal</label>
          <input id="hp-dari" className="fi" type="date" name="dari" defaultValue={filter.dari} style={{ fontSize: 11.5 }} />
        </div>
        <div>
          <label className="flab" htmlFor="hp-sampai" style={{ fontSize: 10 }}>Sampai tanggal</label>
          <input id="hp-sampai" className="fi" type="date" name="sampai" defaultValue={filter.sampai} style={{ fontSize: 11.5 }} />
        </div>
        <button type="submit" className="btn-def"><i className="ti ti-filter" /> Tampilkan</button>
        <span style={{ fontSize: 10.5, color: "var(--tm)", flexBasis: "100%" }}>
          Tanggal bayar untuk &quot;Sudah dibayar saja&quot;; tanggal faktur untuk &quot;Semua&quot;. Kosongkan kedua tanggal untuk semua periode.
        </span>
      </form>

      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success}
        </div>
      )}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      <div id="request-purchase-correction" style={{ scrollMarginTop: 90 }}>
        {koreksi === "terkirim" && <p role="status" className="p2ban" style={{ background: "#e8f5ee", color: "#15803d" }}>Permintaan koreksi tersimpan dan masuk antrean Super Admin.</p>}
        {koreksi_error && <p role="alert" className="p2ban" style={{ background: "#fef2f2", color: "#b91c1c" }}>{koreksi_error}</p>}
      </div>
    </>
  );
  if (!siap) return <>{kepala}<LaporanBelumDitampilkan pesan="Pilih tampilan dan tanggal, lalu klik Tampilkan untuk melihat umur hutang, faktur, pembayaran, dan barang yang belum difakturkan." /></>;

  const supabase = await createClient();
  const {data:{user}} = await supabase.auth.getUser();
  // P01: siapa pun yang bisa membuka faktur di sini boleh meminta koreksi; OWNER memakai kontrol koreksi langsung.
  const { data: profile } = await supabase.from("profiles").select("role,is_active").eq("id", user?.id ?? "").maybeSingle();
  const bolehMintaKoreksi = profile?.is_active === true && profile.role !== "OWNER";
  const rekening = await loadRekeningAktif(supabase);
  const cabangPembukuan = await muatCabangPembukuan(supabase, user?.id ?? "");

  // Hutang usaha (311001) lahir dari Faktur Pembelian; umur dihitung dari JATUH TEMPO (ala Accurate).
  const [{ data: invs }, { data: pos }, { data: rets }] = await Promise.all([
    supabase
      .from("purchase_invoices")
      .select("id, no_faktur, no_faktur_pemasok, tanggal, jatuh_tempo, total, po_id, supplier_id, branch_id, opening_batch_id, suppliers(nama), purchase_orders(no_po, branch_id), purchase_invoice_payments(amount)").is("voided_at", null)
      .order("jatuh_tempo").order("id"),
    supabase
      .from("purchase_orders")
      .select("id, no_po, tanggal, total, suppliers(nama), purchase_order_items(id, item_id, qty, qty_terima, harga_beli, faktor)")
      .eq("status", "Diterima"),
    supabase.from("purchase_returns").select("po_id, total").is("voided_at", null),
  ]);

  // retur pembelian per PO = pengurang hutang pemasok (dialokasikan ke faktur PO yang sama)
  const returSisa = new Map<string, number>();
  for (const r of rets ?? []) returSisa.set(r.po_id, (returSisa.get(r.po_id) ?? 0) + Number(r.total));

  const semuaFaktur: FakturRow[] = ((invs ?? []) as unknown as {
    id: string; no_faktur: string; no_faktur_pemasok: string | null; tanggal: string | null; jatuh_tempo: string | null;
    total: number; po_id: string; supplier_id: string | null; branch_id?: string | null; opening_batch_id: string | null; suppliers: { nama: string } | null;
    purchase_orders: { no_po: string | null; branch_id?: string | null } | null; purchase_invoice_payments: { amount: number }[] | null;
  }[])
    .map((v) => {
      const dibayar = (v.purchase_invoice_payments ?? []).reduce((a, p) => a + Number(p.amount), 0);
      let sisa = Math.max(0, Number(v.total) - dibayar);
      // alokasikan retur PO ke faktur ini (berurutan jatuh tempo)
      const retAvail = returSisa.get(v.po_id) ?? 0;
      const retur = Math.min(retAvail, sisa);
      if (retur > 0) returSisa.set(v.po_id, retAvail - retur);
      // Faktur ber-PPN bisa bertotal sen (mis. 3.585.410,98): bulatkan ke sen supaya
      // sisa 0,98 tidak terbaca 0,9800000004 dan bisa dilunasi persis.
      sisa = Math.round((sisa - retur) * 100) / 100;
      return {
        id: v.id, no_faktur: v.no_faktur, no_faktur_pemasok: v.no_faktur_pemasok,
        po_no: v.purchase_orders?.no_po ?? null, po_id: v.po_id ?? null,
        tanggal: v.tanggal, jatuh_tempo: v.jatuh_tempo,
        supplier: v.suppliers?.nama ?? "—", supplier_id: v.supplier_id,
        total: Number(v.total), dibayar, retur, sisa,
        ...agingFaktur(v.jatuh_tempo, today),
        saldoAwal: !!v.opening_batch_id,
        branch_id: v.branch_id ?? v.purchase_orders?.branch_id ?? null,
      };
    });
  // Daftar hutang berjalan (umur hutang, pembayaran pengganti) tetap hanya faktur yang masih punya sisa.
  const rows = semuaFaktur.filter((r) => r.sisa > 0);

  let replacement: (PurchasePaymentDefaults & { invoice_id: string }) | undefined;
  if (replace_payment) {
    const [{ data: profile }, { data: source }, { data: existingReplacement, error: replacementReadError }] = await Promise.all([
      supabase.from("profiles").select("role,is_active").eq("id", user?.id ?? "").maybeSingle(),
      supabase.from("purchase_invoice_payments").select("id,invoice_id,tanggal,amount,metode,advance_id,voided_at,reversal_of,payment_order_id").eq("id", replace_payment).maybeSingle(),
      supabase.from("purchase_invoice_payments").select("id").eq("replaces_payment_id", replace_payment).maybeSingle(),
    ]);
    if (!replacementReadError && !existingReplacement && profile?.role === "OWNER" && profile.is_active && source?.voided_at && !source.reversal_of && !source.payment_order_id
      && rows.some(row => row.id === source.invoice_id) && ["Transfer", "Tunai", "Debit"].includes(source.metode)) {
      replacement = { id: source.id, invoice_id: source.invoice_id, tanggal: source.tanggal, amount: Number(source.amount), metode: source.metode, advance_id: source.advance_id };
    }
  }

  // Uang muka aktif per pemasok — ditawarkan di form bayar supaya DP yang sudah
  // dikeluarkan tidak terlupa dan dibayar dua kali.
  const { data: umData } = await supabase
    .from("purchase_advances").select("id, no_um, supplier_id, jumlah, terpakai").eq("status", "aktif");
  const umPerSupplier = new Map<string, UangMukaSiap[]>();
  for (const u of (umData ?? []) as { id: string; no_um: string; supplier_id: string | null; jumlah: number; terpakai: number }[]) {
    const sisa = Number(u.jumlah) - Number(u.terpakai);
    if (!u.supplier_id || sisa <= 0) continue;
    const arr = umPerSupplier.get(u.supplier_id) ?? [];
    arr.push({ id: u.id, no_um: u.no_um, sisa });
    umPerSupplier.set(u.supplier_id, arr);
  }

  // Pembayaran yang masih berlaku pada rentang tanggal bayar (dibaca lengkap + diverifikasi jumlahnya).
  // Gagal baca tidak menjatuhkan halaman: total diganti pesan, bukan angka sebagian.
  let pembayaran: BayarRow[] = [];
  let pembayaranGagal = false;
  try {
    pembayaran = (await readCompleteList<BayarRow>((from, to) => {
      const q = supabase.from("purchase_invoice_payments")
        .select("id, invoice_id, tanggal, amount, metode, catatan, dari_uang_muka, journal_id, voided_at, reversal_of, replaces_payment_id, purchase_invoices(no_faktur, branch_id, suppliers(nama))", { count: "exact" })
        .is("voided_at", null).is("reversal_of", null);
      return (filter.dari ? (filter.sampai ? q.gte("tanggal", filter.dari).lte("tanggal", filter.sampai) : q.gte("tanggal", filter.dari)) : filter.sampai ? q.lte("tanggal", filter.sampai) : q)
        .order("tanggal", { ascending: false }).order("id").range(from, to);
    }, "Pembayaran pembelian", { maxRows: null }))
      .filter((p) => pembayaranBerlaku(p) && dalamRentang(p.tanggal, filter.dari, filter.sampai));
  } catch { pembayaranGagal = true; }
  const ringkasBayar = ringkasPembayaran(pembayaran, filter.dari, filter.sampai);
  const daftarFaktur = semuaFaktur.filter((r) => dalamRentang(r.tanggal, filter.dari, filter.sampai));
  const ringkasDaftar = ringkasFaktur(daftarFaktur);
  const diLuarRentang = rows.filter((r) => !dalamRentang(r.tanggal, filter.dari, filter.sampai));
  const sisaDiLuarRentang = ringkasFaktur(diLuarRentang).sisa;
  const fakturById = new Map(semuaFaktur.map((r) => [r.id, r]));
  // Rekening, cabang pembukuan, dan nama cabang hanya dibaca untuk tampilan pembayaran.
  const jurnalIds = dibayarSaja && !pembayaranGagal ? pembayaran.map((p) => p.journal_id).filter((j): j is string => !!j) : [];
  const [rekeningBayar, cabangJurnal, namaCabang] = dibayarSaja && !pembayaranGagal
    ? await Promise.all([loadPaymentAccounts(supabase, jurnalIds), loadJournalBranches(supabase, jurnalIds), loadBranchNames(supabase)])
    : [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  const labelRentang = filter.dari || filter.sampai
    ? `${filter.dari ? fmtDate(filter.dari) : "awal"} – ${filter.sampai ? fmtDate(filter.sampai) : "sekarang"}`
    : "semua periode";

  const totalSisa = rows.reduce((a, r) => a + r.sisa, 0);
  const perBucket = Object.fromEntries(
    AGING_BUCKETS.map((b) => [b, rows.filter((r) => r.bucket === b).reduce((a, r) => a + r.sisa, 0)]),
  ) as Record<AgingBucket, number>;
  // Faktur saldo awal tanpa jatuh tempo: ikut total hutang, tapi tidak dimasukkan ke kelompok umur mana pun.
  const tanpaJatuhTempo = rows.filter((r) => r.bucket === TANPA_TANGGAL);
  const sisaTanpaJatuhTempo = tanpaJatuhTempo.reduce((a, r) => a + r.sisa, 0);

  // PO Diterima yang belum difakturkan penuh (saldo 311003 berjalan, nilai ~ sisa qty x harga PO)
  const invoicedByPo = new Map<string, { po_item_id: string | null; item_id: string | null; qty: number; faktor: number | null }[]>();
  let invoiceLineReadFailed = false;
  {
    const { data: invItems, error: invoiceLineReadError } = await supabase
      .from("purchase_invoices").select("po_id, purchase_invoice_items(po_item_id, item_id, qty, faktor)").is("voided_at", null);
    invoiceLineReadFailed = !!invoiceLineReadError;
    for (const d of (invItems ?? []) as unknown as {
      po_id: string | null;
      purchase_invoice_items: { po_item_id: string | null; item_id: string | null; qty: number; faktor: number | null }[] | null;
    }[]) {
      if (!d.po_id) continue;
      const lines = invoicedByPo.get(d.po_id) ?? [];
      lines.push(...(d.purchase_invoice_items ?? []));
      invoicedByPo.set(d.po_id, lines);
    }
  }
  const belumFaktur: PoBelum[] = ((pos ?? []) as unknown as {
    id: string; no_po: string | null; tanggal: string; total: number; suppliers: { nama: string } | null;
    purchase_order_items: { id: string; item_id: string | null; qty: number; qty_terima: number | null; harga_beli: number; faktor: number | null }[] | null;
  }[])
    .map((p) => {
      const poRows = (p.purchase_order_items ?? []).map((r) => ({
        id: r.id, item_id: r.item_id, diterima: Number(r.qty_terima ?? r.qty), faktor: Number(r.faktor),
      }));
      const remaining = sisaFakturablePerBaris(poRows, invoicedByPo.get(p.id) ?? []);
      const warning = invoiceLineReadFailed
        ? "Faktur terdahulu tidak dapat dimuat; nilai sisa belum bisa dihitung."
        : remaining.invalidLinkedLines || remaining.invalidPoItemIds.length > 0
        ? "Tautan baris atau faktor satuan tidak valid."
        : remaining.legacyAmbiguousItemIds.length > 0
          ? "Faktur lama tidak dapat dipetakan ke baris PO karena SKU muncul lebih dari sekali."
          : null;
      const nilai = warning ? 0 : (p.purchase_order_items ?? []).reduce((sum, r) => {
        if (!r.item_id) return sum;
        return sum + (remaining.sisaPerBaris[r.id] ?? 0) * (Number(r.harga_beli) || 0);
      }, 0);
      return { id: p.id, no_po: p.no_po, supplier: p.suppliers?.nama ?? "—", tanggal: p.tanggal, nilai, warning };
    })
    .filter((p) => p.nilai > 0 || !!p.warning);
  const totalBelumFaktur = belumFaktur.reduce((a, p) => a + p.nilai, 0);
  const poPerluTinjau = belumFaktur.filter((p) => p.warning).length;

  return (
    <>
      {kepala}
      {replace_payment && !replacement && <div role="alert" className="p2ban">Pembayaran pengganti tidak tersedia. Periksa riwayat dan sisa hutang terbaru.</div>}
      {filter.ditukar && <div role="status" className="p2ban">Tanggal &quot;dari&quot; lebih besar dari &quot;sampai&quot;, jadi keduanya ditukar.</div>}
      <div className="crm-sec" data-ringkasan-pembayaran>
        <SecHeader num="•" title={`RINGKASAN PERIODE · ${labelRentang}`} desc="Pembayaran pembelian yang berlaku (yang dibatalkan/dibalik tidak dihitung), menurut tanggal bayar." />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8 }}>
          <div style={{ padding: "10px 12px", borderRadius: 8, background: "#e8f5ee", border: ".5px solid #86efac" }}>
            <div style={{ fontSize: 9.5, color: "#15803d", fontWeight: 700 }}>TOTAL DIBAYAR PADA PERIODE</div>
            <div style={{ fontSize: 15, fontWeight: 800, marginTop: 2, color: "#15803d" }}>{pembayaranGagal ? "Belum dapat dimuat" : rp(ringkasBayar.total)}</div>
            {!pembayaranGagal && <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>{ringkasBayar.jumlah} pembayaran{ringkasBayar.dariUangMuka > 0 ? ` · termasuk ${rp(ringkasBayar.dariUangMuka)} dari uang muka` : ""}</div>}
          </div>
          {!dibayarSaja && (
            <>
              <div style={{ padding: "10px 12px", borderRadius: 8, border: ".5px solid var(--bd)" }}>
                <div style={{ fontSize: 9.5, color: "var(--tm)" }}>Total faktur pada periode</div>
                <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>{rp(ringkasDaftar.total)}</div>
                <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>{ringkasDaftar.jumlah} faktur · {ringkasDaftar.lunas} lunas</div>
              </div>
              <div style={{ padding: "10px 12px", borderRadius: 8, background: "#fef2f2", border: ".5px solid #fca5a5" }}>
                <div style={{ fontSize: 9.5, color: "#b91c1c", fontWeight: 700 }}>Sisa hutang faktur periode</div>
                <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2, color: "#dc2626" }}>{rp(ringkasDaftar.sisa)}</div>
              </div>
            </>
          )}
        </div>
        {pembayaranGagal && <p role="alert" className="p2ban" style={{ marginTop: 8 }}>Pembayaran belum dapat dimuat lengkap, jadi total tidak ditampilkan. Muat ulang halaman.</p>}
        {!dibayarSaja && diLuarRentang.length > 0 && (
          <p style={{ fontSize: 10.5, color: "#92400e", marginTop: 8 }}>
            Ada {diLuarRentang.length} faktur belum lunas di luar periode ini (sisa {rp(sisaDiLuarRentang)}), tidak ikut daftar di bawah.{" "}
            <Link href={`/keuangan/hutang?${queryFilterHutang({ tampilan: "semua", dari: "", sampai: "" })}`} style={{ color: "#2563eb" }}>Tampilkan semua periode</Link>
          </p>
        )}
      </div>

      {dibayarSaja && (
        <div className="crm-sec">
          <SecHeader num="01" title="RINCIAN PEMBAYARAN PEMBELIAN" desc={`Pembayaran faktur pemasok yang sudah dilakukan, ${labelRentang}. Urut tanggal bayar terbaru.`} />
          {!pembayaranGagal && (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl" style={{ minWidth: 980 }}>
                <thead>
                  <tr>
                    <th>Tanggal Bayar</th>
                    <th>Faktur</th>
                    <th>Pemasok</th>
                    <th>Cabang</th>
                    <th>Rekening Pembayaran</th>
                    <th>Metode · Keterangan</th>
                    <th style={{ textAlign: "right" }}>Jumlah Dibayar</th>
                    <th>Status Faktur</th>
                  </tr>
                </thead>
                <tbody>
                  {pembayaran.map((p) => {
                    const inv = satuRel(p.purchase_invoices);
                    const f = fakturById.get(p.invoice_id);
                    const cabangId = (p.journal_id ? cabangJurnal.get(p.journal_id) : undefined) ?? inv?.branch_id ?? f?.branch_id ?? null;
                    return (
                      <tr key={p.id}>
                        <td style={{ fontSize: 11 }}>{fmtDate(p.tanggal)}</td>
                        <td style={{ fontWeight: 500, fontSize: 11.5 }}>
                          <Link href={`/pembelian/faktur/${p.invoice_id}`} style={{ color: "#2563eb", textDecoration: "none" }}>{inv?.no_faktur ?? f?.no_faktur ?? "Lihat faktur"}</Link>
                        </td>
                        <td style={{ fontSize: 11.5 }}>{satuRel(inv?.suppliers ?? null)?.nama ?? f?.supplier ?? "—"}</td>
                        <td style={{ fontSize: 11 }}>{cabangId ? (namaCabang.get(cabangId) ?? "—") : "—"}</td>
                        <td style={{ fontSize: 11 }}>{(p.journal_id ? rekeningBayar.get(p.journal_id) : undefined) ?? "—"}</td>
                        <td style={{ fontSize: 11 }}>
                          {p.metode}{Number(p.dari_uang_muka ?? 0) > 0 && <span className="bge b" style={{ marginLeft: 4 }}>Uang muka {rp(Number(p.dari_uang_muka))}</span>}
                          {p.replaces_payment_id && <span className="bge o" style={{ marginLeft: 4 }}>Pengganti</span>}
                          {p.catatan && <div style={{ fontSize: 9.5, color: "var(--td)" }}>{p.catatan}</div>}
                        </td>
                        <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 600 }}>{rp(Number(p.amount))}</td>
                        <td style={{ fontSize: 11 }}>{f ? (f.sisa > 0 ? <span className="bge o">Sisa {rp(f.sisa)}</span> : <span className="bge g">Lunas</span>) : "—"}</td>
                      </tr>
                    );
                  })}
                  {pembayaran.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                        Belum ada pembayaran pembelian pada periode ini.
                      </td>
                    </tr>
                  )}
                </tbody>
                {pembayaran.length > 0 && (
                  <tfoot>
                    <tr>
                      <td colSpan={6} style={{ fontWeight: 700, fontSize: 11.5 }}>Total dibayar · {ringkasBayar.jumlah} pembayaran</td>
                      <td style={{ textAlign: "right", fontWeight: 800, fontSize: 12 }}>{rp(ringkasBayar.total)}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      )}

      {!dibayarSaja && <>
      <div className="crm-sec">
        <SecHeader num="01" title="UMUR HUTANG (AP AGING)" desc="Faktur pembelian belum lunas, dikelompokkan menurut umur JATUH TEMPO (pola Accurate)." />
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${AGING_BUCKETS.length + (tanpaJatuhTempo.length ? 2 : 1)}, 1fr)`, gap: 8 }}>
          {AGING_BUCKETS.map((b) => (
            <div key={b} style={{ padding: "10px 12px", borderRadius: 8, border: ".5px solid var(--bd)" }}>
              <div style={{ fontSize: 9.5, color: "var(--tm)" }}>{AGING_LABEL[b]}</div>
              <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2 }}>{rp(perBucket[b])}</div>
            </div>
          ))}
          {tanpaJatuhTempo.length > 0 && (
            <div style={{ padding: "10px 12px", borderRadius: 8, border: ".5px dashed var(--bd)", background: "#f3f4f6" }}
              title="Faktur saldo awal yang di Accurate tidak punya jatuh tempo. Umurnya belum dihitung sampai ada keputusan aturan.">
              <div style={{ fontSize: 9.5, color: "var(--tm)" }}>Tanpa jatuh tempo · {tanpaJatuhTempo.length} faktur</div>
              <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2 }}>{rp(sisaTanpaJatuhTempo)}</div>
            </div>
          )}
          <div style={{ padding: "10px 12px", borderRadius: 8, background: "#fef2f2", border: ".5px solid #fca5a5" }}>
            <div style={{ fontSize: 9.5, color: "#b91c1c", fontWeight: 700 }}>TOTAL HUTANG</div>
            <div style={{ fontSize: 13, fontWeight: 800, marginTop: 2, color: "#dc2626" }}>{rp(totalSisa)}</div>
          </div>
        </div>
      </div>

      <div className="crm-sec">
        <SecHeader num="02" title="DAFTAR FAKTUR & PEMBAYARAN" desc={`Bayar hutang per faktur pemasok — jurnal hutang & kas otomatis. Faktur bertanggal ${labelRentang}, termasuk yang sudah lunas.`} />
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 900 }}>
            <thead>
              <tr>
                <th>Faktur</th>
                <th>Tanggal</th>
                <th>PO</th>
                <th>Pemasok</th>
                <th>Jatuh Tempo</th>
                <th style={{ textAlign: "right" }}>Total</th>
                <th style={{ textAlign: "right" }}>Dibayar+Retur</th>
                <th style={{ textAlign: "right" }}>Sisa</th>
                <th>Umur</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {daftarFaktur.map((r) => (
                <tr key={r.id}>
                  {/* Nomor faktur & PO bisa diklik ke dokumen pembelian aslinya
                      (permintaan Bu Nisa, meeting 14 Agustus). */}
                  <td style={{ fontWeight: 500, fontSize: 11.5 }}>
                    <NoDok nomor={r.no_faktur} />
                    {r.no_faktur_pemasok && <div style={{ fontSize: 9.5, color: "var(--td)" }}>{r.no_faktur_pemasok}</div>}
                  </td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.tanggal ? fmtDate(r.tanggal) : "Tidak ada"}</td>
                  <td style={{ fontSize: 11 }}>
                    {r.po_id
                      ? <Link href={`/pembelian/${r.po_id}`} style={{ color: "#2563eb", textDecoration: "none" }}>{r.po_no ?? "Lihat PO"}</Link>
                      : r.saldoAwal ? <span className="bge b">Saldo awal</span> : (r.po_no ?? "—")}
                  </td>
                  <td style={{ fontSize: 11.5 }}>{r.supplier}</td>
                  <td style={{ fontSize: 11, color: (r.days ?? 0) > 0 ? "#b91c1c" : "var(--tm)", fontWeight: (r.days ?? 0) > 0 ? 700 : 400 }}>
                    {r.jatuh_tempo ? fmtDate(r.jatuh_tempo) : "Tidak ada"}
                  </td>
                  <td style={{ textAlign: "right", fontSize: 11 }}>{rp(r.total)}</td>
                  <td style={{ textAlign: "right", fontSize: 11, color: "var(--tm)" }}>{rp(r.dibayar + r.retur)}</td>
                  <td style={{ textAlign: "right", fontSize: 11, fontWeight: 600 }}>{rp(r.sisa)}</td>
                  <td>{r.sisa <= 0 ? <span className="bge g">Lunas</span> : r.bucket === TANPA_TANGGAL
                    ? <span className="bge x">Tanpa jatuh tempo</span>
                    : <span className={`bge ${r.bucket === "current" ? "g" : r.bucket === "d1_30" ? "o" : "r"}`}>{AGING_LABEL[r.bucket]}</span>}</td>
                  <td>
                    {r.sisa > 0 && <details open={replacement?.invoice_id === r.id}>
                      <summary className="btn-acc" style={{ padding: "4px 10px", fontSize: 10.5, cursor: "pointer", listStyle: "none", display: "inline-block" }}>
                        Bayar
                      </summary>
                      <PurchasePaymentForm userId={user?.id ?? ""} invoiceId={r.id} remaining={r.sisa} today={today} accounts={rekening} branches={cabangPembukuan} invoiceBranchId={r.branch_id}
                        advances={umPerSupplier.get(r.supplier_id ?? "") ?? []} replacement={replacement?.invoice_id === r.id ? replacement : undefined} />
                    </details>}
                    {bolehMintaKoreksi && <PurchaseCorrectionQuickRequest kind="purchase_invoice" sourceId={r.id} label={r.no_faktur}
                      back="/keuangan/hutang" requestKey={crypto.randomUUID()} />}
                  </td>
                </tr>
              ))}
              {daftarFaktur.length === 0 && (
                <tr>
                  <td colSpan={10} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                    {rows.length === 0 ? "Tidak ada faktur dengan hutang berjalan. 🎉" : "Tidak ada faktur pada periode ini."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="crm-sec">
        <SecHeader
          num="03"
          title="BARANG DITERIMA BELUM DIFAKTURKAN"
          desc={`Saldo akun 311003 berjalan — PO Diterima yang belum dibuatkan faktur pemasok. Total terhitung ± ${rp(totalBelumFaktur)}.${poPerluTinjau ? ` ${poPerluTinjau} PO lama perlu ditinjau karena satuan/baris faktur tidak dapat dipetakan.` : ""}`}
          action={
            <Link href="/pembelian/faktur/baru" className="btn-def" style={{ textDecoration: "none", fontSize: 10.5 }}>
              + Buat faktur
            </Link>
          }
        />
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 560 }}>
            <thead>
              <tr><th>No. PO</th><th>Tanggal</th><th>Pemasok</th><th style={{ textAlign: "right" }}>Nilai Belum Difakturkan</th></tr>
            </thead>
            <tbody>
              {belumFaktur.map((p) => (
                <tr key={p.id}>
                  <td style={{ fontSize: 11.5, fontWeight: 500 }}>
                    <Link href={`/pembelian/${p.id}`} style={{ color: "#2563eb", textDecoration: "none" }}>
                      {p.no_po ?? "Lihat PO"}
                    </Link>
                  </td>
                  <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDate(p.tanggal)}</td>
                  <td style={{ fontSize: 11.5 }}>{p.supplier}</td>
                  <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 600, color: p.warning ? "#92400e" : undefined }}>
                    {p.warning ? "Perlu tinjauan" : rp(p.nilai)}
                  </td>
                </tr>
              ))}
              {belumFaktur.length === 0 && (
                <tr>
                  <td colSpan={4} style={{ textAlign: "center", color: "var(--td)", padding: "16px 0", fontSize: 11 }}>
                    Semua PO Diterima sudah difakturkan.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      </>}
    </>
  );
}
