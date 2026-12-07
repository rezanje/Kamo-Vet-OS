// Respons pengalihan permanen (308) untuk URL lama yang sudah dipindah (lihat lib/rute-pindah.ts). Hanya server.
// Login dan hak buka tetap dijaga middleware SEBELUM sampai di sini (tanpa sesi = 303 ke /login; tanpa hak = ditolak seperti biasa),
// jadi pengalihan ini tidak pernah membocorkan atau melonggarkan akses. Query (mis. ?dari=...&sampai=...) ikut terbawa.
import { NextResponse, type NextRequest } from "next/server";

export function alihkanPermanen(request: NextRequest, tujuan: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = tujuan;
  return NextResponse.redirect(url, 308);
}
