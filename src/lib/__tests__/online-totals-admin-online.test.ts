// Total produk/qty/harga Penjualan Online dan peran Admin Online: layar impornya mendapat ringkasan murni di sisi klien
// (tanpa jalur baca baru), sedangkan daftar + unduhan tetap tertutup baginya (langit-langit jalur, pemeriksaan di rute, RLS).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RUMAH_ADMIN_ONLINE, adminOnlineBolehBuka } from "../admin-online";
import { bolehBukaPath } from "../akses";
import { daftarRute } from "./fixtures/admin-online-matrix";

const src = (f: string) => readFileSync(join(process.cwd(), f), "utf8");
const ONLINE = "src/app/(app)/penjualan/online";

describe("Total penjualan online × Admin Online", () => {
  it("rute unduhan baru ada, dan Admin Online ditolak untuk semua bentuk alamatnya; hanya layar impor yang terbuka", () => {
    const rute = daftarRute();
    expect(rute.some((r) => r.url === "/penjualan/online/unduh" && r.kind === "route")).toBe(true);
    for (const p of ["/penjualan/online/unduh", "/penjualan/online/unduh?format=csv&dari=2026-12-01", "/penjualan/online/%75nduh", "/PENJUALAN/ONLINE/UNDUH", "/penjualan/online/impor/unduh"]) {
      expect(adminOnlineBolehBuka(p), p).toBe(false);
      expect(bolehBukaPath("ADMIN_ONLINE", p, []), p).toBe(false);
    }
    expect(adminOnlineBolehBuka(RUMAH_ADMIN_ONLINE)).toBe(true);
  });
  it("rute unduhan menolak Admin Online juga di dalam rute (bukan hanya di middleware) sebelum membaca penjualan", () => {
    const r = src(`${ONLINE}/unduh/route.ts`);
    const i = r.indexOf("isAdminOnline(profil.role)");
    expect(i).toBeGreaterThan(0);
    expect(r).toMatch(/!profil\?\.is_active \|\| isAdminOnline\(profil\.role\)\) return Response\.json\([^\n]*403/);
    expect(r.indexOf("muatRingkasanOnline(supabase", i)).toBeGreaterThan(i);
    expect(r).toMatch(/!user\) return Response\.json\([^\n]*401/);
  });
  it("ringkasan layar impor murni: tidak mengimpor klien database/ aksi server / jaringan (Admin Online tidak dapat jalur baca baru)", () => {
    for (const f of ["src/lib/online-ringkasan-impor.ts", `${ONLINE}/impor/RingkasanImpor.tsx`, "src/lib/online-ringkasan.ts", "src/components/KartuTotalJual.tsx"]) {
      const t = src(f);
      expect(t, f).not.toMatch(/supabase|"use server"|fetch\(|\.rpc\(|\.from\(/);
    }
  });
  it("layar impor tidak menambah pembacaan: actions.ts dan page.tsx impor tidak berubah isinya terkait ringkasan (tidak memuat online-ringkasan*)", () => {
    expect(src(`${ONLINE}/impor/actions.ts`)).not.toMatch(/online-ringkasan/);
    expect(src(`${ONLINE}/impor/page.tsx`)).not.toMatch(/online-ringkasan/);
  });
  it("hanya daftar (halaman non-impor) dan unduhan yang membaca ringkasan dari database; keduanya memakai klien sesi (RLS), bukan service role", () => {
    for (const f of [`${ONLINE}/page.tsx`, `${ONLINE}/unduh/route.ts`, "src/lib/online-ringkasan-server.ts"]) {
      expect(src(f), f).not.toMatch(/service_role|SERVICE_ROLE|createAdminClient|supabase\/admin/);
    }
    expect(src(`${ONLINE}/unduh/route.ts`)).toContain('from "@/lib/supabase/server"');
  });
});
