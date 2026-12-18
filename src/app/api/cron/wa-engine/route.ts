import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { jalankanWaEngine } from "@/lib/wa-engine";
import { jalankanBlastTagihan } from "@/lib/wa-tagihan-server";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY belum diset" }, { status: 501 });
  const supabase = createServiceClient(url, serviceKey, { auth: { persistSession: false } });
  // Cron HANYA menyiapkan draf di Antrian Kirim (tidak ada WA keluar dari sini). Pengingat retensi dan blast tagihan berdiri sendiri: kegagalan satu tidak menghentikan yang lain. Keduanya MATI sampai diaktifkan.
  let hasil, tagihan;
  let gagal = false;
  try { hasil = await jalankanWaEngine(supabase); } catch { gagal = true; hasil = { error: "Pemeriksaan WA gagal. Periksa sumber data dan riwayat pengiriman sebelum mencoba lagi." }; }
  try {
    const t = await jalankanBlastTagihan(supabase);
    tagihan = { enabled: t.enabled, kurang: t.kurang, bukanHariKirim: t.bukanHariKirim, disiapkan: t.disiapkan, dilewati: t.lewati.length, duplikat: t.duplikat, ditahan: t.ditahan };
  } catch { gagal = true; tagihan = { error: "Blast tagihan gagal. Periksa riwayat pengingat tagihan sebelum mencoba lagi." }; }
  if (gagal) return NextResponse.json({ ok: false, error: "Sebagian pengiriman WA gagal. Periksa riwayat pengiriman sebelum mencoba lagi.", hasil, tagihan }, { status: 503 });
  return NextResponse.json({ ok: true, hasil, tagihan });
}
