// Laporan Nilai Persediaan FIFO (HPP) mengikuti pengaturan peran (Akses Grup), saklar bawaan MATI.
// Permintaan Andri 23 Des 2026: "aksesnya tetap harus sesuai dengan ROLE".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bolehBukaPath, SEMUA_PERAN, type AturanTersimpan } from "../akses";
import { ADMIN_ONLINE } from "../admin-online";
import { AKSI_LIHAT_NILAI_PERSEDIAAN, bolehLihatHppDiJalur, FUNGSI_LIHAT_NILAI_PERSEDIAAN } from "../hpp-akses";
import { loadCompoundReport, loadInventoryReport, reportScope } from "../hpp-reports-server";
import { loadOpnamePriceReport } from "../opname-price-report";
import { buildReportCatalog } from "../report-catalog";
import { GRANT_ONLY_ACTIONS, GRANT_ONLY_LEGACY_ROLES, legacyRoleHasAction } from "../role-grant-only-actions";
import { clientFixture, type Row } from "./fixtures/hpp-report-client";

const NILAI = "/laporan/nilai-persediaan";
const ON = { [FUNGSI_LIHAT_NILAI_PERSEDIAAN]: { data: true, error: null } };
const OFF = { [FUNGSI_LIHAT_NILAI_PERSEDIAAN]: { data: false, error: null } };
const keuangan = (records: { table: string }[]) => records.some(r => ["stock", "stock_layers", "invoice_items", "stock_moves"].includes(r.table));
const semuaPeran = [...SEMUA_PERAN, ADMIN_ONLINE, "", "owner", "SUPERUSER"];
const peranBerbaris = semuaPeran.filter(Boolean); // baris role_modules tidak pernah berperan kosong

/** Salinan persis aturan SEBELUM perubahan (daftar peran di kode + bolehBukaPath): patokan "tidak berubah". */
const aturanLama = (role: string, path: string, rules: AturanTersimpan, aktif = true) =>
  aktif && ["OWNER", "FINANCE"].includes(role) && bolehBukaPath(role, path, rules);

