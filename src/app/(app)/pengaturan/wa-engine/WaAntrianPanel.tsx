import { createClient } from "@/lib/supabase/server";
import type { RingkasPengirim } from "@/lib/wa-antrian";
import { AntrianKirim, type BarisAntrian, type NomorPutus, type RiwayatSetting, type SettingAntrian } from "./AntrianKirim";

type Rel<T> = T | T[] | null;
const satu = <T,>(r: Rel<T> | undefined): T | null => (Array.isArray(r) ? r[0] ?? null : r ?? null);

/** Memuat data layar Antrian Kirim (baca saja, memakai sesi pengguna; RLS membatasi per peran/cabang) lalu menyerahkannya ke komponen klien. */
export async function WaAntrianPanel() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const [ring, terbuka, akhir, putus, riw, me] = await Promise.all([
    supabase.rpc("wa_antrian_ringkasan"),
    supabase.from("wa_outbox").select("id, jalur, trigger_key, status, phone, message, dibuat_pada, dijadwalkan_pada, error, hasil_tidak_pasti, alasan_batal, ditekan_oleh, ditekan_pada, customers(name), branches(name)")
      .in("status", ["draf", "menunggu", "mengirim"]).order("dibuat_pada", { ascending: true }).order("id").limit(500),
    supabase.from("wa_outbox").select("id, jalur, trigger_key, status, phone, message, dibuat_pada, dijadwalkan_pada, error, hasil_tidak_pasti, alasan_batal, ditekan_oleh, ditekan_pada, customers(name), branches(name)")
      .in("status", ["dikirim", "gagal", "dibatalkan"]).order("dibuat_pada", { ascending: false }).limit(40),
    supabase.rpc("wa_nomor_putus"),
    supabase.from("wa_antrian_riwayat_setting").select("id, objek, kolom, nilai_lama, nilai_baru, waktu, oleh").order("id", { ascending: false }).limit(10),
    supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle(),
  ]);
  if (ring.error || !ring.data || terbuka.error || akhir.error) {
    return <div className="p2ban" role="alert" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
      Antrian Kirim belum aktif atau belum bisa dibaca (database belum dipasang, atau Anda tidak punya hak). Tidak ada pesan yang terkirim.</div>;
  }
  type Mentah = { id: string; jalur: BarisAntrian["jalur"]; trigger_key: string; status: BarisAntrian["status"]; phone: string; message: string; dibuat_pada: string; dijadwalkan_pada: string | null; error: string | null; hasil_tidak_pasti: boolean; alasan_batal: string | null; ditekan_oleh: string | null; ditekan_pada: string | null; customers: Rel<{ name: string }>; branches: Rel<{ name: string }> };
  const mentah = [...((terbuka.data ?? []) as unknown as Mentah[]), ...((akhir.data ?? []) as unknown as Mentah[])];
  const idOrang = [...new Set([...mentah.map((m) => m.ditekan_oleh), ...((riw.data ?? []) as { oleh: string | null }[]).map((r) => r.oleh)].filter((x): x is string => !!x))];
  const nama = new Map<string, string>();
  if (idOrang.length) {
    const { data } = await supabase.from("profiles").select("id, full_name").in("id", idOrang);
    for (const p of (data ?? []) as { id: string; full_name: string | null }[]) if (p.full_name) nama.set(p.id, p.full_name);
  }
  const baris: BarisAntrian[] = mentah.map((m) => ({
    id: m.id, jalur: m.jalur, trigger_key: m.trigger_key, status: m.status, phone: m.phone, message: m.message, dibuat_pada: m.dibuat_pada, dijadwalkan_pada: m.dijadwalkan_pada,
    error: m.error, hasil_tidak_pasti: m.hasil_tidak_pasti, alasan_batal: m.alasan_batal, pelanggan: satu(m.customers)?.name ?? null, cabang: satu(m.branches)?.name ?? null,
    ditekan_oleh_nama: m.ditekan_oleh ? nama.get(m.ditekan_oleh) ?? null : null, ditekan_pada: m.ditekan_pada,
  }));
  const riwayat: RiwayatSetting[] = ((riw.data ?? []) as { id: number; objek: string; kolom: string; nilai_lama: string | null; nilai_baru: string | null; waktu: string; oleh: string | null }[])
    .map((r) => ({ ...r, oleh_nama: r.oleh ? nama.get(r.oleh) ?? null : null }));
  const peran = (me.data as { role?: string } | null)?.role ?? "";
  const bolehAtur = peran === "OWNER" || peran === "ADMIN";
  return <AntrianKirim baris={baris} setting={(ring.data as { setting: SettingAntrian }).setting} pengirim={((ring.data as { pengirim: RingkasPengirim[] }).pengirim) ?? []}
    putus={(putus.error ? [] : (putus.data ?? []) as NomorPutus[])} riwayat={riwayat} bolehAtur={bolehAtur} bolehLanjutkan={bolehAtur} />;
}
