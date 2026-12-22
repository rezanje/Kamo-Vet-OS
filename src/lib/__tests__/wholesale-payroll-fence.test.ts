import { beforeEach, expect, it, vi } from "vitest";
const fixture = vi.hoisted(() => ({ rpc: vi.fn(), upsert: vi.fn(), calculate: vi.fn(), insentif: vi.fn(), calls: [] as string[] }));
vi.mock("@/app/(app)/laporan/gaji/insentif-dokter/data", () => ({ insentifDokterUntukGaji: fixture.insentif }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw new Error(url); } }));
vi.mock("@/lib/master-guard", () => ({ assertPayrollOwner: async () => ({
  rpc: fixture.rpc,
  from: () => ({ select: () => ({ eq: async () => ({ data: [], error: null }) }), upsert: fixture.upsert }),
}) }));
vi.mock("@/lib/payroll-data", () => ({ akhirBulan: () => "2026-10-31", kumpulkanDataGaji: fixture.calculate }));
import { hitungPenggajian } from "@/app/(app)/hris/penggajian/actions";
beforeEach(() => {
  vi.clearAllMocks(); fixture.calls = [];
  fixture.rpc.mockImplementation(async () => { fixture.calls.push("epoch"); return { data: 7, error: null }; });
  fixture.calculate.mockImplementation(async () => { fixture.calls.push("calculate"); return [{ employeeId: "employee", rincian: { komisi: 55 } }]; });
  fixture.upsert.mockResolvedValue({ error: null });
  fixture.insentif.mockResolvedValue(new Map());
});
const form = () => { const fd = new FormData(); fd.set("periode", "2026-10"); return fd; };
it("captures the wholesale revision before reading commissions and supplies it with the existing payroll upsert", async () => {
  await expect(hitungPenggajian(form())).rejects.toThrow("success=hitung");
  expect(fixture.calls).toEqual(["epoch", "calculate"]);
  expect(fixture.upsert).toHaveBeenCalledWith([expect.objectContaining({ wholesale_source_epoch: 7, komisi: 55 })], { onConflict: "periode,employee_id" });
});
it("stops before commission calculation when the source revision cannot be read", async () => {
  fixture.rpc.mockResolvedValue({ data: null, error: { message: "unavailable" } });
  await expect(hitungPenggajian(form())).rejects.toThrow("error=unavailable");
  expect(fixture.calculate).not.toHaveBeenCalled(); expect(fixture.upsert).not.toHaveBeenCalled();
});
it("explains unresolved service attribution before any payroll write",async()=>{
 fixture.calculate.mockRejectedValue(Error("SERVICE_ATTRIBUTION_PENDING: Periksa atribusi jasa di Komisi Penjual"));
 await expect(hitungPenggajian(form())).rejects.toThrow("error=Periksa%20atribusi%20jasa%20di%20Komisi%20Penjual");
 expect(fixture.upsert).not.toHaveBeenCalled();
});
it("explains never-saved payroll settings as a readable error before any payroll write",async()=>{
 const { ATURAN_GAJI_BELUM_DISIMPAN } = await import("@/lib/payroll-aturan");
 fixture.calculate.mockRejectedValue(Error(ATURAN_GAJI_BELUM_DISIMPAN));
 await expect(hitungPenggajian(form())).rejects.toThrow("error=" + encodeURIComponent(ATURAN_GAJI_BELUM_DISIMPAN));
 expect(fixture.upsert).not.toHaveBeenCalled();
});
it("reads doctor incentive for the whole payroll month and passes it to the payroll calculation", async () => {
  const insentif = new Map([["employee", { employeeId: "employee", nama: "Drh", kategori: "A", persen: 0, omset: null, total: 10 }]]);
  fixture.insentif.mockResolvedValue(insentif);
  await expect(hitungPenggajian(form())).rejects.toThrow("success=hitung");
  expect(fixture.insentif).toHaveBeenCalledWith("2026-10-01", "2026-10-31");
  expect(fixture.calculate).toHaveBeenCalledWith(expect.anything(), "2026-10", expect.any(Map), insentif);
});
it("blocks payroll instead of paying zero when doctor incentive cannot be calculated", async () => {
  fixture.insentif.mockRejectedValue(Error("source down"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  await expect(hitungPenggajian(form())).rejects.toThrow("error=Insentif%20dokter%20belum%20dapat%20dihitung");
  expect(fixture.calculate).not.toHaveBeenCalled(); expect(fixture.upsert).not.toHaveBeenCalled();
});
it("warns about doctor incentive of employees outside the payroll run", async () => {
  fixture.insentif.mockResolvedValue(new Map([["keluar", { employeeId: "keluar", nama: "Drh Keluar", kategori: "A", persen: 0, omset: null, total: 25000 }]]));
  await expect(hitungPenggajian(form())).rejects.toThrow("insentif_tanpa_slip=" + encodeURIComponent("Drh Keluar (Rp 25.000)"));
});
it("shows skipped doctor commission and zeroed negative incentive after Hitung", async () => {
  fixture.calculate.mockResolvedValue([{ employeeId: "d", nama: "Drh D", rincian: { komisi: 0 }, komisiDilewati: 50000, insentifMinus: -7000 }]);
  const run = hitungPenggajian(form());
  await expect(run).rejects.toThrow("komisi_dokter_dilewati=" + encodeURIComponent("Drh D (Rp 50.000)"));
  await expect(hitungPenggajian(form())).rejects.toThrow("insentif_minus=" + encodeURIComponent("Drh D (Rp -7.000)"));
});
