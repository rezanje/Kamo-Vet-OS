// Unduh Excel blok Dashboard Marketing (permintaan Andri, 1 Des 2026).
//
//   GET ?blok=promo|pelanggan|terlaris|hasil &rp=<periode> &rc=<cabang-uuid> [&tidur=60|90|180] [&n=7|14|30] [&bagian=..&urut=..]  ->  .xlsx
//
// Angka TIDAK datang dari browser: server membaca ulang lewat fungsi database yang sama dengan layar (muatBlokUnduh) memakai sesi pengguna,
// jadi peran, cakupan cabang, dan akses Follow up pelanggan (blok "hasil") sama persis. Admin Online = 403 sebelum database dibaca.
// Jalur /api tidak dijaga middleware modul, karena itu pagar peran ada di sini. Rupiah hanya untuk peran yang melihat omzet; tanpa nomor HP.
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ADMIN_ONLINE } from "@/lib/admin-online";
import { periksaAksesMarketing } from "@/lib/marketing-followup-server";
import { bacaFilterMarketing, bolehLihatUang, periodeMarketing } from "@/lib/marketing-dashboard";
import { muatBlokUnduh } from "@/lib/marketing-dashboard-server";
import { berkasHasil, berkasPelanggan, berkasPromo, berkasTerlaris, namaBerkasMarketing, TIPE_XLSX, type BlokUnduh } from "@/lib/marketing-dashboard-excel";
import { hariIniWIB } from "@/lib/tanggal";

const TANPA_CACHE = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const galat = (pesan: string, status: number) => NextResponse.json({ error: pesan }, { status, headers: TANPA_CACHE });
const BLOK: readonly BlokUnduh[] = ["promo", "pelanggan", "terlaris", "hasil"];

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user }, error: sesiError } = await supabase.auth.getUser();
  if (sesiError || !user) return galat("Sesi berakhir. Masuk lagi.", 401);
  const { data: profil, error: profilError } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (profilError || !profil?.role) return galat("Hak akses belum dapat diperiksa. Coba lagi sebentar lagi.", 503);
  if (String(profil.role).toUpperCase() === ADMIN_ONLINE) return galat("Unduhan ini tidak tersedia untuk peran Anda.", 403);

  const params = new URL(request.url).searchParams;
  const blok = params.get("blok") as BlokUnduh | null;
  if (!blok || !BLOK.includes(blok)) return galat("Blok yang diminta tidak dikenal.", 400);
  if (blok === "hasil") {
    const akses = await periksaAksesMarketing(supabase).catch(() => ({ ok: false }));
    if (!akses.ok) return galat("Akun Anda belum diberi akses Follow up pelanggan. Minta Owner mencentangnya di Akses Grup.", 403);
  }

  const filter = bacaFilterMarketing(Object.fromEntries(params.entries()));
  const hariIni = hariIniWIB();
  const { data: cabangBaris } = filter.cabang
    ? await supabase.from("branches").select("id, name").eq("id", filter.cabang).maybeSingle().then((r) => ({ data: r.data ? [r.data as { id: string; name: string }] : [] }))
    : { data: [] as { id: string; name: string }[] };
  const cabangNama = cabangBaris[0]?.name ?? "";
  if (filter.cabang && !cabangNama) filter.cabang = "";

  const hasil = await muatBlokUnduh(supabase, blok, filter, hariIni);
  if (hasil.galat !== undefined) return galat(hasil.galat, 500);
  const utama = periodeMarketing(filter, hariIni).utama;
  const konteks = { utama, cabang: cabangNama, tanggalUnduh: (() => { const t = new Date(Date.now() + 7 * 3600_000).toISOString(); return `${t.slice(0, 10)} ${t.slice(11, 16)} WIB`; })(), uang: bolehLihatUang(profil.role) };

  try {
    let bytes: Uint8Array | null = null;
    if (blok === "promo" && hasil.promo) bytes = await berkasPromo(hasil.promo, konteks);
    else if (blok === "pelanggan" && hasil.pelanggan) bytes = await berkasPelanggan(hasil.pelanggan, konteks);
    else if (blok === "terlaris" && hasil.terlaris) bytes = await berkasTerlaris(hasil.terlaris, konteks);
    else if (blok === "hasil" && hasil.hasil) bytes = await berkasHasil(hasil.hasil, konteks);
    if (!bytes) return galat("Data belum tersedia.", 503);
    return new NextResponse(Buffer.from(bytes), {
      headers: { ...TANPA_CACHE, "Content-Type": TIPE_XLSX, "Content-Disposition": `attachment; filename="${namaBerkasMarketing(blok, utama, cabangNama)}"` },
    });
  } catch (error) {
    console.error("[dashboard-marketing] berkas gagal", error);
    return galat("Berkas Excel gagal dibuat. Coba lagi sebentar lagi.", 500);
  }
}