describe("saklar HPP: bawaan MATI, tidak ada peran yang terbuka karena deploy", () => {
  it("matriks: setiap peran x setiap pengaturan peran x jalur, saklar mati = hasil sama dengan aturan lama", async () => {
    // Pengaturan peran yang mungkin: bawaan (tanpa baris), modul laporan saja, tanpa laporan, semua modul. Sama dengan keadaan produksi 24 Des.
    const pengaturan: Record<string, Row[]> = {
      bawaan: [],
      laporan: peranBerbaris.map(role => ({ role, module_id: "laporan" })),
      tanpaLaporan: peranBerbaris.map(role => ({ role, module_id: "klinik" })),
      semua: peranBerbaris.flatMap(role => ["laporan", "klinik", "pos", "buku-besar", "dashboard", "crm"].map(module_id => ({ role, module_id }))),
    };
    const jalur = [NILAI, "/laporan/margin-racikan", "/laporan/hasil-opname"];
    let dibandingkan = 0;
    for (const role of semuaPeran) for (const [nama, rows] of Object.entries(pengaturan)) for (const path of jalur) {
      const rules = rows.filter(r => r.role === role) as AturanTersimpan;
      for (const jawaban of [OFF, {}, { [FUNGSI_LIHAT_NILAI_PERSEDIAAN]: { data: null, error: { message: "boom" } } }]) {
        const { client, records } = clientFixture({ role, modules: rows, rpcResults: jawaban });
        const hasil = await reportScope(client, path, "").then(() => true, () => false);
        expect(hasil, `${role} / ${nama} / ${path}`).toBe(aturanLama(role, path, rules));
        if (!hasil) expect(keuangan(records), `${role} membaca data keuangan sebelum ditolak`).toBe(false);
        dibandingkan++;
      }
    }
    expect(dibandingkan).toBe(semuaPeran.length * 4 * 3 * 3);
  });

  it("PRODUKSI 24 Des: ADMIN/ADMIN_UMUM/DOCTOR lolos pemeriksaan modul tetapi TETAP ditolak (saklar mati); hanya OWNER/FINANCE lolos", async () => {
    // role_modules produksi (dibaca 24 Des 2026): ADMIN v2 dengan laporan; DOCTOR dashboard/klinik/laporan; FINANCE 7 modul; ADMIN_UMUM tanpa baris.
    const produksi: Row[] = [
      ...["__role_v2__", "crm", "dashboard", "kas-bank", "klinik", "laporan", "pembelian", "penjualan", "pos", "pos-shift", "quest-staff"].map(module_id => ({ role: "ADMIN", module_id })),
      ...["dashboard", "klinik", "laporan"].map(module_id => ({ role: "DOCTOR", module_id })),
      ...["aset-tetap", "buku-besar", "dashboard", "kas-bank", "laporan", "pajak", "penjualan"].map(module_id => ({ role: "FINANCE", module_id })),
      ...["__role_v2__", "crm", "kasir", "klinik", "quest-staff"].map(module_id => ({ role: "STAFF", module_id })),
    ];
    const hasil: Record<string, boolean> = {};
    const lolosModul: Record<string, boolean> = {};
    for (const role of ["OWNER", "FINANCE", "ADMIN", "ADMIN_UMUM", "DOCTOR", "STAFF", ADMIN_ONLINE]) {
      lolosModul[role] = bolehBukaPath(role, NILAI, produksi.filter(r => r.role === role) as AturanTersimpan);
      hasil[role] = await reportScope(clientFixture({ role, modules: produksi, rpcResults: OFF }).client, NILAI, "").then(() => true, () => false);
    }
    // Bukti mengapa saklar perlu: modul saja akan membuka tiga peran ini.
    expect(lolosModul).toMatchObject({ ADMIN: true, ADMIN_UMUM: true, DOCTOR: true, STAFF: false });
    expect(hasil).toEqual({ OWNER: true, FINANCE: true, ADMIN: false, ADMIN_UMUM: false, DOCTOR: false, STAFF: false, [ADMIN_ONLINE]: false });
  });

  it("OWNER/FINANCE: tidak memanggil database untuk saklar dan tidak terpengaruh jawabannya (perilaku sama persis)", async () => {
    for (const role of ["OWNER", "FINANCE"]) for (const jawaban of [OFF, ON, { [FUNGSI_LIHAT_NILAI_PERSEDIAAN]: { throws: true as const } }, {}]) {
      const f = clientFixture({ role, rpcResults: jawaban });
      await expect(loadInventoryReport(f.client, {})).resolves.toBeTruthy();
      expect(f.rpcCalls).not.toContain(FUNGSI_LIHAT_NILAI_PERSEDIAAN);
    }
  });
});

