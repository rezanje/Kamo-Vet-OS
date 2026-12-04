"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bacaDaftar, bacaMinimum, MINIMUM_WAJIB, bacaPeriode, pesanSimpan } from "@/lib/grooming-loyalti-form";

const BASE = "/pengaturan/grooming-loyalti";
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const gagal = (m: string): never => redirect(`${BASE}?error=${encodeURIComponent(m)}`);

export async function simpanGroomingLoyalti(formData: FormData) {
  const supabase = await createClient();
  const kunci = String(formData.get("kunci") ?? "");
  if (kunci.length < 8) gagal("Formulir kedaluwarsa. Muat ulang halaman lalu coba lagi.");
  const ambang = Number(String(formData.get("ambang") ?? "").trim());
  const hari = Number(String(formData.get("kedaluwarsa_hari") ?? "").trim());
  const mulai = String(formData.get("tanggal_mulai") ?? "").trim();
  // Masa berlaku KODE voucher (hari sejak terbit). Kosong = sampai akhir masa kartu (bawaan). Database memvalidasi ulang (1 sampai 3650).
  const vhRaw = String(formData.get("voucher_hari") ?? "").trim();
  const voucherHari = vhRaw === "" ? null : Number(vhRaw);
  if (voucherHari !== null && (!Number.isInteger(voucherHari) || voucherHari < 1 || voucherHari > 3650)) gagal("Masa berlaku kode voucher harus angka bulat 1 sampai 3650 hari, atau kosongkan untuk berlaku sampai kartu berakhir.");
  if (!Number.isInteger(ambang) || ambang < 2 || ambang > 100) gagal("Grooming ke berapa yang gratis harus angka bulat 2 sampai 100.");
  if (!Number.isInteger(hari) || hari < 30 || hari > 3650) gagal("Masa berlaku kartu harus angka bulat 30 sampai 3650 hari.");
  if (!TGL.test(mulai)) gagal("Tanggal mulai program wajib diisi.");
  const minimum = bacaMinimum(formData.get("nilai_min_stempel"));
  if (typeof minimum === "string") return gagal(minimum);
  const periode = bacaPeriode(formData);
  if (typeof periode === "string") return gagal(periode);
  const itemHitung = bacaDaftar(formData, "item_hitung"), itemGratis = bacaDaftar(formData, "item_gratis"), promoKecuali = bacaDaftar(formData, "promo_kecuali");
  if (itemGratis.some((x) => !itemHitung.includes(x))) gagal("Item yang digratiskan juga harus ada di daftar item yang dihitung.");
  const aktif = formData.get("aktif") === "on";
  if (aktif && (itemHitung.length === 0 || itemGratis.length === 0)) gagal("Untuk mengaktifkan program, pilih minimal satu item yang dihitung dan satu item yang digratiskan.");
  if (aktif && !(minimum > 0)) gagal(MINIMUM_WAJIB);
  const { error } = await supabase.rpc("loyalti_grooming_simpan", {
    p_data: { aktif, ambang, kedaluwarsa_hari: hari, tanggal_mulai: mulai, item_hitung: itemHitung, item_gratis: itemGratis, promo_kecuali: promoKecuali, periode_kecuali: periode, nilai_min_stempel: minimum, voucher_hari: voucherHari },
    p_request_key: kunci,
  });
  if (error) gagal(pesanSimpan(error.message));
  revalidatePath(BASE);
  redirect(`${BASE}?success=1`);
}
