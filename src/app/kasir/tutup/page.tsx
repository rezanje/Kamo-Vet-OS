import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getOpenShift } from "@/lib/shift";
import { TutupForm } from "./TutupForm";
import { isCompletedSale } from "@/lib/sale-payment-reporting";
import { RingkasanSoParsial } from "@/components/RingkasanSoParsial";
import { muatRingkasanSoParsial } from "@/lib/so-parsial-closing";
import { hariIniWIB } from "@/lib/tanggal";
import { muatTransaksiTertunda } from "@/lib/transaksi-tertunda";
import { TombolBatalTertunda } from "./TombolBatalTertunda";

// Selesai shift (kasir buta): kasir hanya input kas fisik; tanpa breakdown/ekspektasi
// (spec 2026-07-17). Selisih dihitung server-side, hanya terlihat manajer/finance.
export default async function TutupShiftPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; ok?: string }>;
}) {
  const { error, ok } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const shift = await getOpenShift(supabase as never, user.id);
  if (!shift) redirect("/kasir/mulai");

  const { data: sales } = await supabase
    .from("sales").select("id, payment_plan, payments_finalized_at, voided_at").eq("shift_id", shift.id);
  const trx = (sales ?? []).filter(isCompletedSale).length;
  // Struk setengah jadi (belum final) memblokir tutup shift; kasir boleh membatalkannya sendiri (lib/transaksi-tertunda).
  const tertunda = await muatTransaksiTertunda(supabase, { shiftId: shift.id, cashierId: user.id });
  // Informasi SO parsial hari ini (baca saja; tidak memengaruhi penutupan shift). Banner di LUAR <form>: Enter tidak menyentuhnya.
  const hariIni = hariIniWIB();
  const soParsial = await muatRingkasanSoParsial(supabase, { branchId: shift.branch_id, tanggal: hariIni });

  return (
    <div className="pshop-wrap">
      <i className="ti ti-bone pshop-deco" style={{ top: "14%", left: "7%", fontSize: 70 }} />
      <i className="ti ti-paw pshop-deco" style={{ top: "16%", right: "9%", fontSize: 86 }} />
      <i className="ti ti-paw pshop-deco" style={{ bottom: "12%", left: "5%", fontSize: 60 }} />
      <i className="ti ti-plus pshop-deco" style={{ top: "42%", right: "6%", fontSize: 46 }} />
      <i className="ti ti-shopping-bag pshop-deco" style={{ bottom: "8%", right: "10%", fontSize: 72 }} />
      <i className="ti ti-home pshop-deco" style={{ bottom: "10%", left: "16%", fontSize: 66 }} />

      <div className="pshop-hero">
        <div className="pshop-welcome" style={{ fontSize: 28 }}>Selesai Shift</div>
        <div style={{ fontSize: 12, color: "var(--tm)", marginTop: 6 }}>
          {shift.branchName} · dibuka {new Date(shift.opened_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })} · {trx} transaksi
        </div>
      </div>

      {error && (
        <div className="p2ban pshop-card" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", maxWidth: 460 }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      {ok && (
        <div className="p2ban pshop-card" style={{ background: "#f0fdf4", border: ".5px solid #86efac", color: "#166534", maxWidth: 460 }}>
          <i className="ti ti-circle-check" /> {ok}
        </div>
      )}

      {tertunda.length > 0 && (
        <div className="card pshop-card" data-transaksi-tertunda style={{ width: "100%", maxWidth: 480, padding: 22, position: "relative", zIndex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 700 }}>Transaksi tertunda ({tertunda.length})</div>
          <div style={{ fontSize: 11, color: "var(--tm)", margin: "4px 0 10px" }}>
            Transaksi di bawah ini tersimpan tetapi belum selesai diproses (stok dan pembayaran belum tercatat), sehingga shift belum bisa ditutup.
            Batalkan lalu input ulang di kasir bila pembeli memang sudah membayar. Jangan batalkan bila transaksi yang sama sudah Anda input ulang dan berhasil.
          </div>
          {tertunda.map((t) => (
            <div key={t.id} style={{ borderTop: ".5px solid var(--bd, #e5e7eb)", padding: "10px 0" }}>
              <div style={{ fontSize: 12, fontWeight: 600 }}>{t.noStruk} · Rp{t.total.toLocaleString("id-ID")} · {t.metode}</div>
              <div style={{ fontSize: 11, color: "var(--tm)", margin: "2px 0 6px" }}>
                {new Date(t.dibuat).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                {t.barang.length > 0 ? ` · ${t.barang.join(", ")}` : ""}
              </div>
              {t.bolehDibatalkan
                ? <TombolBatalTertunda saleId={t.id} shiftId={shift.id} noStruk={t.noStruk} />
                : !t.milikSendiri
                  ? <div style={{ fontSize: 11, color: "var(--tm)" }}>Transaksi ini dibuat kasir lain. Minta pemilik nota atau Owner untuk membatalkannya.</div>
                  : <div style={{ fontSize: 11, color: "var(--tm)" }}>Baru dibuat, mungkin masih diproses. Tunggu 2 menit lalu muat ulang halaman ini.</div>}
            </div>
          ))}
        </div>
      )}

      {soParsial !== null && (
        <div style={{ width: "100%", maxWidth: 480, position: "relative", zIndex: 1 }}>
          <RingkasanSoParsial data={soParsial} hariIni />
        </div>
      )}

      <div className="card pshop-card" style={{ width: "100%", maxWidth: 480, padding: 22 }}>
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
          <div style={{ width: 44, height: 44, borderRadius: "50%", background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="ti ti-cash-banknote" style={{ fontSize: 20, color: "var(--posb)" }} />
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>HITUNG UANG DI LACI</div>
            <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>
              Hitung total uang tunai fisik di laci kasir, lalu masukkan jumlahnya untuk menutup shift.
            </div>
          </div>
        </div>

        <TutupForm shiftId={shift.id} />

        <Link href="/kasir" className="back-btn" style={{ marginTop: 12, justifyContent: "center", width: "100%" }}>
          <i className="ti ti-arrow-left" /> Batal, kembali ke kasir
        </Link>
      </div>
    </div>
  );
}
