import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SelisihLangsungPanel } from "@/app/(app)/pos/opname/[id]/SelisihLangsungPanel";

// PR B: Pantau Selisih Langsung untuk Owner DAN Finance. Finance tidak punya modul POS (/pos/opname), jadi layar ini ada di bawah Laporan > Hasil opname
// (modul laporan + sub-menu hasil-opname menentukan siapa bisa membuka). Hak NILAI tetap diputuskan database (OWNER/FINANCE aktif + cabang + modul laporan).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profil } = await supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profil || profil.is_active !== true || !["OWNER", "FINANCE"].includes(profil.role)) redirect("/laporan");
  const panel = UUID.test(id) ? await SelisihLangsungPanel({ orderId: id }) : null;
  return (
    <div>
      <div style={{ marginBottom: 10 }}>
        <Link href="/laporan/hasil-opname/selisih" className="back-btn"><i className="ti ti-arrow-left" /> SO yang masih terbuka</Link>
      </div>
      {panel ?? <div className="p2ban" role="status">Pantau selisih tidak tersedia untuk perintah ini (SO sudah selesai/batal, di luar cabang Anda, atau database belum diperbarui).</div>}
    </div>
  );
}
