import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SELISIH_PATH } from "@/lib/opname-selisih-langsung";

// PR B: daftar SO yang masih terbuka dengan tautan ke Pantau Selisih (Owner/Finance). Hanya tautan; angka dibaca halaman rincian lewat fungsi database
// yang menjaga peran/cabang. Daftar tidak memuat angka.
type Baris = { id: string; no_opname: string; tanggal_mulai: string | null; penanggung_jawab: string | null; warehouses: { name: string } | { name: string }[] | null };
const namaGudang = (w: Baris["warehouses"]) => (Array.isArray(w) ? w[0]?.name : w?.name) ?? "—";

export default async function Page() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profil } = await supabase.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!profil || profil.is_active !== true || !["OWNER", "FINANCE"].includes(profil.role)) redirect("/laporan");
  const { data, error } = await supabase.from("opname_orders").select("id,no_opname,tanggal_mulai,penanggung_jawab,warehouses(name)").eq("status", "Terbuka").order("tanggal_mulai", { ascending: false }).limit(200);
  const baris = (data ?? []) as Baris[];
  return (
    <div className="crm-sec">
      <div style={{ marginBottom: 10 }}><Link href="/laporan/hasil-opname" className="back-btn"><i className="ti ti-arrow-left" /> Hasil Stok Opname</Link></div>
      <h3 style={{ marginTop: 0 }}>Pantau selisih: SO yang masih terbuka</h3>
      <p style={{ fontSize: 12 }}>Pilih perintah untuk melihat minus/plus sementara, nilainya (perkiraan), terjual sejak dikunci, dan barang yang belum dihitung — sebelum SO diposting. Hanya Owner dan Finance.</p>
      {error && <div className="p2ban" role="status">Daftar SO belum dapat dimuat. Muat ulang halaman.</div>}
      {!error && baris.length === 0 && <div className="p2ban" role="status">Tidak ada SO yang masih terbuka.</div>}
      {baris.length > 0 && <table className="tbl"><thead><tr><th>Perintah</th><th>Gudang</th><th>Mulai</th><th>Penanggung jawab</th><th /></tr></thead><tbody>
        {baris.map((o) => <tr key={o.id}><td>{o.no_opname}</td><td>{namaGudang(o.warehouses)}</td><td>{o.tanggal_mulai ?? "—"}</td><td>{o.penanggung_jawab ?? "—"}</td>
          <td><Link href={`${SELISIH_PATH}/${o.id}`}>Pantau selisih</Link></td></tr>)}
      </tbody></table>}
    </div>
  );
}
