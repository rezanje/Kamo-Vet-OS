import { NumberInput } from "@/components/NumberInput";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { bolehTransaksiKas } from "@/lib/master-guard";
import { SubmitButton } from "@/components/SubmitButton";
import { LampiranPicker } from "@/components/LampiranPicker";
import { hariIniWIB } from "@/lib/tanggal";
import { akunLawanTerlarang, periodeKas, type JenisKas } from "@/lib/kas-entry";
import { simpanKasEntry } from "./actions";
import { KasCorrectionForm, KasVoidForm } from "./KasCorrectionForm";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import { PilihAkunCari } from "@/components/PilihAkunCari";
import { muatJejakMundurSejak } from "@/lib/expense-jejak";
import { LencanaMundur } from "@/components/pengeluaran/LencanaMundur";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

type Baris = {
  id: string; no_bukti: string; tanggal: string; jumlah: number; lawan_code: string; account_id: string; revision: number; branch_id: string | null;
  keterangan: string | null; voided_at: string | null;
  rekening: Rel<{ nama: string }>; branches: Rel<{ name: string }>;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CASH_SELECT = "id, no_bukti, tanggal, jumlah, lawan_code, account_id, revision, branch_id, keterangan, voided_at, rekening:account_id(nama), branches(name)";

// Riwayat dimuat per halaman sampai habis — jangan dipotong N baris terbaru lagi
// (dulu limit 50: tanggal 1–18 Nov hilang dari Kas Keluar, laporan 26 Nov 2026).
const HALAMAN = 1000;
const BATAS_BARIS = 10000;
type Hasil = { data: unknown[] | null; error: unknown };
async function ambilSemua(halaman: (awal: number, akhir: number) => PromiseLike<Hasil>): Promise<{ rows: unknown[]; terpotong: boolean }> {
  const rows: unknown[] = [];
  for (let awal = 0; awal < BATAS_BARIS; awal += HALAMAN) {
    const { data, error } = await halaman(awal, awal + HALAMAN - 1);
    if (error) throw new Error("Riwayat kas belum dapat dibaca.");
    rows.push(...(data ?? []));
    if (!data || data.length < HALAMAN) return { rows, terpotong: false };
  }
  return { rows, terpotong: true };
}

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");
const fmtTgl = (d: string) =>
  new Date(d).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

// Akun lawan yang masuk akal per jenis: kas keluar biasanya beban, kas masuk
// biasanya pendapatan/ekuitas. Tipe lain tetap boleh — cuma diurutkan belakangan.
const URUTAN: Record<JenisKas, string[]> = {
  Keluar: ["BEBAN", "ASET", "LIABILITAS", "EKUITAS", "PENDAPATAN"],
  Masuk: ["PENDAPATAN", "EKUITAS", "LIABILITAS", "ASET", "BEBAN"],
};

export async function KasEntryScreen({
  jenis, searchParams,
}: {
  jenis: JenisKas;
  searchParams: Promise<{
    error?: string; success?: string;
    cari?: string; cabang?: string; akun?: string; urut?: string; entry?: string; bukti?: string;
    dari?: string; sampai?: string;
  }>;
}) {
  const sp = await searchParams;
  const { error, success, cari = "", cabang = "", akun = "", urut = "tanggal", entry = "", bukti = "" } = sp;
  const periode = periodeKas(sp.dari, sp.sampai, hariIniWIB());
  const supabase = await createClient();
  const keluar = jenis === "Keluar";
  // Semua bacaan yang tidak saling bergantung dijalankan bersamaan (dulu berurutan satu per
  // satu — salah satu penyebab layar Kas Keluar lambat, 3 Des 2026).
  const [boleh, { data: { user } }] = await Promise.all([bolehTransaksiKas(), supabase.auth.getUser()]);
  const [{ data: profile }, { data: rekData }, { data: coaData }, { data: branches }, kasDimuat, bebanDimuat, jejakMundur] = await Promise.all([
    user ? supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("cash_accounts").select("id, nama, coa_code, branch_id").eq("is_active", true).order("nama"),
    supabase.from("coa_accounts").select("code, name, type, is_header").eq("is_active", true).order("code"),
    supabase.from("branches").select("id, name").eq("is_active", true).order("name"),
    ambilSemua((awal, akhir) => supabase
      .from("cash_entries")
      .select(CASH_SELECT)
      .eq("jenis", jenis)
      .gte("tanggal", periode.dari).lte("tanggal", periode.sampai)
      .order("tanggal", { ascending: false }).order("created_at", { ascending: false }).order("id")
      .range(awal, akhir)),
    // Pengeluaran kasir cabang tercatat di tabel beban, bukan di kas entries. Sejak
    // menu "Pencatatan Beban" dihapus (menu kembar, keputusan meeting 14 Agustus),
    // riwayatnya digabung ke sini supaya kantor tetap melihat semua uang keluar
    // dalam satu layar.
    keluar
      ? ambilSemua((awal, akhir) => supabase
          .from("expenses")
          .select("id, tanggal, kategori, deskripsi, jumlah, metode_bayar, voided_at, branches(name)")
          .gte("tanggal", periode.dari).lte("tanggal", periode.sampai)
          .order("tanggal", { ascending: false }).order("id")
          .range(awal, akhir))
      : Promise.resolve({ rows: [] as unknown[], terpotong: false }),
    // Penanda "Mundur" untuk pengeluaran kasir bertanggal mundur (galat baca hanya menghilangkan lencana).
    keluar ? muatJejakMundurSejak(supabase, periode.dari) : Promise.resolve(new Map()),
  ]);
  const p = profile as { role: string; is_active: boolean } | null;
  // Edit/koreksi: OWNER/ADMIN/FINANCE aktif (keputusan 12 Nov 2026).
  const bolehEdit = p?.is_active === true && ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"].includes(p.role);

  const rekening = (rekData ?? []) as { id: string; nama: string; coa_code: string; branch_id: string | null }[];
  let cashRows = kasDimuat.rows as unknown as Baris[];
  const byId = UUID.test(entry);
  const byProof = !byId && new RegExp(`^${jenis === "Masuk" ? "KM" : "KK"}[.\\-/][A-Za-z0-9.\\-/]*\\d{3,}$`).test(bukti);
  if ((byId || byProof) && !cashRows.some((row) => byId ? row.id === entry : row.no_bukti === bukti)) {
    const query = supabase.from("cash_entries").select(CASH_SELECT).eq("jenis", jenis);
    const selected = await (byId ? query.eq("id", entry) : query.eq("no_bukti", bukti)).maybeSingle();
    if (selected.error) throw new Error("Bukti kas terpilih belum dapat dibaca.");
    if (selected.data) cashRows = [selected.data as unknown as Baris, ...cashRows];
  }

  const bebanRows = bebanDimuat.rows;
  const terpotong = kasDimuat.terpotong || bebanDimuat.terpotong;

  type BebanRow = {
    id: string; tanggal: string; kategori: string | null; deskripsi: string | null;
    jumlah: number; metode_bayar: string | null; voided_at: string | null; branches: Rel<{ name: string }>;
  };

  type BarisGabung = {
    key: string; no: string; tanggal: string; rekening: string; akun: string;
    keterangan: string | null; jumlah: number; cabang: string;
    dibatalkan: boolean; asal: "kas" | "beban"; id: string; accountId: string; lawanCode: string; revision: number; branchId: string | null;
  };

  // Rekening kas/bank dikeluarkan dari pilihan akun lawan — pindah antar rekening
  // punya menunya sendiri (Transfer Bank).
  const terlarang = akunLawanTerlarang(rekening.map((r) => r.coa_code));
  const semuaAkun = (coaData ?? []) as { code: string; name: string; type: string; is_header: boolean }[];
  // Akun induk (mis. 730000 Beban Marketing) cuma penjumlah rinciannya — tidak bisa
  // dijurnal, jadi tidak ditawarkan. Pilih akun rinciannya (730001, 730002, ...).
  const coa = semuaAkun
    .filter((a) => !terlarang.has(a.code) && !a.is_header)
    .map(({ code, name, type }) => ({ code, name, type }))
    .sort((a, b) => {
      const ia = URUTAN[jenis].indexOf(a.type);
      const ib = URUTAN[jenis].indexOf(b.type);
      return ia === ib ? a.code.localeCompare(b.code) : ia - ib;
    });
  const namaAkun = new Map(semuaAkun.map((a) => [a.code, a.name]));

  const dariKas: BarisGabung[] = cashRows.map((t) => ({
    key: `kas-${t.id}`, id: t.id, no: t.no_bukti, tanggal: t.tanggal,
    rekening: one(t.rekening)?.nama ?? "—",
    akun: `${t.lawan_code} — ${namaAkun.get(t.lawan_code) ?? "—"}`,
    keterangan: t.keterangan, jumlah: Number(t.jumlah),
    cabang: one(t.branches)?.name ?? "Pusat",
    dibatalkan: !!t.voided_at, asal: "kas", accountId: t.account_id, lawanCode: t.lawan_code, revision: t.revision, branchId: t.branch_id ?? null,
  }));

  const dariBeban: BarisGabung[] = ((bebanRows ?? []) as unknown as BebanRow[]).map((b) => ({
    key: `beban-${b.id}`, id: b.id, no: "—", tanggal: b.tanggal,
    rekening: b.metode_bayar === "Tunai" ? "Kas (tunai)" : "Bank (transfer)",
    akun: b.kategori ?? "Beban lain",
    keterangan: b.deskripsi, jumlah: Number(b.jumlah),
    cabang: one(b.branches)?.name ?? "Pusat",
    dibatalkan: !!b.voided_at, asal: "beban", accountId: "", lawanCode: "", revision: 0, branchId: null,
  }));

  const q = cari.trim().toLowerCase();
  const daftar = [...dariKas, ...dariBeban]
    .filter((t) => (!cabang || t.cabang === cabang))
    .filter((t) => (!akun || t.akun === akun))
    .filter((t) => !q ||
      t.no.toLowerCase().includes(q) ||
      t.akun.toLowerCase().includes(q) ||
      (t.keterangan ?? "").toLowerCase().includes(q))
    .sort((a, b) => urut === "nominal"
      ? b.jumlah - a.jumlah
      : b.tanggal.localeCompare(a.tanggal));

  const daftarAkun = [...new Set([...dariKas, ...dariBeban].map((t) => t.akun))].sort();
  const totalTampil = daftar.filter((t) => !t.dibatalkan).reduce((a, t) => a + t.jumlah, 0);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 10, flexWrap: "wrap" }}>
        <Link href="/kas-bank" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <div style={{
          width: 44, height: 44, borderRadius: 11, flexShrink: 0,
          background: keluar ? "#fef2f2" : "#e8f5ee",
          display: "flex", alignItems: "center", justifyContent: "center",
        }}>
          <i className={`ti ${keluar ? "ti-cash-off" : "ti-cash-banknote"}`}
            style={{ fontSize: 22, color: keluar ? "#b91c1c" : "#16a34a" }} />
        </div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>
            KAS {keluar ? "KELUAR" : "MASUK"}
          </div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>
            {keluar
              ? "Kas kecil (petty cash) & pengeluaran tanpa faktur — galon, parkir, ongkir, dsb"
              : "Uang masuk tanpa faktur — isi ulang kas kecil, setoran modal, pendapatan lain"}
          </div>
        </div>
      </div>

      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}
      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success === "batal" ? "Transaksi dibatalkan." : "Transaksi tersimpan."}
        </div>
      )}
      <div className="p2ban">
        <i className="ti ti-info-circle" /> Pelunasan hutang pemasok / piutang pelanggan tidak lewat sini —
        pakai menu{" "}
        <Link href="/keuangan/hutang" style={{ color: "#2563eb" }}>Pembayaran Hutang</Link> atau{" "}
        <Link href="/keuangan/piutang" style={{ color: "#2563eb" }}>Penerimaan Piutang</Link> supaya sisa tagihannya ikut berkurang.
      </div>
      {!boleh && <div className="p2ban"><i className="ti ti-info-circle" /> Hanya OWNER/ADMIN/FINANCE yang bisa mencatat kas masuk/keluar.</div>}
      {rekening.length === 0 && (
        <div className="p2ban">
          <i className="ti ti-info-circle" /> Belum ada rekening aktif. Tambah di{" "}
          <Link href="/kas-bank/rekening" style={{ color: "#2563eb" }}>Daftar Rekening</Link>.
        </div>
      )}

      {boleh && rekening.length > 0 && (
        <TransactionForm userId={user?.id ?? ""} scope={`cash-create-${jenis}`} action={simpanKasEntry} className="crm-sec" style={{ marginBottom: 14 }}>
          <input type="hidden" name="jenis" value={jenis} />
          <div className="frow">
            <div>
              <label className="flab">Tanggal *</label>
              <input className="fi" type="date" name="tanggal" defaultValue={hariIniWIB()} required />
            </div>
            <div>
              <label className="flab">Cabang</label>
              <select className="fi" name="branch_id" defaultValue="">
                <option value="">— Pusat / tanpa cabang —</option>
                {(branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div className="frow" style={{ marginTop: 10 }}>
            <div>
              <label className="flab">{keluar ? "Dibayar dari rekening *" : "Masuk ke rekening *"}</label>
              <select className="fi" name="account_id" defaultValue="" required>
                <option value="">— pilih —</option>
                {/* Saldo sengaja tidak ditempel di pilihan rekening (permintaan klinik, 12 Nov). */}
                {rekening.map((r) => <option key={r.id} value={r.id}>{r.nama}</option>)}
              </select>
            </div>
            <div>
              <label className="flab">{keluar ? "Untuk akun (beban) *" : "Dari akun *"}</label>
              {/* Bisa diketik/dicari (permintaan klinik 12 Nov) — daftar akun terlalu panjang untuk di-scroll. */}
              <PilihAkunCari name="lawan_code" akun={coa} required ariaLabel={keluar ? "Untuk akun (beban)" : "Dari akun"} />
            </div>
          </div>
          <div className="frow" style={{ marginTop: 10 }}>
            <div>
              <label className="flab">Jumlah *</label>
              <NumberInput className="fi" type="number" name="jumlah" min={1} step="any" required />
            </div>
            <div>
              <label className="flab">Keterangan</label>
              <input className="fi" name="keterangan" placeholder={keluar ? "mis. beli galon 2 buah" : "mis. isi ulang kas kecil"} />
            </div>
          </div>
          <div style={{ marginTop: 10 }}>
            <label className="flab">Lampiran bukti {keluar ? "*" : "(opsional)"}</label>
            <LampiranPicker folder="pengeluaran" wajib={keluar} />
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
            <SubmitButton className="btn-acc" icon="ti-device-floppy" pendingText="Menyimpan…">
              Simpan kas {keluar ? "keluar" : "masuk"}
            </SubmitButton>
          </div>
        </TransactionForm>
      )}

      <div className="crm-sec" style={{ marginBottom: 0 }}>
        {/* Saringan & pencarian riwayat (permintaan Bu Nisa, meeting 14 Agustus). */}
        <form method="get" style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div style={{ width: 140 }}>
            <label className="flab">Dari tanggal</label>
            <input className="fi" type="date" name="dari" defaultValue={periode.dari} />
          </div>
          <div style={{ width: 140 }}>
            <label className="flab">Sampai tanggal</label>
            <input className="fi" type="date" name="sampai" defaultValue={periode.sampai} />
          </div>
          <div style={{ flex: 1, minWidth: 170 }}>
            <label className="flab">Cari</label>
            <input className="fi" name="cari" defaultValue={cari} placeholder="No. bukti, akun, atau keterangan" />
          </div>
          <div style={{ minWidth: 165 }}>
            <label className="flab">Kategori / akun</label>
            <select className="fi" name="akun" defaultValue={akun}>
              <option value="">Semua kategori</option>
              {daftarAkun.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
          <div style={{ minWidth: 155 }}>
            <label className="flab">Cabang</label>
            <select className="fi" name="cabang" defaultValue={cabang}>
              <option value="">Semua cabang</option>
              <option value="Pusat">Pusat</option>
              {(branches ?? []).map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
            </select>
          </div>
          <div style={{ width: 140 }}>
            <label className="flab">Urutkan</label>
            <select className="fi" name="urut" defaultValue={urut}>
              <option value="tanggal">Terbaru</option>
              <option value="nominal">Nominal terbesar</option>
            </select>
          </div>
          <SubmitButton className="btn-def" icon="ti-filter" pendingText="Memuat…">Tampilkan</SubmitButton>
        </form>

        <div style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 8 }}>
          {daftar.length} transaksi · {fmtTgl(periode.dari)} – {fmtTgl(periode.sampai)} · total {rp(totalTampil)}
          {terpotong && <span style={{ color: "#b91c1c" }}> · baru {BATAS_BARIS.toLocaleString("id-ID")} transaksi pertama yang tampil — persempit periode</span>}
        </div>

        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 880 }}>
            <thead>
              <tr>
                <th style={{ width: 140 }}>No.</th>
                <th style={{ width: 100 }}>Tanggal</th>
                <th style={{ width: 150 }}>Rekening</th>
                <th>Akun / kategori</th>
                <th style={{ width: 120, textAlign: "right" }}>Jumlah</th>
                <th style={{ width: 120 }}>Cabang</th>
                <th style={{ width: 90 }}>Status</th>
                {boleh && <th style={{ width: 110 }}>Aksi</th>}
              </tr>
            </thead>
            <tbody>
              {daftar.map((t) => (
                <tr id={t.asal === "kas" && UUID.test(t.id) ? `cash-entry-${t.id}` : undefined} key={t.key}
                  style={{ scrollMarginTop: 90, ...(t.dibatalkan ? { opacity: 0.55 } : {}) }}>
                  <td style={{ fontSize: 10.5, fontWeight: 600 }}>
                    {t.asal === "kas" && t.no === bukti && <span id="selected-cash-entry" />}
                    {t.asal === "beban"
                      ? <Link href={`/buku-besar/beban/${t.id}`} style={{ color: "#2563eb" }}>Pengeluaran kasir</Link>
                      : t.no}
                  </td>
                  <td style={{ fontSize: 10.5 }}>{fmtTgl(t.tanggal)}{t.asal === "beban" && <LencanaMundur jejak={jejakMundur.get(t.id)} />}</td>
                  <td style={{ fontSize: 11 }}>{t.rekening}</td>
                  <td style={{ fontSize: 11 }}>
                    {t.akun}
                    {t.keterangan && <div style={{ fontSize: 9.5, color: "var(--td)" }}>{t.keterangan}</div>}
                  </td>
                  <td style={{ fontSize: 11, textAlign: "right", fontWeight: 600 }}>{rp(t.jumlah)}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{t.cabang}</td>
                  <td>
                    <span className={`bge ${t.dibatalkan ? "x" : "g"}`}>{t.dibatalkan ? "Dibatalkan" : "Aktif"}</span>
                  </td>
                  {boleh && (
                    <td>
                      {/* Pengeluaran kasir dibatalkan dari layar kasirnya sendiri — di sini
                          cuma ditampilkan, supaya satu dokumen tidak punya dua tombol batal. */}
                      {/* Pengeluaran toko diedit/dibatalkan di layar detailnya (ada jurnal koreksi & riwayat) —
                          tombolnya ditaruh di sini juga karena orang mencarinya di Aksi (Anisa, 25 Nov 2026). */}
                      {t.asal === "beban" && UUID.test(t.id) && (
                        <Link href={`/buku-besar/beban/${t.id}`} className="btn-def" style={{ padding: "3px 8px", fontSize: 10.5, textDecoration: "none", display: "inline-block" }}>
                          {bolehEdit && !t.dibatalkan ? "Edit" : "Lihat"}
                        </Link>
                      )}
                      {t.asal === "kas" && UUID.test(t.id) && <div><Link href={`/kas-bank/kas-${keluar ? "keluar" : "masuk"}/lampiran/${t.id}`} style={{ color: "#2563eb", fontSize: 10.5 }}>Lampiran</Link></div>}
                      {!t.dibatalkan && t.asal === "kas" && (bolehEdit ? <KasCorrectionForm userId={user?.id ?? ""} jenis={jenis} id={t.id} revision={t.revision} tanggal={t.tanggal} accountId={t.accountId} lawanCode={t.lawanCode} jumlah={t.jumlah} keterangan={t.keterangan} rekening={rekening} coa={coa} branchId={t.branchId} cabangNama={t.cabang} branches={(branches ?? []) as { id: string; name: string }[]} /> : <KasVoidForm userId={user?.id ?? ""} jenis={jenis} id={t.id} revision={t.revision} />)}
                    </td>
                  )}
                </tr>
              ))}
              {daftar.length === 0 && (
                <tr><td colSpan={boleh ? 8 : 7} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                  {cari || cabang || akun ? "Tidak ada transaksi cocok saringan." : `Belum ada kas ${keluar ? "keluar" : "masuk"} di periode ini.`}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ fontSize: 10, color: "var(--td)", marginTop: 10 }}>
        Transaksi tidak bisa dihapus — dibatalkan dengan jurnal balik bertanggal sama, supaya laporan
        bulan mana pun tidak ikut bergeser.
        {keluar && " Daftar ini sudah termasuk pengeluaran yang dicatat kasir cabang — koreksinya lewat tombol Edit di barisnya."}
      </div>
    </>
  );
}
