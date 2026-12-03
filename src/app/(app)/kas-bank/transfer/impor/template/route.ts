import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buatTemplateTransferCsv, buatTemplateTransferXlsx, NAMA_TEMPLATE_CSV, NAMA_TEMPLATE_XLSX } from "@/lib/transfer-impor";
import { muatCabangImpor, muatRekeningImpor, PERAN_IMPOR_TRANSFER } from "../data";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesi tidak ditemukan" }, { status: 401 });
  const { data: me } = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
  if (!me?.is_active || !PERAN_IMPOR_TRANSFER.includes(me.role)) {
    return NextResponse.json({ error: "Akses format impor transfer tidak diizinkan" }, { status: 403 });
  }
  const csv = new URL(request.url).searchParams.get("format") === "csv";
  let body: BodyInit;
  if (csv) body = buatTemplateTransferCsv();
  else {
    try { const [rekening, cabang] = await Promise.all([muatRekeningImpor(db), muatCabangImpor(db)]);
      body = await buatTemplateTransferXlsx(rekening, cabang) as unknown as BodyInit; }
    catch { return NextResponse.json({ error: "Daftar rekening belum dapat dimuat. Coba lagi." }, { status: 500 }); }
  }
  return new NextResponse(body, {
    headers: {
      "Content-Type": csv ? "text/csv; charset=utf-8" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${csv ? NAMA_TEMPLATE_CSV : NAMA_TEMPLATE_XLSX}"`,
      "Cache-Control": "no-store",
    },
  });
}
