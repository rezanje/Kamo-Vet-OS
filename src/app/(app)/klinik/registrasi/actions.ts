"use server";
import { transactionDraftAck } from "@/lib/transaction-draft-ack";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { requireOperationalBranch } from "@/lib/operational-branch-server";
import { nextQueueNumber, queueDayBounds } from "@/lib/queue";
import { hariIniWIB } from "@/lib/tanggal";
import { cariAnabulSenama, errorAnabulKembar, pesanAnabulKembar } from "@/lib/anabul";
import { nomorHpValid, PESAN_HP_TIDAK_VALID } from "@/lib/kontak";
import { resolveDokter } from "@/lib/dokter";
import { bacaPemeriksaId, pemeriksaBerlaku, periksaPemeriksa } from "@/lib/dokter-pemeriksa";
import { bacaPets, susunKeluhan } from "@/lib/rombongan";
import { bacaStatusLoyalti } from "@/lib/grooming-loyalti-server";
import { chipRingkasLoyalti } from "@/lib/grooming-loyalti-klinik";
import type { ChipLoyalti } from "@/lib/grooming-loyalti";

// Inti registrasi: buat/reuse pelanggan, simpan tiap anabul, buat satu kunjungan
// per hewan lengkap dengan nomor antrian berurutan.
//
// Satu pemilik boleh membawa beberapa hewan sekaligus. Kunjungannya tetap dipisah
// per hewan — rekam medis, insentif dokter, dan laporan per pasien bergantung pada
// pemisahan itu. Yang digabung cuma pengalamannya: data pemilik diisi sekali dan
// nomor antriannya beruntun supaya dokter bisa menangani berturut-turut.
//
// Return daftar visitId urut sesuai hewannya. Melempar redirect(error) sendiri.
async function daftar(formData: FormData): Promise<string[]> {
  const supabase = await createClient();

  const phone = String(formData.get("phone") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const dob = String(formData.get("dob") ?? "") || null;
  const email = String(formData.get("email") ?? "").trim() || null;
  const address = String(formData.get("address") ?? "") || null;
  const catatan = String(formData.get("catatan") ?? "") || null;

  const poli = String(formData.get("poli") ?? "Poli Umum");
  // Dokter dipilih dari daftar karyawan; namanya diambil dari master, bukan dari
  // form, supaya nama di dokumen cetak tidak pernah beda dari orang yang dibayar.
  const { doctorId, nama: dokter } = await resolveDokter(supabase, String(formData.get("doctor_id") ?? "").trim() || null);
  const branchId = String(formData.get("branchId") ?? "");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const branch = await requireOperationalBranch(supabase, user.id, "klinik");
  if (branch.id !== branchId) redirect("/klinik/registrasi?error=" + encodeURIComponent("Cabang form berubah. Muat ulang pendaftaran."));
  // Dokter pemeriksa (hanya poli Grooming; poli lain mengabaikannya): dicek SEBELUM menulis apa pun. Database mengulang aturan yang sama.
  const pemeriksaId = bacaPemeriksaId(formData.get("pemeriksa_id"), poli);
  if (pemeriksaId) {
    const cek = await periksaPemeriksa(supabase, pemeriksaId, branchId);
    if (!cek.ok) redirect(`/klinik/registrasi?error=${encodeURIComponent(cek.pesan)}`);
  }
  const bookingId = String(formData.get("bookingId") ?? "").trim();
  const kontrol = String(formData.get("kontrol") ?? "baru");
  const tujuanKontrol = String(formData.get("tujuanKontrol") ?? "").trim();

  const dibaca = bacaPets(formData.get("pets"));
  if (!dibaca.ok) {
    redirect(`/klinik/registrasi?error=${encodeURIComponent(dibaca.pesan)}`);
  }
  const pets = dibaca.ok ? dibaca.pets : [];

  if (!phone || !name || !branchId) {
    redirect(`/klinik/registrasi?error=${encodeURIComponent("Lengkapi data wajib (HP, nama, cabang)")}`);
  }

  // No. HP dipakai di bawah untuk mengenali pelanggan lama — nomor asal ("0")
  // bikin pencarian itu gagal dan satu pemilik jadi punya dua kartu.
  if (!nomorHpValid(phone)) {
    redirect(`/klinik/registrasi?error=${encodeURIComponent(PESAN_HP_TIDAK_VALID)}`);
  }

  if (bookingId) {
    const { data: booking, error: bookingError } = await supabase.from("bookings")
      .select("id, branch_id, status, attendance_outcome, visit_id")
      .eq("id", bookingId).maybeSingle();
    if (bookingError || !booking || booking.branch_id !== branchId || booking.visit_id
      || booking.status !== "dikonfirmasi" || booking.attendance_outcome === "no_show") {
      redirect(`/klinik/registrasi?error=${encodeURIComponent("Booking tidak tersedia untuk cabang ini")}`);
    }
  }

  // Cari-atau-buat pemilik secara ATOMIK (temuan C3b, PR #328): RPC ini memegang kunci
  // identitas yang sama dengan impor rekam medis, mencocokkan HP dengan kunci kanonik
  // (08.. = +62..), dan menolak bila satu HP terdaftar pada beberapa pelanggan alih-alih
  // memilih salah satu. Cari-lalu-insert terpisah di sini dulu bisa membuat pemilik ganda
  // bila impor sedang berjalan untuk orang yang sama.
  const { data: pemilik, error: pemilikError } = await supabase.rpc("registrasi_pelanggan_atomik", {
    p_name: name, p_phone: phone, p_dob: dob, p_email: email, p_address: address, p_catatan: catatan,
  });
  const customerId = (pemilik as { customer_id?: unknown } | null)?.customer_id;
  if (pemilikError || typeof customerId !== "string") {
    redirect(`/klinik/registrasi?error=${encodeURIComponent(pemilikError?.message ?? "Gagal simpan pelanggan")}`);
  }

  // Nomor antrian <KODE CABANG>-<Huruf><3 digit> per cabang per hari (Addendum §4 +
  // keputusan meeting 14 Agustus). Dibaca SEKALI lalu ditambah di memori: kalau
  // dibaca ulang tiap hewan, tiga kunjungan yang dibuat dalam hitungan milidetik
  // bisa dapat nomor yang sama.
  const day = queueDayBounds(hariIniWIB())!;
  const [{ data: todayQ, error: queueError }, { data: cabang, error: branchError }] = await Promise.all([
    supabase.from("visits").select("queue_number")
      .eq("branch_id", branchId).gte("created_at", day.from).lt("created_at", day.until),
    supabase.from("branches").select("code").eq("id", branchId).maybeSingle(),
  ]);
  if (queueError || branchError || !cabang) {
    redirect(`/klinik/registrasi?error=${encodeURIComponent("Nomor antrian gagal dimuat. Coba lagi sebelum mendaftarkan pasien.")}`);
  }
  const nomorTerpakai = (todayQ ?? []).map((v) => v.queue_number as string);
  const kodeCabang = cabang?.code ?? null;

  const visitIds: string[] = [];

  for (const p of pets) {
    // p.id diisi kalau staf memilih "anabul terdaftar" dari lookup no. HP — kartu
    // itu dipakai ulang, cuma berat & foto yang diperbarui (data master lain jangan
    // ketimpa diam-diam).
    //
    // Kalau staf TIDAK memilih dari daftar tapi mengetik nama yang sudah ada di
    // pemilik ini, itu tetap maksudnya hewan yang sama — kartunya dipakai ulang,
    // bukan ditolak. Menolak cuma bikin staf mengarang nama baru ("Michi 2") dan
    // riwayat medisnya tetap terpecah.
    const senama = p.id ? null : await cariAnabulSenama(supabase, customerId, p.name);
    const reuseId = p.id || senama?.id || null;

    let finalPetId: string;
    if (reuseId) {
      const patch: Record<string, unknown> = {};
      if (p.weight != null) patch.weight = p.weight;
      if (p.photo_url) patch.photo_url = p.photo_url;
      if (Object.keys(patch).length) {
        const { error: petUpdateError } = await supabase.from("pets").update(patch).eq("id", reuseId);
        if(petUpdateError) redirect(`/klinik/registrasi?error=${encodeURIComponent(petUpdateError.message)}`);
      }
      finalPetId = reuseId;
    } else {
      const { data: pet, error: petErr } = await supabase
        .from("pets")
        .insert({
          customer_id: customerId, name: p.name, species: p.species,
          breed: p.breed || null, warna: p.warna || null, dob: p.dob || null,
          gender: p.gender, weight: p.weight, sterilisasi: p.sterilisasi,
          microchip: p.microchip || null, alergi: p.alergi || null,
          kondisi_khusus: p.kondisi_khusus || null, golongan_darah: p.golongan_darah || null,
          photo_url: p.photo_url || null,
        })
        .select("id").single();
      if (petErr || !pet) {
        // Balapan dua staf menyimpan bersamaan: index DB yang menahan, bukan cek di atas.
        const pesan = errorAnabulKembar(petErr?.message)
          ? pesanAnabulKembar(p.name)
          : petErr?.message ?? "Gagal simpan data hewan";
        redirect(`/klinik/registrasi?error=${encodeURIComponent(pesan)}`);
      }
      finalPetId = pet!.id;
    }

    const queueNumber = nextQueueNumber(poli, nomorTerpakai, kodeCabang);
    nomorTerpakai.push(queueNumber);

    const { data: visit, error: visitErr } = await supabase
      .from("visits")
      .insert({
        branch_id: branchId, customer_id: customerId, pet_id: finalPetId,
        poli, dokter, doctor_id: doctorId,
        ...(pemeriksaId ? { pemeriksa_id: pemeriksaId } : {}),
        keluhan: susunKeluhan(p.keluhan, kontrol, tujuanKontrol),
        status: "Menunggu", queue_number: queueNumber,
        source: bookingId ? "booking" : "walk_in",
        checked_in_at: new Date().toISOString(),
      })
      .select("id").single();
    if (visitErr || !visit) {
      redirect(`/klinik/registrasi?error=${encodeURIComponent(pemeriksaBerlaku(visitErr?.message) ?? visitErr?.message ?? "Gagal buat kunjungan")}`);
    }
    visitIds.push(visit!.id);
  }

  // Booking dan audit kehadiran diikat lewat satu RPC. Kalau pengikatan gagal,
  // kunjungan yang baru dibuat dibersihkan agar booking tidak setengah selesai.
  if (bookingId && visitIds.length) {
    const linked = await supabase.rpc("record_booking_visit", {
      p_booking_id: bookingId,
      p_visit_id: visitIds[0],
    });
    if (linked.error) {
      await supabase.from("visits").delete().in("id", visitIds);
      redirect(`/klinik/registrasi?error=${encodeURIComponent(linked.error.message)}`);
    }
  } else {
    for (const visitId of visitIds) {
      const checkedIn = await supabase.rpc("record_visit_check_in", { p_visit_id: visitId });
      if (checkedIn.error) {
        await supabase.from("visits").delete().in("id", visitIds);
        redirect(`/klinik/registrasi?error=${encodeURIComponent(checkedIn.error.message)}`);
      }
    }
  }

  return visitIds;
}

export type PetLite = {
  id: string; name: string; species: string | null; breed: string | null; warna: string | null;
  dob: string | null; gender: string | null; weight: number | null; sterilisasi: string | null;
  microchip: string | null; alergi: string | null; kondisi_khusus: string | null;
  golongan_darah: string | null; photo_url: string | null;
};
export type CustomerLite = {
  id: string; name: string; dob: string | null; email: string | null; address: string | null; tier: string;
};

// Dipanggil dari client saat staff selesai isi no. HP — "panggil data anabul
// existing" (referensi). Kalau nomor sudah terdaftar, kembalikan pemilik + anabul-anabulnya.
//
// Grooming Loyalti (Andri 8 Des 2026): bila nomor cocok dengan SATU pelanggan, jawaban memuat `loyalti` = teks status kartu (stempel / "N grooming lagi" / voucher tersedia).
// Hanya teks: tanpa kode voucher, tanpa riwayat, tanpa nomor HP lain. Dibaca lewat RPC yang sama dengan layar pembayaran (akun aktif; program mati / gagal baca = null).
export async function lookupPetsByPhone(phone: string): Promise<{ customer: CustomerLite | null; pets: PetLite[]; loyalti?: ChipLoyalti | null }> {
  const supabase = await createClient();
  const p = phone.trim();
  if (!p) return { customer: null, pets: [] };

  // Kunci HP kanonik yang sama dengan penyimpanan (08.. = +62..). Bila satu HP terdaftar
  // pada beberapa pelanggan, tidak ada yang dipilih otomatis: layar mengisi kosong dan
  // penyimpanan akan menolak dengan pesan yang jelas.
  const { data: pilihan } = await supabase.rpc("customer_pick_by_phone", { p_phone: p });
  const customerId = (pilihan as { status?: unknown; customer_id?: unknown } | null)?.status === "one"
    ? (pilihan as { customer_id?: unknown }).customer_id
    : null;
  if (typeof customerId !== "string") return { customer: null, pets: [] };

  const { data: customer } = await supabase
    .from("customers").select("id, name, dob, email, address, tier").eq("id", customerId).maybeSingle();
  if (!customer) return { customer: null, pets: [] };

  const { data: pets } = await supabase
    .from("pets")
    .select("id, name, species, breed, warna, dob, gender, weight, sterilisasi, microchip, alergi, kondisi_khusus, golongan_darah, photo_url")
    .eq("customer_id", customer.id).eq("status", "Aktif").order("name");

  const status = await bacaStatusLoyalti(supabase, customer.id);
  const chip = status.aktif ? chipRingkasLoyalti(status) : null;
  return { customer, pets: pets ?? [], loyalti: chip?.tampil ? chip : null };
}

export async function registrasiPasien(formData: FormData) {
  const ids = await daftar(formData);
  redirect(`/klinik/antrian?success=${ids.length}${transactionDraftAck(formData)}`);
}

// "Simpan dan Pembayaran": daftar lalu langsung ke kasir. Rombongan diarahkan ke
// kunjungan pertama; kunjungan saudaranya muncul di layar pembayaran itu.
export async function registrasiDanBayar(formData: FormData) {
  const ids = await daftar(formData);
  redirect(`/klinik/pembayaran/${ids[0]}?success=registered${transactionDraftAck(formData)}`);
}