describe("saklar HPP dinyalakan Owner untuk satu peran", () => {
  it("ADMIN dengan izin dicentang + modul laporan terbuka: boleh buka Nilai Persediaan (data dibaca, cabang tetap dijaga)", async () => {
    const f = clientFixture({ role: "ADMIN", rpcResults: ON });
    const laporan = await loadInventoryReport(f.client, {});
    expect(laporan.rows.length).toBeGreaterThan(0);
    expect(f.rpcCalls.filter(n => n === FUNGSI_LIHAT_NILAI_PERSEDIAAN)).toHaveLength(1);
    // Batas cabang tetap berlaku (Akses cabang ditolak = 403) walau saklar hidup.
    await expect(loadInventoryReport(clientFixture({ role: "ADMIN", rpcResults: ON, deniedBranch: "b1" }).client, { cabang: "b1" })).rejects.toMatchObject({ status: 403 });
    await expect(loadInventoryReport(clientFixture({ role: "ADMIN", rpcResults: ON }).client, { cabang: "foreign" })).rejects.toMatchObject({ status: 403 });
  });

  it("langit-langit modul tetap berlaku: izin dicentang tetapi peran tidak punya modul laporan = ditolak", async () => {
    const f = clientFixture({ role: "ADMIN", rpcResults: ON, modules: [{ role: "ADMIN", module_id: "klinik" }] });
    await expect(reportScope(f.client, NILAI, "")).rejects.toMatchObject({ status: 403 });
    expect(keuangan(f.records)).toBe(false);
  });

  it("akun nonaktif dan sesi kosong tetap ditolak walau saklar hidup", async () => {
    await expect(loadInventoryReport(clientFixture({ role: "ADMIN", active: false, rpcResults: ON }).client, {})).rejects.toMatchObject({ status: 403 });
    await expect(reportScope(clientFixture({ anonymous: true, rpcResults: ON }).client, NILAI, "")).rejects.toMatchObject({ status: 401 });
  });

  it("Admin Online tidak pernah terbuka (daftar putih persis) walau jawaban saklar true", async () => {
    await expect(reportScope(clientFixture({ role: ADMIN_ONLINE, rpcResults: ON }).client, NILAI, "")).rejects.toMatchObject({ status: 403 });
  });

  it("saklar HANYA membuka Nilai Persediaan: HPP & Margin Racikan dan Hasil Opname tetap OWNER/FINANCE", async () => {
    const racikan = clientFixture({ role: "ADMIN", rpcResults: ON });
    await expect(loadCompoundReport(racikan.client, {})).rejects.toMatchObject({ status: 403 });
    expect(racikan.rpcCalls).not.toContain(FUNGSI_LIHAT_NILAI_PERSEDIAAN);
    expect(keuangan(racikan.records)).toBe(false);
    await expect(reportScope(clientFixture({ role: "ADMIN", rpcResults: ON }).client, "/laporan/margin-racikan", "")).rejects.toMatchObject({ status: 403 });
    await expect(reportScope(clientFixture({ role: "ADMIN", rpcResults: ON }).client, "/laporan/nilai-persediaan/historis", "")).rejects.toMatchObject({ status: 403 });
    await expect(loadOpnamePriceReport(clientFixture({ role: "ADMIN", rpcResults: ON }).client, {})).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    ["data false", { data: false, error: null }],
    ["data null", { data: null, error: null }],
    ["string 'true'", { data: "true", error: null }],
    ["angka 1", { data: 1, error: null }],
    ["galat database", { data: true, error: { message: "permission denied" } }],
    ["fungsi belum ada (aplikasi rilis lebih dulu)", { data: null, error: { code: "PGRST202", message: "Could not find the function public.hpp_nilai_persediaan_allowed" } }],
    ["klien melempar", { throws: true as const }],
  ])("GAGAL TERTUTUP: jawaban saklar %s = ditolak, tidak ada data keuangan dibaca", async (_nama, jawaban) => {
    const f = clientFixture({ role: "ADMIN", rpcResults: { [FUNGSI_LIHAT_NILAI_PERSEDIAAN]: jawaban } });
    await expect(loadInventoryReport(f.client, {})).rejects.toMatchObject({ status: 403 });
    expect(keuangan(f.records)).toBe(false);
  });

  it("bolehLihatHppDiJalur: jalur tidak terdaftar = tidak (tanpa memanggil database); OWNER/FINANCE = ya tanpa database", async () => {
    const dipanggil: string[] = [];
    const klien = { rpc: async (n: string) => { dipanggil.push(n); return { data: true, error: null }; } } as never;
    expect(await bolehLihatHppDiJalur(klien, "ADMIN", "/laporan/margin-racikan")).toBe(false);
    expect(await bolehLihatHppDiJalur(klien, "ADMIN", "/laporan/hasil-opname")).toBe(false);
    expect(await bolehLihatHppDiJalur(klien, "ADMIN", "/laporan/nilai-persediaan/historis")).toBe(false);
    expect(await bolehLihatHppDiJalur(klien, "ADMIN", "/keuangan/closing-hpp")).toBe(false);
    expect(await bolehLihatHppDiJalur(klien, "ADMIN", "__proto__")).toBe(false);
    expect(await bolehLihatHppDiJalur(klien, "OWNER", "/apa-saja")).toBe(true);
    expect(await bolehLihatHppDiJalur(klien, "FINANCE", "/apa-saja")).toBe(true);
    expect(dipanggil).toEqual([]);
    expect(await bolehLihatHppDiJalur(klien, "ADMIN", NILAI)).toBe(true);
    expect(dipanggil).toEqual([FUNGSI_LIHAT_NILAI_PERSEDIAAN]);
  });
});

