import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { buatTemplateImporBarang, buatTemplateKategoriImporBarang } from "@/lib/template-impor-barang";
import { buatTemplateRincianGrup } from "@/lib/template-rincian-grup";
import { isAdminRole } from "@/lib/peran-admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sesi tidak ditemukan" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("role, is_active").eq("id", user.id).maybeSingle();
  if (!profile?.is_active || (profile.role !== "OWNER" && !isAdminRole(profile.role))) {
    return NextResponse.json({ error: "Akses impor tidak diizinkan" }, { status: 403 });
  }

  const jenis = new URL(request.url).searchParams.get("jenis");
  if (jenis === "rincian-grup") {
    return new NextResponse(await buatTemplateRincianGrup(), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="Contoh-Rincian-Grup-KamoGroup.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  }
  const isCategoryTemplate = jenis === "kategori";
  const workbook = isCategoryTemplate ? await buatTemplateKategoriImporBarang() : await buatTemplateImporBarang();
  return new NextResponse(workbook, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": isCategoryTemplate
        ? 'attachment; filename="Format-Kategori-Subkategori-KamoGroup.xlsx"'
        : 'attachment; filename="Format-Impor-Barang-KamoGroup.xlsx"',
      "Cache-Control": "no-store",
    },
  });
}
