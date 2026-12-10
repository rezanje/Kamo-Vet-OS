// Kompres foto di HP sebelum diunggah (JPEG, sisi terpanjang ≤ maks px). Hanya dipakai di komponen klien.

export function ukuranKompresFoto(lebar: number, tinggi: number, maks = 1280): { lebar: number; tinggi: number } {
  if (!(lebar > 0) || !(tinggi > 0)) return { lebar: 0, tinggi: 0 };
  const skala = Math.min(1, maks / Math.max(lebar, tinggi));
  return { lebar: Math.round(lebar * skala), tinggi: Math.round(tinggi * skala) };
}

export async function kompresFotoJpeg(file: File, maks = 1280): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const { lebar, tinggi } = ukuranKompresFoto(bitmap.width, bitmap.height, maks);
    const canvas = document.createElement("canvas");
    canvas.width = lebar;
    canvas.height = tinggi;
    const ctx = canvas.getContext("2d");
    if (!ctx || !lebar) throw new Error("canvas");
    ctx.drawImage(bitmap, 0, 0, lebar, tinggi);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82));
    if (blob && blob.size > 0) return blob;
  } catch {
    // HP lama tanpa createImageBitmap/canvas: kirim aslinya; server menolak bila bukan JPEG atau terlalu besar.
  }
  return file;
}
