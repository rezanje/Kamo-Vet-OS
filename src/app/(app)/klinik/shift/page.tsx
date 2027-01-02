import { NumberInput } from "@/components/NumberInput";
import { branchDisplayName } from "@/lib/branch-display";
import { TransactionForm } from "@/components/LocalTransactionDraft";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getOpenShift } from "@/lib/shift";
import { requireOperationalBranch } from "@/lib/operational-branch-server";
import { safeNext } from "@/lib/operational-context";
import { SubmitButton } from "@/components/SubmitButton";
import { mulaiShiftKlinik, tutupShiftKlinik } from "./actions";

// Layar "Mulai Shift" klinik (design-reference/klinik/01-shift-start.png):
// wajib buka shift sebelum akses pembayaran klinik (Addendum §1).
export default async function KlinikShiftPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; next?: string }>;
}) {
  const { error, next } = await searchParams;
  const tujuan = safeNext(next, "klinik");
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const activeBranch = await requireOperationalBranch(supabase, user.id, "klinik", tujuan ? `/klinik/shift?next=${encodeURIComponent(tujuan)}` : "/klinik/shift");
  const shift = await getOpenShift(supabase as never, user.id, "klinik");
  const { data: labelCatalog } = await supabase.from("branches").select("id,code,name,type").eq("is_active", true);
  const shiftBranch = labelCatalog?.find(branch => branch.id === shift?.branch_id);
  const shiftBranchName = shiftBranch ? branchDisplayName(shiftBranch, labelCatalog ?? []) : shift?.branchName;

  if (shift) {
    // Kasir buta: hanya input kas fisik, tanpa breakdown/ekspektasi (spec 2026-07-17).
    return (
      <div className="skl-wrap" style={{ minHeight: "60vh" }}>
        <i className="ti ti-paw skl-deco" style={{ top: "12%", left: "6%", fontSize: 80 }} />
        <i className="ti ti-paw skl-deco" style={{ bottom: "10%", left: "12%", fontSize: 54 }} />
        <i className="ti ti-paw skl-deco" style={{ bottom: "16%", right: "8%", fontSize: 86 }} />
        <i className="ti ti-plus skl-deco" style={{ top: "18%", right: "10%", fontSize: 48 }} />
        <i className="ti ti-plus skl-deco" style={{ bottom: "8%", right: "26%", fontSize: 36 }} />

        <div className="skl-hero-head">
          <div className="skl-welcome" style={{ fontSize: 24 }}>Shift Klinik Berjalan</div>
          <div style={{ fontSize: 12, color: "var(--tm)", marginTop: 4 }}>
            {shiftBranchName} · dibuka {new Date(shift.opened_at).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
        {error && (
          <div className="p2ban" style={{ position: "relative", zIndex: 1, background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", maxWidth: 440 }}>
            <i className="ti ti-alert-circle" /> {error}
          </div>
        )}
        <div className="card" style={{ position: "relative", zIndex: 1, width: "100%", maxWidth: 460, padding: 22 }}>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
            <div style={{ width: 44, height: 44, borderRadius: "50%", background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <i className="ti ti-cash-banknote" style={{ fontSize: 20, color: "var(--posb)" }} />
            </div>
            <div>
              <div style={{ fontSize: 13, fontWeight: 700 }}>HITUNG UANG DI KASIR</div>
              <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>
                Hitung total uang tunai fisik di laci, lalu masukkan jumlahnya untuk menutup shift.
              </div>
            </div>
          </div>
          <TransactionForm scope={`clinic-shift-close:${shift.id}`} action={tutupShiftKlinik}>
            <input type="hidden" name="shiftId" value={shift.id} />
            <label className="flab">Uang kas dihitung (fisik) *</label>
            <div className="pshop-rp" style={{ marginBottom: 10 }}>
              <span>Rp</span>
              <NumberInput className="fi" name="closing_balance" type="number" min={0} step="any" placeholder="0" required />
            </div>
            <SubmitButton className="kt-btn" icon="ti-lock" pendingText="Menutup shift…">TUTUP SHIFT KLINIK</SubmitButton>
          </TransactionForm>
          <Link href="/klinik" className="back-btn" style={{ marginTop: 12, justifyContent: "center", width: "100%" }}>
            <i className="ti ti-arrow-left" /> Kembali ke menu klinik
          </Link>
        </div>
      </div>
    );
  }

  const branches = [activeBranch];

  return (
    <div className="skl-wrap" style={{ minHeight: "60vh" }}>
      <i className="ti ti-paw skl-deco" style={{ top: "12%", left: "6%", fontSize: 80 }} />
      <i className="ti ti-paw skl-deco" style={{ bottom: "10%", left: "12%", fontSize: 54 }} />
      <i className="ti ti-paw skl-deco" style={{ bottom: "16%", right: "8%", fontSize: 86 }} />
      <i className="ti ti-plus skl-deco" style={{ top: "18%", right: "10%", fontSize: 48 }} />
      <i className="ti ti-plus skl-deco" style={{ bottom: "8%", right: "26%", fontSize: 36 }} />

      <div className="skl-hero-head">
        <div className="skl-welcome" style={{ fontSize: 28 }}>Selamat Datang!</div>
        <div style={{ fontSize: 13, color: "var(--tm)", marginTop: 2 }}>Sistem Informasi Klinik Hewan</div>
        <div style={{ fontSize: 11.5, color: "var(--td)", marginTop: 8 }}>Silakan mulai shift untuk mengakses pembayaran klinik.</div>
      </div>

      {error && (
        <div className="p2ban" style={{ position: "relative", zIndex: 1, background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", maxWidth: 420 }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      <TransactionForm scope={`clinic-shift-open:${activeBranch.id}`} action={mulaiShiftKlinik} className="card" style={{ position: "relative", zIndex: 1, width: "100%", maxWidth: 440, padding: 22 }}>
        {tujuan && <input type="hidden" name="next" value={tujuan} />}
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12, marginBottom: 14 }}>
          <div style={{ width: 44, height: 44, borderRadius: "50%", background: "#eff6ff", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
            <i className="ti ti-cash-banknote" style={{ fontSize: 20, color: "var(--posb)" }} />
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700 }}>UANG DI KASIR SAAT INI</div>
            <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>
              Masukkan jumlah uang tunai yang ada di kasir sebelum memulai shift.
            </div>
          </div>
        </div>

        <div style={{ marginBottom: 10 }}>
          <label className="flab">Cabang klinik *</label>
          <select className="fi" name="branchId" required defaultValue={activeBranch.id}>
            <option value="" disabled>Pilih cabang tempat kamu bertugas</option>
            {(branches ?? []).map((b) => <option key={b.id} value={b.id}>{branchDisplayName(b, labelCatalog ?? [])}</option>)}
          </select>
          {(branches ?? []).length === 0 && (
            <div style={{ fontSize: 10.5, color: "#b91c1c", marginTop: 4 }}>
              Akun kamu belum punya penempatan cabang klinik — hubungi admin.
            </div>
          )}
        </div>

        <div style={{ marginBottom: 14 }}>
          <label className="flab">Modal awal kas (Rp) *</label>
          <div className="pshop-rp">
            <span>Rp</span>
            <NumberInput className="fi" name="opening_balance" type="number" min={0} step="any" placeholder="0" required />
          </div>
        </div>

        <SubmitButton className="kt-btn" icon="ti-player-play" pendingText="Memulai shift…">MULAI SHIFT</SubmitButton>
      </TransactionForm>
    </div>
  );
}
