// Tampilan tab "Nomor WA": daftar Pusat + semua cabang aktif, status langsung dari server WA, barcode saat scan.
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const C1 = "11111111-1111-4111-8111-111111111111";
const C2 = "33333333-3333-4333-8333-333333333333";
const st = vi.hoisted(() => ({ boleh: true }));
vi.mock("next/link", () => ({ default: ({ children, ...p }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => React.createElement("a", p, children) }));
vi.mock("@/components/SubmitButton", () => ({ SubmitButton: ({ children }: { children: React.ReactNode }) => React.createElement("button", null, children) }));
vi.mock("@/lib/master-guard", () => ({ bolehKelolaMaster: async () => st.boleh }));
vi.mock("../../app/(app)/pengaturan/wa-engine/nomor-actions", () => ({ sambungkanNomor: vi.fn(), cekNomor: vi.fn(), putuskanNomor: vi.fn(), aturAktifNomor: vi.fn(), kirimTesNomor: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (t: string) => {
      const data = t === "wa_senders"
        ? [{ id: "r1", branch_id: C1, session_id: "sesi-c1", phone: null, status: "created", is_active: true, checked_at: null, last_error: null }]
        : [{ id: C1, name: "Kamo Surabaya", code: "SBY" }, { id: C2, name: "Kamo Malang", code: "MLG" }];
      const q = { select: () => q, eq: () => q, order: async () => ({ data }), then: (r: (v: unknown) => unknown) => Promise.resolve({ data }).then(r) };
      return q;
    },
  }),
}));

import { WaNomorPanel } from "../../app/(app)/pengaturan/wa-engine/WaNomorPanel";

beforeEach(() => {
  st.boleh = true;
  vi.stubEnv("OPENWA_URL", "https://wa.contoh.test");
  vi.stubEnv("OPENWA_API_KEY", "owa_k1_rahasia");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/api/sessions")) return Response.json([{ id: "sesi-c1", name: "kamo-sby-a", status: "ready", phone: "6281311112222" }]);
    if (url.endsWith("/sessions/sesi-c1")) return Response.json({ id: "sesi-c1", name: "kamo-sby-a", status: "qr_ready", phone: null });
    if (url.endsWith("/sessions/sesi-c1/qr")) return Response.json({ qrCode: "data:image/png;base64,QRUJI", status: "qr_ready" });
    return Response.json({}, { status: 404 });
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const render = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await WaNomorPanel({ sp }));

it("menampilkan Pusat + semua cabang aktif, status & nomor langsung dari server WA, tanpa membuka kunci", async () => {
  const html = await render();
  expect(html).toContain("Pusat");
  expect(html).toContain("Kamo Surabaya");
  expect(html).toContain("Kamo Malang");
  expect(html).toContain("+62 813-1111-2222");
  expect(html).toContain("1 dari 3 tersambung");
  expect(html).not.toContain("owa_k1_rahasia");
  expect(html).toContain("Kirim tes"); // hanya nomor yang tersambung yang bisa dipilih untuk tes
});

it("mode scan menampilkan barcode cabang yang dipilih dan langkah di HP", async () => {
  const html = await render({ scan: C1 });
  expect(html).toContain("SAMBUNGKAN NOMOR WA — KAMO SURABAYA");
  expect(html).toContain('src="data:image/png;base64,QRUJI"');
  expect(html).toContain("Perangkat tertaut");
});

it("server WA belum dipasang → pemberitahuan, tanpa tombol sambung dan tanpa memanggil jaringan", async () => {
  vi.stubEnv("OPENWA_URL", "");
  const html = await render({ scan: C1 });
  expect(html).toContain("Server WA belum dipasang");
  expect(html).not.toContain("SAMBUNGKAN NOMOR WA");
  expect(fetch).not.toHaveBeenCalled();
});

it("staf tanpa hak hanya melihat, tanpa tombol", async () => {
  st.boleh = false;
  const html = await render({ scan: C1 });
  expect(html).not.toContain("<button");
  expect(html).not.toContain("QRUJI");
});
