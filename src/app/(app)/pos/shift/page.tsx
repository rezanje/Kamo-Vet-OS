import { NumberInput } from "@/components/NumberInput";
import { formatPosMoney } from "@/lib/pos-money";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { openShift, closeShift, forceCloseShift, aturSoParsialWajib } from "./actions";
import { KALIMAT_SO_WAJIB, TAUTAN_BUAT_SO, muatPengaturanSoWajib, muatStatusSoWajib, perluAlasan, tutupDiblokir } from "@/lib/so-parsial-wajib";
import { cashExpenseTotal, expectedCash, methodBreakdown } from "@/lib/shift-calc";
import { isCompletedSale } from "@/lib/sale-payment-reporting";
import { efekPenerimaanShift } from "@/lib/tutup-shift";
import { laporanDiminta } from "@/lib/report-gate";
import { InputTampil, LaporanBelumDitampilkan } from "@/components/GerbangLaporan";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}
const rp = formatPosMoney;
const fmtDt = (iso: string) => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default async function ShiftPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; success?: string; tampil?: string }>;
}) {
  const sp = await searchParams;
  const { error, success } = sp;
  // A1 (meeting 12 Nov 2026): yang digerbang hanya bagian laporan (riwayat shift).
  // Buka/tutup shift kasir dan tutup paksa shift nyangkut tetap jalan seperti biasa.
  const siap = laporanDiminta(sp);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const { data: open } = await supabase
    .from("cashier_shifts")
    .select("id, opening_balance, opened_at, branch_id, branches(name)")
    .eq("opened_by", user?.id ?? "")
    .eq("status", "open")
    // Layar ini membuka form tutup shift PETSHOP. Tanpa saringan jenis, shift klinik
    // milik orang yang sama ikut terambil (index uniknya per jenis, jadi dua shift
    // terbuka itu sah) dan ditutup dengan rumus yang salah.
    .eq("shift_type", "petshop")
    .order("opened_at", { ascending: false })
    .maybeSingle();

  // penjualan tunai selama shift berjalan (untuk expected kas).
  let tunai = 0, trxCount = 0, cashExpenses = 0;
  if (open) {
    const [{ data: cs, error: saleError }, { data: expenses, error: expenseError }] = await Promise.all([
      supabase.from("sales").select("total, metode_bayar, payment_plan, payments_finalized_at, voided_at, sale_payments(method, amount)").eq("shift_id", open.id),
      supabase.from("expenses").select("jumlah, metode_bayar").eq("shift_id", open.id),
    ]);
    if (saleError || expenseError) throw new Error("Rincian pembayaran shift belum dapat dibaca. Coba lagi.");
    const sales = (cs ?? []).filter(isCompletedSale);
    let efekTunai = 0;
    try {
      efekTunai = (await efekPenerimaanShift(supabase, open.id)).filter(row => row.metode_bayar === "Tunai").reduce((sum, row) => sum + row.total, 0);
    } catch { throw new Error("Rincian pembayaran shift belum dapat dibaca. Coba lagi."); }
    tunai = Math.round((methodBreakdown(sales).Tunai + efekTunai) * 100) / 100;
    trxCount = sales.length;
    cashExpenses = cashExpenseTotal(expenses ?? []);
  }
  const expected = open ? expectedCash(Number(open.opening_balance), { Tunai: tunai }, cashExpenses) : 0;

  const { data: branches } = await supabase.from("branches").select("id, name").eq("is_active", true).order("name");
  const { data: history } = siap
    ? await supabase
      .from("cashier_shifts")
      .select("id, shift_type, opening_balance, closing_balance, expected_cash, selisih, opened_at, closed_at, branches(name)")
      .eq("status", "closed")
      .order("closed_at", { ascending: false })
      .limit(10)
    : { data: null };

  // Addendum §1: shift nyangkut >24 jam (staff lupa tutup) — manajer bisa force-close.
  const dayAgo = new Date(new Date().getTime() - 24 * 60 * 60 * 1000).toISOString();
  const { data: stale } = await supabase
    .from("cashier_shifts")
    .select("id, shift_type, opening_balance, opened_at, opened_by, branches(name), profiles(full_name)")
    .eq("status", "open")
    .lt("opened_at", dayAgo)
    .order("opened_at");
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
  const isManager = !!me && ["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role);
  // SO parsial wajib: status shift yang sedang berjalan (fungsi database yang sama dengan penjaga tutup) dan pengaturan (Owner/Admin).
  const statusSo = open ? await muatStatusSoWajib(supabase, open.id) : null;
  const pengaturanSo = isManager ? await muatPengaturanSoWajib(supabase) : null;

  const openBranch = one(open?.branches as Rel<{ name: string }>);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pos" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Shift Kasir</span>
      </div>

      {error && <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {error}</div>}
      {success === "open" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Shift dibuka. Kasir siap transaksi.</div>}
      {success === "close" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Shift ditutup & direkonsiliasi.</div>}
      {success === "so-on" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> SO parsial wajib DINYALAKAN untuk shift yang dibuka mulai sekarang.</div>}
      {success === "so-off" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> SO parsial wajib DIMATIKAN.</div>}
      {(tutupDiblokir(statusSo) || error === KALIMAT_SO_WAJIB) && (
        <div className="p2ban" data-so-wajib style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <span style={{ fontWeight: 700 }}><i className="ti ti-clipboard-list" /> {KALIMAT_SO_WAJIB}</span>
          <Link href={TAUTAN_BUAT_SO} className="btn-acc" style={{ textDecoration: "none" }}><i className="ti ti-plus" /> Buat SO parsial</Link>
        </div>
      )}
      {success === "force" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Shift ditutup paksa oleh manajer.</div>}

      {pengaturanSo && (
        <div className="crm-sec" data-so-wajib-pengaturan>
          <SecHeader num="00" title="SO PARSIAL WAJIB SAAT TUTUP SHIFT PETSHOP" desc={pengaturanSo.aktif
            ? `AKTIF untuk shift yang dibuka sejak ${pengaturanSo.berlakuMulai ? fmtDt(pengaturanSo.berlakuMulai) : "—"}${pengaturanSo.diubahOlehNama ? ` · diubah ${pengaturanSo.diubahOlehNama}` : ""}`
            : "MATI. Saat dinyalakan: shift petshop yang punya penjualan hanya bisa ditutup bila hari itu ada SO parsial di gudang cabangnya (Owner/Admin tetap bisa menutup dengan alasan)."} />
          <form action={aturSoParsialWajib} style={{ display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 220, maxWidth: 360 }}>
              <label className="flab">Alasan perubahan * (tercatat)</label>
              <input className="fi" name="alasan" minLength={3} maxLength={500} required />
            </div>
            <input type="hidden" name="aksi" value={pengaturanSo.aktif ? "matikan" : "nyalakan"} />
            <button type="submit" className="btn-acc"><i className={`ti ${pengaturanSo.aktif ? "ti-toggle-left" : "ti-toggle-right"}`} /> {pengaturanSo.aktif ? "Matikan" : "Nyalakan sekarang"}</button>
          </form>
        </div>
      )}

      <div className="crm-sec">
        {open ? (
          <>
            <SecHeader num="01" title="SHIFT BERJALAN" desc={`${openBranch?.name ?? "—"} · dibuka ${fmtDt(open.opened_at)}`} />
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 10, marginBottom: 14 }}>
              <Stat label="Modal awal" value={rp(open.opening_balance)} />
              <Stat label="Penjualan tunai" value={rp(tunai)} sub={`${trxCount} transaksi`} />
              <Stat label="Kas seharusnya" value={rp(expected)} accent />
              <Stat label="Non-tunai" value="QRIS/Transfer" sub="tidak masuk kas" muted />
            </div>
            <TransactionForm scope={`pos-shift-close:${open.id}`} action={closeShift} style={{ display: "flex", gap: 8, alignItems: "flex-end", borderTop: ".5px solid var(--bd)", paddingTop: 12 }}>
              <input type="hidden" name="shiftId" value={open.id} />
              <div style={{ flex: 1, maxWidth: 240 }}>
                <label className="flab">Uang kas dihitung (tutup shift)</label>
                <NumberInput className="fi" name="closing_balance" type="number" min={0} step="any" placeholder="Hitung fisik uang di laci" required />
              </div>
              {perluAlasan(statusSo) && (
                <div style={{ flex: 1, maxWidth: 320 }}>
                  <label className="flab">Alasan tutup tanpa SO parsial hari ini * (tercatat)</label>
                  <textarea className="fi" name="alasan_so" rows={2} minLength={10} maxLength={500} required style={{ width: "100%" }} />
                </div>
              )}
              <button type="submit" className="btn-acc" disabled={tutupDiblokir(statusSo)}><i className="ti ti-lock" /> Selesai Shift</button>
            </TransactionForm>
            <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 7 }}>Selisih (kas dihitung − kas seharusnya) dicatat otomatis untuk rekonsiliasi keuangan.</div>
          </>
        ) : (
          <>
            <SecHeader num="01" title="MULAI SHIFT" desc="Masukkan modal awal kas sebelum transaksi." />
            <TransactionForm scope={"pos-shift-open"} action={openShift} style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <div style={{ flex: 1, maxWidth: 220 }}>
                <label className="flab">Cabang *</label>
                <select className="fi" name="branchId" required>
                  <option value="">Pilih cabang</option>
                  {(branches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
              <div style={{ flex: 1, maxWidth: 200 }}>
                <label className="flab">Uang di kasir saat ini (modal awal)</label>
                <NumberInput className="fi" name="opening_balance" type="number" min={0} step="any" placeholder="500000" required />
              </div>
              <button type="submit" className="btn-acc"><i className="ti ti-player-play" /> Mulai Shift</button>
            </TransactionForm>
          </>
        )}
      </div>

      {(stale ?? []).length > 0 && (
        <div className="crm-sec">
          <SecHeader num="!" title="SHIFT NYANGKUT (>24 JAM)" desc="Staff lupa tutup shift — Owner/Admin cabang bisa tutup paksa dengan alasan; tercatat atas nama yang menutup (Addendum §1)." />
          <table className="tbl" style={{ minWidth: 560 }}>
            <thead><tr><th>Dibuka</th><th>Kasir</th><th>Cabang</th><th>Tipe</th><th style={{ textAlign: "right" }}>Modal</th><th /></tr></thead>
            <tbody>
              {(stale ?? []).map((s) => {
                const br = one(s.branches as Rel<{ name: string }>);
                const kasir = one(s.profiles as Rel<{ full_name: string | null }>);
                return (
                  <tr key={s.id}>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDt(s.opened_at)}</td>
                    <td style={{ fontSize: 11 }}>{kasir?.full_name ?? "—"}</td>
                    <td style={{ fontSize: 11 }}>{br?.name ?? "—"}</td>
                    <td style={{ fontSize: 11 }}><span className="bge o">{s.shift_type}</span></td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(s.opening_balance)}</td>
                    <td style={{ textAlign: "right" }}>
                      {s.opened_by === user?.id ? (
                        // Laci sendiri dihitung dan ditutup lewat Selesai Shift biasa, bukan tutup paksa.
                        <span style={{ fontSize: 10, color: "var(--td)" }}>laci kamu — tutup lewat Selesai Shift</span>
                      ) : isManager ? (
                        <form action={forceCloseShift} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                          <input type="hidden" name="shiftId" value={s.id} />
                          <input className="fi" name="alasan" required minLength={10} maxLength={500}
                            placeholder="Alasan tutup paksa" aria-label="Alasan tutup paksa" style={{ width: 180, fontSize: 10.5 }} />
                          <button type="submit" className="btn-acc" style={{ padding: "4px 10px", fontSize: 10.5 }}>
                            <i className="ti ti-lock-x" /> Tutup Paksa
                          </button>
                        </form>
                      ) : (
                        <span style={{ fontSize: 10, color: "var(--td)" }}>hanya manajer</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <div className="crm-sec">
        <SecHeader
          num="02" title="RIWAYAT SHIFT" desc="10 shift terakhir yang sudah ditutup & selisih kasnya."
          action={
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <form method="get">
                <InputTampil />
                <button type="submit" className="btn-def" style={{ fontSize: 11 }}><i className="ti ti-filter" /> Tampilkan</button>
              </form>
              <Link href="/pos/shift/riwayat" className="btn-def" style={{ fontSize: 11, textDecoration: "none" }}>
                <i className="ti ti-history" /> Lihat semua riwayat
              </Link>
            </div>
          }
        />
        {!siap ? <LaporanBelumDitampilkan pesan="Klik Tampilkan untuk melihat 10 shift terakhir yang sudah ditutup." /> : <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 640 }}>
            <thead>
              <tr><th>Buka</th><th>Tutup</th><th>Cabang</th><th>Tipe</th><th style={{ textAlign: "right" }}>Modal</th><th style={{ textAlign: "right" }}>Seharusnya</th><th style={{ textAlign: "right" }}>Dihitung</th><th style={{ textAlign: "right" }}>Selisih</th><th /></tr>
            </thead>
            <tbody>
              {(history ?? []).map((h) => {
                const br = one(h.branches as Rel<{ name: string }>);
                const sel = Number(h.selisih);
                return (
                  <tr key={h.id}>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtDt(h.opened_at)}</td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{h.closed_at ? fmtDt(h.closed_at) : "—"}</td>
                    <td style={{ fontSize: 11 }}>{br?.name ?? "—"}</td>
                    <td style={{ fontSize: 11 }}><span className={`bge ${h.shift_type === "klinik" ? "b" : "g"}`}>{h.shift_type}</span></td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(h.opening_balance)}</td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(h.expected_cash ?? 0)}</td>
                    <td style={{ textAlign: "right", fontSize: 11 }}>{rp(h.closing_balance ?? 0)}</td>
                    <td style={{ textAlign: "right", fontSize: 11, fontWeight: 600, color: sel === 0 ? "#15803d" : sel > 0 ? "#1d4ed8" : "#b91c1c" }}>
                      {sel > 0 ? "+" : ""}{rp(sel)}
                    </td>
                    <td style={{ textAlign: "right" }}>
                      <Link href={`/pos/shift/${h.id}`} className="btn-def" style={{ padding: "3px 9px", fontSize: 10, textDecoration: "none" }}>
                        <i className="ti ti-file-text" /> Laporan
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {(history ?? []).length === 0 && (
                <tr><td colSpan={9} style={{ textAlign: "center", color: "var(--td)", padding: "16px 0", fontSize: 11 }}>Belum ada shift ditutup.</td></tr>
              )}
            </tbody>
          </table>
        </div>}
      </div>
    </>
  );
}

function Stat({ label, value, sub, accent, muted }: { label: string; value: string; sub?: string; accent?: boolean; muted?: boolean }) {
  return (
    <div className="card" style={{ padding: "11px 13px" }}>
      <div style={{ fontSize: 9.5, color: "var(--tm)" }}>{label}</div>
      <div style={{ fontSize: muted ? 12 : 16, fontWeight: 700, color: accent ? "var(--acc)" : muted ? "var(--td)" : "#141413", marginTop: 3 }}>{value}</div>
      {sub && <div style={{ fontSize: 9, color: "var(--td)", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}
