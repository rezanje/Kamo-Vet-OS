import { NumberInput } from "@/components/NumberInput";
import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { POIN_PERSEN_BAWAAN, POIN_PERSEN_MAKS } from "@/lib/poin-aturan";
import { bacaPoinBeredar } from "@/lib/poin-beredar";
import { updateTierSettings, tutupPoinTahunan, jalankanPerawatanLoyaltyAction } from "./actions";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

export default async function TierSettingsPage({ searchParams }: { searchParams: Promise<{ error?: string; success?: string }> }) {
  const { error, success } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
  if (!me || !["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role)) redirect("/pengaturan");

  const { data: cfg, error: cfgError } = await supabase.from("tier_settings").select("bronze_min, silver_min, gold_min, platinum_min, points_expiry_enabled, points_expiry_months, tier_downgrade_enabled, tier_downgrade_days, poin_petshop_persen, poin_klinik_persen").eq("id", 1).maybeSingle();
  if (cfgError) throw new Error("Aturan loyalty belum dapat diverifikasi. Muat ulang halaman.");
  // tier_settings bisa dibaca semua akun login: baris kosong = memang belum pernah disimpan.
  const tersimpan = !!cfg;
  // Angka di bawah hanya untuk "Saat ini" — sama dengan cadangan yang dipakai database
  // selama baris belum ada. Tidak pernah dijadikan isian form.
  const c = cfg ?? { bronze_min: 1000000, silver_min: 5000000, gold_min: 15000000, platinum_min: 50000000, points_expiry_enabled: false, points_expiry_months: 12, tier_downgrade_enabled: false, tier_downgrade_days: 180, poin_petshop_persen: POIN_PERSEN_BAWAAN, poin_klinik_persen: POIN_PERSEN_BAWAAN };

  // Angka poin beredar dipakai supaya penutupan tidak ditekan buta.
  const poinBeredar = await bacaPoinBeredar(supabase);
  const tahunLalu = String(new Date().getFullYear() - 1);
  const bolehTutup = me.role === "OWNER";

  const rows: { name: string; k: string; v: number }[] = [
    { name: "Bronze", k: "bronze_min", v: Number(c.bronze_min) },
    { name: "Silver", k: "silver_min", v: Number(c.silver_min) },
    { name: "Gold", k: "gold_min", v: Number(c.gold_min) },
    { name: "Platinum", k: "platinum_min", v: Number(c.platinum_min) },
  ];

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pengaturan" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Konfigurasi Loyalty</span>
      </div>

      {error && <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginBottom: 12 }}><i className="ti ti-alert-circle" /> {error}</div>}
      {success && <div className="p2ban" style={{ background: "#f0fdf4", border: ".5px solid #86efac", color: "#166534", marginBottom: 12 }}><i className="ti ti-check" /> {success === "1" ? "Tersimpan" : success}</div>}

      {!tersimpan && !error && (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", marginBottom: 12 }}>
          <i className="ti ti-alert-triangle" /> Aturan loyalty belum pernah disimpan. Sistem sementara memakai angka bawaan;
          ketik semua angka di bawah lalu simpan supaya aturannya resmi.
        </div>
      )}
      <form action={updateTierSettings} className="crm-sec" style={{ maxWidth: 460 }}>
        <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 10 }}>
          Minimum total transaksi (gabungan petshop + klinik) untuk tiap tier. Di bawah Bronze = New.
        </div>
        {rows.map((r) => (
          <div className="fg" key={r.k}>
            <label className="flab">{r.name} — minimum (Rp)</label>
            <NumberInput className="fi" name={r.k} type="number" min={0} defaultValue={tersimpan ? r.v : ""} required />
            <div style={{ fontSize: 9.5, color: "var(--td)", marginTop: 2 }}>Saat ini: {rp(r.v)}{tersimpan ? "" : " (bawaan sistem, belum disimpan)"}</div>
          </div>
        ))}
        <div style={{ fontSize: 12.5, fontWeight: 700, margin: "12px 0 4px" }}>Poin yang didapat pelanggan</div>
        <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 8 }}>
          Persen dari nilai transaksi, 1 poin = potongan Rp1. Contoh 0,5% = belanja Rp100.000 dapat 500 poin. Isi 0 untuk tidak memberi poin.
          Berlaku untuk transaksi berikutnya; saldo poin yang sudah ada tidak berubah. Golongan yang punya aturan poin sendiri memakai aturannya.
        </div>
        {([["Petshop", "poin_petshop_persen", c.poin_petshop_persen], ["Klinik", "poin_klinik_persen", c.poin_klinik_persen]] as const).map(([nama, k, v]) => (
          <div className="fg" key={k}>
            <label className="flab" htmlFor={k}>Poin {nama} (%)</label>
            <NumberInput className="fi" id={k} name={k} type="number" min={0} max={POIN_PERSEN_MAKS} step="0.01" defaultValue={tersimpan ? Number(v) : ""} required />
          </div>
        ))}
        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Aturan expiry & downgrade</div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 11.5, marginBottom: 8 }}>
          <input type="checkbox" name="points_expiry_enabled" defaultChecked={!!c.points_expiry_enabled} /> Aktifkan expiry poin
        </label>
        <div className="fg">
          <label className="flab">Poin hangus setelah (bulan)</label>
          <NumberInput className="fi" name="points_expiry_months" type="number" min={1} max={120} defaultValue={tersimpan ? c.points_expiry_months : ""} required />
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 11.5, margin: "10px 0 8px" }}>
          <input type="checkbox" name="tier_downgrade_enabled" defaultChecked={!!c.tier_downgrade_enabled} /> Aktifkan downgrade tier
        </label>
        <div className="fg">
          <label className="flab">Turun satu tingkat setelah tidak transaksi (hari)</label>
          <NumberInput className="fi" name="tier_downgrade_days" type="number" min={1} max={3650} defaultValue={tersimpan ? c.tier_downgrade_days : ""} required />
        </div>
        <button type="submit" className="btn-acc" style={{ marginTop: 6 }}>Simpan Aturan Loyalty</button>
      </form>

      <form action={jalankanPerawatanLoyaltyAction} className="crm-sec" style={{ maxWidth: 460, marginTop: 14 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>Jalankan perawatan sekarang</div>
        <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 9 }}>Proses sama dijalankan otomatis tiap awal bulan.</div>
        {bolehTutup && <button type="submit" className="btn-def" style={{ color: "var(--posb)" }}>Jalankan sekarang</button>}
      </form>

      {/* Tutup poin akhir tahun (permintaan Pak Andri, meeting 14 Agustus). */}
      <form action={tutupPoinTahunan} className="crm-sec" style={{ maxWidth: 460, marginTop: 14 }}>
        <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
          <i className="ti ti-calendar-off" /> Tutup poin tahunan
        </div>
        <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 10 }}>
          Menghanguskan sisa poin SELURUH pelanggan dan mencatatnya di buku poin masing-masing.
          Sekali per tahun; poin yang diperoleh setelah penutupan tidak ikut hangus.
          {!poinBeredar
            ? " Jumlah poin beredar belum bisa dibaca. Muat ulang halaman sebelum menutup poin."
            : poinBeredar.total > 0
              ? ` Sekarang ada ${poinBeredar.total.toLocaleString("id-ID")} poin beredar di ${poinBeredar.pelanggan.toLocaleString("id-ID")} pelanggan.`
              : " Sekarang tidak ada poin beredar."}
        </div>
        <div className="fg">
          <label className="flab">Tahun yang ditutup</label>
          <input className="fi" name="tahun" pattern="[0-9]{4}" maxLength={4} defaultValue={tahunLalu} required />
        </div>
        {bolehTutup ? (
          <button type="submit" className="btn-def" style={{ marginTop: 6, color: "#b91c1c", borderColor: "#fca5a5" }}>
            Hanguskan poin tahun itu
          </button>
        ) : (
          <div style={{ fontSize: 10.5, color: "var(--td)" }}>Hanya OWNER yang bisa menutup poin.</div>
        )}
      </form>
    </>
  );
}
