// Sisi browser untuk foto/video Pet Hotel: kompres foto (canvas = EXIF/GPS ikut terbuang), cek video, unggah ke bucket PRIVAT.
// Tidak ada URL publik: berkas dibaca lewat tautan bertanda tangan. Dipakai FormVisit; logika murni ada di pet-hotel.ts.
import { BATAS, jalurMedia, ukuranKompres, type MediaMasuk } from "@/lib/pet-hotel";

export type BerkasPilihan = { id: string; file: File; jenis: "foto" | "video"; pratinjau: string };

/** Foto → JPEG (sisi terpanjang <= 1600 px, mutu 0,8). Metadata EXIF (termasuk lokasi) tidak ikut karena digambar ulang. */
export async function kompresFoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const { lebar, tinggi } = ukuranKompres(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = lebar;
    canvas.height = tinggi;
    const ctx = canvas.getContext("2d");
    if (!ctx || !lebar) throw new Error("Foto tidak dapat diproses di perangkat ini.");
    ctx.drawImage(bitmap, 0, 0, lebar, tinggi);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", BATAS.kualitasJpeg));
    if (!blob || blob.size === 0) throw new Error("Foto tidak dapat dikompres.");
    if (blob.size > BATAS.fotoMaksByte) throw new Error("Foto masih terlalu besar setelah dikompres (maks 5 MB).");
    return blob;
  } finally {
    bitmap.close?.();
  }
}

/** Durasi video dalam detik (null = tidak terbaca; pemanggil menolak). */
export function durasiVideo(file: File): Promise<number | null> {
  return new Promise((ok) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    const selesai = (n: number | null) => { URL.revokeObjectURL(url); ok(n); };
    v.onloadedmetadata = () => selesai(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => selesai(null);
    v.src = url;
  });
}

export async function periksaVideo(file: File): Promise<string | null> {
  const d = await durasiVideo(file);
  if (d === null) return "Durasi video tidak terbaca. Pilih video lain.";
  if (d > BATAS.videoMaksDetik + 0.5) return `Video terlalu panjang (maks ${BATAS.videoMaksDetik} detik).`;
  return null;
}

type Penyimpanan = {
  storage: { from: (b: string) => { upload: (path: string, body: Blob | File, opsi: { contentType: string; upsert: boolean; cacheControl: string }) => Promise<{ error: { message: string } | null }>;
                                    remove: (paths: string[]) => Promise<unknown> } };
};

/** Unggah satu berkas ke bucket privat; mengembalikan metadata untuk fungsi simpan. Galat unggah = Error berpesan ramah. */
export async function unggahMedia(db: Penyimpanan, branchId: string, stayId: string, berkas: BerkasPilihan): Promise<MediaMasuk> {
  const badan: Blob = berkas.jenis === "foto" ? await kompresFoto(berkas.file) : berkas.file;
  const mime = berkas.jenis === "foto" ? "image/jpeg" : berkas.file.type;
  const path = jalurMedia(branchId, stayId, crypto.randomUUID(), mime);
  if (!path) throw new Error("Format berkas tidak didukung.");
  const { error } = await db.storage.from(BATAS.bucket).upload(path, badan, { contentType: mime, upsert: false, cacheControl: "3600" });
  if (error) throw new Error("Berkas belum terunggah. Periksa koneksi lalu coba lagi.");
  return { path, type: berkas.jenis, mime, size: badan.size };
}

/** Bersihkan unggahan yang tidak jadi dipakai (visit gagal disimpan). Gagal membersihkan tidak menghalangi apa pun. */
export async function bersihkanUnggahan(db: Penyimpanan, paths: string[]): Promise<void> {
  if (!paths.length) return;
  try { await db.storage.from(BATAS.bucket).remove(paths); } catch { /* yatim kecil, tidak menghalangi */ }
}
