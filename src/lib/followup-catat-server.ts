import { createHash } from "node:crypto";
import { HASIL_KONTAK, SALURAN, adalahUuid, kodeGalat, pesanGalat, type Hasil } from "@/lib/followup-pipeline";

// "Catat hasil" untuk satu kasus. SEMUA aturan (jeda 7 hari, maks 3 per 30 hari, jam, kontrol, STOP, izin, hak cabang) tetap ditegakkan fungsi database followup_catat_kontak.
// Yang dilakukan di sini hanya urutan: balasan pelanggan butuh kontak lebih dulu. Bila kasus belum punya kontak, kontak ("Pesan sudah saya kirim") dicatat DULU lewat
// fungsi yang sama (aturan kontak berlaku penuh); bila ditolak, balasan TIDAK ditulis. Kedua catatan idempoten lewat kunci permintaan turunan, jadi mengulang tidak menggandakan kontak.
const TGL = /^\d{4}-\d{2}-\d{2}$/;
const KODE = /^[A-Za-z][A-Za-z0-9_]{0,9}$/;
export const CATATAN_KONTAK_OTOMATIS = "otomatis: kontak dicatat bersama balasan";

type Galat = { message?: string; code?: string } | null;
export type KlienRpc = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: Galat }> };
export type MasukanCatat = { kasus: string; saluran: string; hasil: string; catatan: string; janji: string; kunci: string; kodeTemplate: string | null };

/** Kunci permintaan untuk kontak otomatis: turunan tetap (deterministik) dari kunci utama, berbentuk UUID, selalu beda dari kunci utama. */
export function kunciKontakOtomatis(kunci: string): string {
  const h = createHash("sha256").update("followup-kontak-otomatis|" + kunci.toLowerCase()).digest("hex");
  const v = ((parseInt(h.slice(16, 17), 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${v}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const hariIniWib = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const gagal = (e: Galat, awalan = ""): Hasil<never> => ({ ok: false, pesan: awalan + pesanGalat(e ?? undefined), kode: kodeGalat(e ?? undefined) });
const tidakLengkap: Hasil<never> = { ok: false, pesan: "Data tidak lengkap. Muat ulang halaman lalu coba lagi." };

export async function catatHasilKontak(db: KlienRpc, i: MasukanCatat): Promise<Hasil> {
  const h = HASIL_KONTAK.find((x) => x.id === i?.hasil);
  if (!h || !adalahUuid(i.kasus) || !adalahUuid(i.kunci) || !SALURAN.some((s) => s.id === i.saluran) || typeof i.catatan !== "string" || (i.kodeTemplate !== null && !KODE.test(i.kodeTemplate))) return tidakLengkap;
  // Tanggal janji diperiksa SEBELUM menulis apa pun, supaya kontak otomatis tidak tercatat sendirian lalu balasannya ditolak.
  if (h.id === "janji_datang" && (!TGL.test(i.janji) || i.janji < hariIniWib())) return { ok: false, pesan: "Isi tanggal janji datang (hari ini atau sesudahnya).", kode: "FU_JANJI" };

  const balasan = {
    p_kasus: i.kasus, p_saluran: i.saluran, p_hasil: h.id, p_jenis: h.jenis, p_catatan: i.catatan.trim().slice(0, 500) || null,
    p_janji: h.id === "janji_datang" ? i.janji : null, p_kode_template: i.kodeTemplate, p_request_key: i.kunci,
  };
  const tulis = async (args: Record<string, unknown>) => db.rpc("followup_catat_kontak", args);

  // Kontak, atau STOP (selalu boleh): satu catatan, tidak berubah.
  if (h.jenis === "kontak" || h.id === "stop") {
    const r = await tulis(balasan);
    return r.error ? gagal(r.error) : { ok: true, data: r.data };
  }

  // Balasan pelanggan: butuh minimal satu kontak. Jumlahnya dibaca dari database (satu-satunya sumber), bukan dari layar.
  const k = await db.rpc("followup_buka_kartu", { p_kasus: i.kasus });
  if (k.error) return gagal(k.error);
  const jumlah = (k.data as { jumlah_kontak?: unknown } | null)?.jumlah_kontak;
  if (typeof jumlah !== "number" || jumlah >= 1) {
    // Sudah ada kontak (atau jawaban tak terduga: biarkan database memutuskan).
    const r = await tulis(balasan);
    return r.error ? gagal(r.error) : { ok: true, data: r.data };
  }

  const kontak = await tulis({
    p_kasus: i.kasus, p_saluran: i.saluran, p_hasil: "terkirim", p_jenis: "kontak", p_catatan: CATATAN_KONTAK_OTOMATIS,
    p_janji: null, p_kode_template: i.kodeTemplate, p_request_key: kunciKontakOtomatis(i.kunci),
  });
  if (kontak.error) return gagal(kontak.error, "Balasan belum disimpan. ");
  const r = await tulis(balasan);
  if (r.error) {
    return {
      ok: false, sebagian: true, kode: kodeGalat(r.error),
      pesan: `Pesan terkirim sudah tercatat, tetapi balasan pelanggan belum tersimpan.${kodeGalat(r.error).startsWith("FU_") ? " " + pesanGalat(r.error ?? undefined) : ""} Tekan Simpan hasil sekali lagi; pesan terkirim tidak akan tercatat dobel.`,
    };
  }
  const data = (r.data && typeof r.data === "object" ? r.data : {}) as Record<string, unknown>;
  return { ok: true, data: { ...data, kontak_otomatis: true } };
}