describe("katalog laporan (kartu menu)", () => {
  const judul = (role: string, hpp?: boolean, rules: AturanTersimpan = []) =>
    buildReportCatalog(role, rules, hpp).filter(r => r.href && ["/laporan/nilai-persediaan", "/laporan/margin-racikan", "/laporan/hasil-opname"].includes(r.href)).map(r => r.href).sort();
  const tiga = ["/laporan/hasil-opname", "/laporan/margin-racikan", "/laporan/nilai-persediaan"];
  it("OWNER/FINANCE: tiga kartu seperti dulu; peran lain tanpa saklar: tidak ada satu pun", () => {
    for (const role of ["OWNER", "FINANCE"]) { expect(judul(role)).toEqual(tiga); expect(judul(role, false)).toEqual(tiga); }
    for (const role of ["ADMIN", "ADMIN_UMUM", "DOCTOR", "STAFF", ADMIN_ONLINE]) { expect(judul(role)).toEqual([]); expect(judul(role, false)).toEqual([]); }
  });
  it("saklar hidup: peran lain hanya mendapat kartu Nilai Persediaan FIFO, dan hanya bila modul/sub-menu laporannya mengizinkan", () => {
    expect(judul("ADMIN", true)).toEqual(["/laporan/nilai-persediaan"]);
    expect(judul("ADMIN", true, [{ role: "ADMIN", module_id: "klinik" }])).toEqual([]);
  });
});

describe("sinkron katalog izin khusus (kode <-> migrasi)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261227200000_laporan_nilai_persediaan_izin.sql"), "utf8");
  it("izin khusus terdaftar bawaan MATI; hanya FINANCE yang tampil tercentang untuk peran bawaan lama", () => {
    expect(GRANT_ONLY_ACTIONS).toContain(AKSI_LIHAT_NILAI_PERSEDIAAN);
    expect(GRANT_ONLY_LEGACY_ROLES[AKSI_LIHAT_NILAI_PERSEDIAAN]).toEqual(["FINANCE"]);
    for (const role of SEMUA_PERAN) expect(legacyRoleHasAction(AKSI_LIHAT_NILAI_PERSEDIAAN, role), role).toBe(role === "FINANCE");
  });
  it("migrasi inert: hanya katalog + satu fungsi baca; tidak menulis kebijakan peran, tabel, atau fungsi gerbang HPP lama", () => {
    expect(sql).toContain(`'${AKSI_LIHAT_NILAI_PERSEDIAAN}'`);
    expect(sql).toMatch(/insert into role_settings_private\.action_catalog[\s\S]*?true\)\s*on conflict \(id\) do nothing/);
    expect(sql).toMatch(/insert into role_settings_private\.action_modules\(id, module_id\) values \('laporan\.lihat_nilai_persediaan', 'laporan'\)/);
    expect(sql).not.toMatch(/insert\s+into\s+role_settings_private\.(action_policies|submenu_policies)/i);
    const kode = sql.split("\n").filter(l => !l.startsWith("--")).join("\n"); // tanpa komentar (petunjuk Batal memuat delete/drop)
    expect(kode).not.toMatch(/\b(update|delete)\b\s+(from\s+)?(public|role_settings_private)\./i);
    expect(kode).not.toMatch(/(create|alter|drop)\s+(table|policy|trigger)/i);
    expect(sql).not.toMatch(/create (or replace )?function public\.(report_compound_ingredients|read_opname_price_report|read_opname_price_recap)/);
  });
  it("fungsi pemeriksa: OWNER/FINANCE true; peran lain hanya bila kebijakan tersimpan memuat izin; tanpa kebijakan/galat = false; hanya authenticated", () => {
    const fn = sql.slice(sql.indexOf("create or replace function public.hpp_nilai_persediaan_allowed"), sql.indexOf("revoke all on function public.hpp_nilai_persediaan_allowed"));
    expect(fn).toMatch(/v_role in \('OWNER', 'FINANCE'\) then return true/);
    expect(fn).toMatch(/if not found then return false/);
    expect(fn).toMatch(/exception when others then return false/);
    expect(fn).toMatch(/security definer set search_path = ''/);
    expect(fn).toMatch(/'laporan\.lihat_nilai_persediaan' = any \(v_allowed\)/);
    expect(fn).not.toMatch(/role_action_allowed/); // role_action_allowed = "tanpa kebijakan berarti boleh": tidak boleh dipakai untuk izin bawaan-mati
    expect(sql).toMatch(/revoke all on function public\.hpp_nilai_persediaan_allowed\(\) from public, anon, service_role;\s*grant execute on function public\.hpp_nilai_persediaan_allowed\(\) to authenticated;/);
    expect(sql).toMatch(/select admin_online_private\.guard_all\(\);/);
  });
});
