import { loadRoleCapabilities } from "@/lib/role-capabilities";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { bolehBukaPath, tujuanSaatDiblokir } from "@/lib/akses";
import { isAdminOnline } from "@/lib/admin-online";
import { aturanEfektif, bacaAkses } from "@/lib/akses-akun";
import { BRANCH_HEADER, MODE_HEADER, RECORD_HEADER, branchCookie, branchSelectionUrl, operationalMode, parseBranchContext, recordBranchId, recordLookup } from "@/lib/operational-context";
import { defaultOperationalBranch, resolveOperationalBranch } from "@/lib/operational-branch";
import { getOpenShift } from "@/lib/shift";
import { mulai } from "@/lib/u07-waktu";

function loginRedirect(request: NextRequest, message?: string) {
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  // 303 avoids replaying an expired/deleted-account form into the login action.
  if (message) url.searchParams.set("error", message);
  else if (request.method !== "GET") {
    url.searchParams.set("error", "Sesi kamu berakhir. Masuk lagi, lalu ulangi simpan.");
  }
  return NextResponse.redirect(url, { status: 303 });
}

export async function updateSession(request: NextRequest) {
  // Header internal; tidak pernah diterima dari luar.
  request.headers.delete(RECORD_HEADER);
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // Verify signatures and expiry with Supabase's cached public signing keys.
  // Keep this directly after createServerClient so session refresh cookies sync.
  const { data, error } = await supabase.auth.getClaims();
  const userId = error ? null : data?.claims.sub;

  // Halaman booking sengaja terbuka tanpa login — pemilik hewan memesan jadwal
  // dari luar sistem. Yang boleh dilakukannya dipagari RLS (migrasi 0105):
  // hanya menulis booking baru, tidak bisa membaca data siapa pun.
  const publik = request.nextUrl.pathname.startsWith("/booking");

  if (
    !userId &&
    !publik &&
    !request.nextUrl.pathname.startsWith("/login") &&
    !request.nextUrl.pathname.startsWith("/auth")
  ) {
    return loginRedirect(request);
  }

  // Sidebar disembunyikan per peran di (app)/layout.tsx, tapi itu cuma UI —
  // halaman admin tetap bisa dibuka langsung lewat URL kalau tidak diblok di sini.
  //
  // Aturannya satu tempat di `lib/akses.ts` dan dipakai sidebar juga, supaya yang
  // kelihatan di menu dan yang benar-benar boleh dibuka tidak pernah beda.
  if (userId) {
    const path = request.nextUrl.pathname;
    const isInternal = path.startsWith("/_next") || path.startsWith("/api");
    const isPublic = publik || path.startsWith("/login") || path.startsWith("/auth");
    if (!isInternal && !isPublic) {
      // Klinik-A: cabang operasional & shift hanya butuh userId + cookie, jadi dibaca
      // bersamaan dengan profil/aturan modul (dulu antre ±6 putaran tiap navigasi/Server
      // Action klinik). Semua pemeriksaan di bawah tetap berjalan dengan urutan yang sama.
      const mode = operationalMode(path);
      const context = mode ? parseBranchContext(request.cookies.get(branchCookie(mode))?.value, userId) : null;
      const branchP = mode && context ? mulai(resolveOperationalBranch(supabase, userId, mode, context.branchId)) : null;
      // Read without operational scope so a stale/tampered cookie cannot hide
      // another open shift and bypass the switching guard.
      const shiftP = mode ? mulai(getOpenShift(supabase, userId, mode)) : null;
      // Halaman detail (tagihan, rekam medis, rawat inap, struk): cabangnya ikut dokumen. Dibaca lewat RLS akun tanpa
      // header cabang, jadi dokumen di luar hak akun tidak pernah memberi cabang.
      const lookup = mode ? recordLookup(path, request.nextUrl.searchParams) : null;
      const recordP = lookup ? mulai<{ data: unknown }>(supabase.from(lookup.table).select(lookup.select).eq("id", lookup.id).maybeSingle()) : null;
      // Kebijakan sub-menu dibaca paralel (satu putaran yang sama). Fungsi belum ada di database = perilaku lama;
      // gagal baca lain = tidak bisa dipastikan, jadi gagal tertutup seperti galat aturan modul — KECUALI untuk OWNER:
      // OWNER tidak pernah dibatasi sub-menu (bolehBukaPath selalu true), jadi galat RPC ini tidak boleh mengunci
      // satu-satunya peran yang bisa memperbaiki Akses Grup. Peran lain diarahkan ke /login dengan pesan yang jelas.
      // E3 (meeting 12 Nov 2026): akses khusus akun ikut dibaca di putaran yang sama (bacaAkses = role_modules +
      // sub-menu + akses khusus, paralel). Akses khusus tak terbaca = ikuti peran (tidak pernah memperluas akses).
      const [{ data: profile, error: profileError }, akses] = await Promise.all([
        supabase.from("profiles").select("role, is_active").eq("id", userId).maybeSingle(),
        bacaAkses(supabase),
      ]);
      // Auth deletion cascades the profile; an unexpired JWT alone is not enough.
      if (profileError || !profile || profile.is_active === false) return loginRedirect(request);
      const role = profile?.role ?? "";
      // Admin Online (lib/admin-online.ts): langit-langit daftar putih persis — satu-satunya layar adalah impor penjualan online.
      // Aturan Akses Grup/akses khusus tidak dibaca untuk peran ini (tidak bisa melebarkan); gagal baca aturan tidak berarti apa-apa.
      // Tanpa cabang operasional/shift: tidak ada jalur kasir/klinik yang boleh dibuka.
      if (isAdminOnline(role)) {
        if (!bolehBukaPath(role, path, [])) {
          const url = request.nextUrl.clone();
          url.pathname = tujuanSaatDiblokir(role, []);
          url.search = "";
          // 303: tindakan server (POST) yang ditolak tidak boleh diulang di halaman tujuan.
          return NextResponse.redirect(url, { status: 303 });
        }
        request.headers.delete(BRANCH_HEADER);
        request.headers.delete(MODE_HEADER);
        const response = NextResponse.next({ request: { headers: request.headers } });
        supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie));
        return response;
      }
      if (akses.rulesError) return loginRedirect(request);
      if (akses.submenu.status === "error" && role !== "OWNER") {
        return loginRedirect(request, "Hak akses halaman belum bisa diperiksa. Coba lagi sebentar lagi, atau masuk ulang.");
      }
      const tersimpan = aturanEfektif(role, akses);

      const accountPage = path === "/pengaturan/pengguna";
      const canCreateAccount = accountPage && (await loadRoleCapabilities(supabase, role)).create_accounts;
      if (role && !canCreateAccount && !bolehBukaPath(role, path, tersimpan)) {
        const url = request.nextUrl.clone();
        url.pathname = tujuanSaatDiblokir(role, tersimpan);
        return NextResponse.redirect(url);
      }

      if (mode) {
        const isGet = request.method === "GET" || request.method === "HEAD";
        const chosen = branchP ? await branchP : null;
        const recordBranch = recordP ? recordBranchId((await recordP).data) : null;
        const fromRecord = recordBranch
          ? recordBranch === chosen?.id ? chosen : await resolveOperationalBranch(supabase, userId, mode, recordBranch) : null;
        // GET dan simpan di halaman detail memakai cabang dokumen yang sama. Uang tetap aman: aksi pembayaran mencari
        // shift milik sendiri DI cabang itu, jadi shift cabang lain tidak pernah terpakai.
        let branch = fromRecord;
        let pindahKeShift = false;
        if (!branch) {
          const shift = shiftP ? await shiftP : null;
          branch = chosen;
          if (shift && (!branch || shift.branch_id !== branch.id)) {
            // Shift berjalan menentukan cabang kerja. Form yang dikirim dari cabang lain tetap ditolak (bukan dipindah diam-diam).
            pindahKeShift = isGet || !chosen;
            branch = pindahKeShift ? await resolveOperationalBranch(supabase, userId, mode, shift.branch_id) : null;
          } else if (!branch) {
            branch = await defaultOperationalBranch(supabase, userId, mode);
          }
        }
        if (!branch) {
          const tujuan = new URLSearchParams(request.nextUrl.search);
          tujuan.delete("_rsc");
          const url = new URL(branchSelectionUrl(mode, isGet ? `${path}${tujuan.size ? `?${tujuan}` : ""}` : null), request.url);
          if (!isGet) url.searchParams.set("error", "Pilih cabang aktif, lalu ulangi tindakan.");
          const response = NextResponse.redirect(url, { status: 303 });
          supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie));
          return response;
        }
        if (fromRecord && fromRecord.id !== chosen?.id) request.headers.set(RECORD_HEADER, "1");
        if (pindahKeShift) {
          // Disimpan supaya form di halaman ini terkirim dengan cabang yang sama.
          const isi = JSON.stringify({ userId, branchId: branch.id });
          request.cookies.set(branchCookie(mode), isi);
          supabaseResponse.cookies.set(branchCookie(mode), isi, {
            httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/",
          });
        }
        // Replace client-supplied headers. Context is always revalidated against
        // live account grants; cookies are convenience, never authorization.
        request.headers.set(BRANCH_HEADER, branch.id);
        request.headers.set(MODE_HEADER, mode);
      } else {
        request.headers.delete(BRANCH_HEADER);
        request.headers.delete(MODE_HEADER);
      }
    }
  }

  // Strip spoofed headers also on public/API requests.
  if (!userId || !operationalMode(request.nextUrl.pathname)) {
    request.headers.delete(BRANCH_HEADER);
    request.headers.delete(MODE_HEADER);
  }
  const response = NextResponse.next({ request: { headers: request.headers } });
  supabaseResponse.cookies.getAll().forEach(cookie => response.cookies.set(cookie));
  return response;
}
