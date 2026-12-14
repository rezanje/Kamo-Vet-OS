// Server: unggah foto lampiran cuti (bucket privat cuti-lampiran) lalu ajukan lewat fungsi database ajukan_cuti().
// Dipakai form karyawan (/me) dan form HR (/hris/cuti). Pengajuan yang ditolak meninggalkan fotonya di bucket.

import { randomUUID } from "node:crypto";
import {
  BUCKET_LAMPIRAN_CUTI, MAKS_FOTO_CUTI, MAKS_FOTO_CUTI_BYTE, pathLampiranCuti, pesanCuti, pesanUnggahFotoCuti,
  type JenisFotoCuti,
} from "./cuti";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type HasilAjukanCuti = { ok: true; id: string } | { ok: false; pesan: string };

export async function ajukanCutiDenganFoto(
  supabase: AnyClient, employeeId: string, formData: FormData, atasNama: boolean,
): Promise<HasilAjukanCuti> {
  const jenis = String(formData.get("jenis") ?? "").trim();
  const mulai = String(formData.get("tanggal_mulai") ?? "").trim();
  const selesai = String(formData.get("tanggal_selesai") ?? "").trim() || null;
  const kategori = String(formData.get("kategori") ?? "").trim() || null;
  const alasan = String(formData.get("alasan") ?? "").trim() || null;
  if (!jenis || !/^\d{4}-\d{2}-\d{2}$/.test(mulai)) return { ok: false, pesan: "Jenis & tanggal mulai wajib diisi" };
  if (selesai && !/^\d{4}-\d{2}-\d{2}$/.test(selesai)) return { ok: false, pesan: "Tanggal selesai tidak valid" };

  const foto: [JenisFotoCuti, Blob][] = [];
  for (const k of ["surat", "obat", "lain"] as const) {
    for (const f of formData.getAll(`foto_${k}`)) if (f instanceof Blob && f.size > 0) foto.push([k, f]);
  }
  if (foto.length > MAKS_FOTO_CUTI) return { ok: false, pesan: `Maksimal ${MAKS_FOTO_CUTI} foto.` };
  for (const [, f] of foto) {
    if (f.size > MAKS_FOTO_CUTI_BYTE) return { ok: false, pesan: "Foto terlalu besar. Pilih foto lain." };
    if (f.type && !/^image\/(jpeg|jpg)$/i.test(f.type)) return { ok: false, pesan: "Format foto tidak didukung. Pilih foto lain." };
  }
  if (jenis === "Sakit" && (!foto.some(([k]) => k === "surat") || !foto.some(([k]) => k === "obat"))) {
    return { ok: false, pesan: "Pengajuan sakit wajib melampirkan foto surat sakit dan foto obat." };
  }

  const lampiran: string[] = [];
  for (const [k, f] of foto) {
    const path = pathLampiranCuti(employeeId, k, randomUUID());
    const { error } = await supabase.storage.from(BUCKET_LAMPIRAN_CUTI).upload(path, f, { contentType: "image/jpeg", upsert: false });
    if (error) return { ok: false, pesan: pesanUnggahFotoCuti(error) };
    lampiran.push(path);
  }

  const { data, error } = await supabase.rpc("ajukan_cuti", {
    p_jenis: jenis, p_mulai: mulai, p_selesai: selesai, p_kategori: kategori, p_alasan: alasan,
    p_lampiran: lampiran, p_employee_id: atasNama ? employeeId : null,
  });
  if (error) return { ok: false, pesan: pesanCuti(error) };
  return { ok: true, id: String(data) };
}
