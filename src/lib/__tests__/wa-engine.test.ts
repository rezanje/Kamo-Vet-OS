import { beforeEach, describe, expect, it, vi } from "vitest";
import { jalankanWaEngine, kirimStrukWa, WA_TRIGGERS } from "../wa-engine";
import { sendWA } from "../fonnte";
import { waDatabase } from "./helpers/wa-db";

vi.mock("../fonnte", () => ({ sendWA: vi.fn(async () => ({ ok: true })) }));

const now = new Date("2026-10-03T17:05:00Z"); // 4 October, 00:05 WIB.
const settings = { id: true, is_enabled: true, ...Object.fromEntries(WA_TRIGGERS.map(([key]) => [`${key}_enabled`, true])) };
const owner = { id: "owner", name: "Pemilik Uji", phone: "08123456789", dob: "1985-10-04" };
const pet = { id: "pet", customer_id: "owner", name: "Anabul Uji", dob: "2020-10-04" };

function allTriggers() {
  return {
    wa_engine_settings: [settings],
    customers: [owner, { id: "lapsed-owner", name: "Pemilik Lama", phone: "08222222222", dob: null }],
    pets: [pet, { id: "lapsed-pet", customer_id: "lapsed-owner", name: "Anabul Lama", dob: null }],
    visits: [
      { id: "groom", customer_id: "owner", pet_id: "pet", branch_id: "branch", poli: "Grooming", created_at: "2026-09-04T03:00:00Z" },
      { id: "treatment", customer_id: "owner", pet_id: "pet", branch_id: "branch", poli: "Umum", created_at: "2026-09-27T03:00:00Z" },
    ],
    follow_ups: [
      { id: "due", customer_id: "owner", pet_id: "pet", branch_id: "branch", jenis: "Vaksin", tanggal: "2026-11-03" },
      { id: "overdue", customer_id: "owner", pet_id: "pet", branch_id: "branch", jenis: "Vaksin", tanggal: "2026-09-27" },
    ],
    sales: [{ id: "last-sale", customer_id: "lapsed-owner", created_at: "2026-08-05T03:00:00Z" }],
  };
}

describe("WA engine hanya MENYIAPKAN draf Antrian Kirim (tidak ada pesan keluar)", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(sendWA).mockResolvedValue({ ok: true }); });

  it("menyiapkan draf untuk ketujuh pemicu pada batas tengah malam WIB tanpa mengirim apa pun", async () => {
    const db = waDatabase(allTriggers());
    expect(await jalankanWaEngine(db, now)).toEqual({ enabled: true, disiapkan: 7, duplikat: 0, ditahan: 0, kedaluwarsa: 0 });
    expect(db.outbox.map((row) => row.trigger_key).sort()).toEqual(WA_TRIGGERS.map(([key]) => key).sort());
    expect(db.outbox.every((row) => row.jalur === "retensi" && row.status === "draf" && typeof row.message === "string")).toBe(true);
    expect(db.outbox.find((row) => row.trigger_key === "owner_birthday")?.idempotency_key).toContain("2026-10-04");
    expect(sendWA).not.toHaveBeenCalled();
    expect(db.logs).toEqual([]);
    expect(db.rpcCalls.every((c) => c.name === "wa_antrian_siapkan")).toBe(true);
  });

  it("berlaku hanya 2 hari: draf yang tidak ditekan kedaluwarsa, tidak menumpuk", async () => {
    const db = waDatabase(allTriggers());
    await jalankanWaEngine(db, now);
    expect(db.outbox.every((row) => row.berlaku_sampai === "2026-10-06")).toBe(true);
  });

  it("tidak menyiapkan apa pun bila pengaturan tidak terbaca", async () => {
    const db = waDatabase(allTriggers(), { read: { wa_engine_settings: { message: "settings unavailable" } } });
    await expect(jalankanWaEngine(db, now)).rejects.toThrow(/pengaturan/i);
    expect(db.outbox).toEqual([]);
  });

  it("saklar mati: tidak membaca sumber dan tidak menyiapkan apa pun", async () => {
    const db = waDatabase({ ...allTriggers(), wa_engine_settings: [{ ...settings, is_enabled: false }] });
    expect(await jalankanWaEngine(db, now)).toEqual({ enabled: false, disiapkan: 0, duplikat: 0, ditahan: 0, kedaluwarsa: 0 });
    expect(db.reads.map((read) => read.table)).toEqual(["wa_engine_settings"]);
    expect(db.outbox).toEqual([]);
  });

  it("membaca aktivitas terbaru melewati batas 1.000 baris sebelum memutuskan pengingat lapsed", async () => {
    const source = allTriggers();
    source.wa_engine_settings = [{ ...settings, ...Object.fromEntries(WA_TRIGGERS.map(([key]) => [`${key}_enabled`, key === "lapsed"])) }];
    source.sales = Array.from({ length: 1001 }, (_, index) => ({ id: `sale-${String(index).padStart(4, "0")}`, customer_id: "other", created_at: "2026-08-05T03:00:00Z" }));
    source.sales.unshift({ id: "old-sale", customer_id: "lapsed-owner", created_at: "2026-08-05T03:00:00Z" });
    source.sales.push({ id: "zz-recent", customer_id: "lapsed-owner", created_at: "2026-10-03T03:00:00Z" });
    const db = waDatabase(source);
    expect((await jalankanWaEngine(db, now)).disiapkan).toBe(0);
    expect(db.outbox).toEqual([]);
    expect(db.reads.some((read) => read.table === "sales" && read.from === 1000)).toBe(true);
  });

  it.each(["customers", "pets", "visits", "follow_ups", "sales"])("galat baca %s membatalkan sebelum menyiapkan apa pun", async (table) => {
    const db = waDatabase(allTriggers(), { read: { [table]: { message: "source unavailable" } } });
    await expect(jalankanWaEngine(db, now)).rejects.toThrow(/data/i);
    expect(db.outbox).toEqual([]);
  });

  it("galat setelah halaman pertama membatalkan tanpa menyiapkan ulang tahun dari halaman awal", async () => {
    const source = allTriggers();
    source.customers = Array.from({ length: 501 }, (_, index) => ({ ...owner, id: `owner-${String(index).padStart(4, "0")}` }));
    const db = waDatabase(source, { page: { table: "customers", from: 500, error: { message: "page unavailable" } } });
    await expect(jalankanWaEngine(db, now)).rejects.toThrow(/data/i);
    expect(db.outbox).toEqual([]);
  });

  it.each([null, 4, 50_001])("menolak total sumber yang hilang, tidak konsisten atau berlebihan %s", async (count) => {
    const db = waDatabase(allTriggers(), { count: { customers: count } });
    await expect(jalankanWaEngine(db, now)).rejects.toThrow(/data/i);
    expect(db.outbox).toEqual([]);
  });

  it("dijalankan ulang: kunci anti-ganda mencegah draf kembar", async () => {
    const db = waDatabase(allTriggers());
    await jalankanWaEngine(db, now);
    expect(await jalankanWaEngine(db, now)).toEqual({ enabled: true, disiapkan: 0, duplikat: 7, ditahan: 0, kedaluwarsa: 0 });
    expect(db.outbox).toHaveLength(7);
  });

  it("nomor STOP ditahan database: tidak masuk draf, dihitung", async () => {
    const db = waDatabase(allTriggers(), { gerbang: { tahan: { "628123456789": "STOP_NOMOR" } } });
    const hasil = await jalankanWaEngine(db, now);
    expect(hasil.ditahan).toBeGreaterThan(0);
    expect(db.outbox.every((row) => row.phone !== owner.phone)).toBe(true);
  });

  it("gagal menyimpan draf = galat jelas, tidak ada yang terkirim", async () => {
    const db = waDatabase(allTriggers(), { gerbang: { siapkanError: { message: "database mati" } } });
    await expect(jalankanWaEngine(db, now)).rejects.toThrow(/disiapkan|daftar/i);
    expect(sendWA).not.toHaveBeenCalled();
  });
});

describe("WA receipt delivery log", () => {
  const input = { invoiceNo: "QA-001", customerId: owner.id, phone: owner.phone, customerName: owner.name, total: 1000, items: [{ deskripsi: "Jasa Uji", qty: 1, harga: 1000 }] };
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(sendWA).mockResolvedValue({ ok: true }); });

  it("records a confirmed receipt once", async () => {
    const db = waDatabase(allTriggers());
    expect(await kirimStrukWa(db, input)).toEqual({ ok: true });
    expect(db.logs[0]).toMatchObject({ trigger_key: "receipt", idempotency_key: "receipt:QA-001", status: "sent" });
    expect((await kirimStrukWa(db, input)).ok).toBe(false);
    expect(db.logs).toHaveLength(1);
  });

  it("reports a settings read failure distinctly from a disabled sender", async () => {
    const db = waDatabase(allTriggers(), { read: { wa_engine_settings: { message: "database unavailable" } } });
    expect(await kirimStrukWa(db, input)).toMatchObject({ ok: false, reason: expect.stringMatching(/dibaca/i) });
    expect(db.logs).toEqual([]);
  });

  it("a failed receipt status write does not present provider acceptance as recorded success", async () => {
    const db = waDatabase(allTriggers(), { update: { message: "database unavailable" } });
    expect(await kirimStrukWa(db, input)).toMatchObject({ ok: false, reason: expect.stringMatching(/status/i) });
    expect(db.logs).toHaveLength(1);
    expect(db.logs[0].status).toBe("queued");
  });

  it("a receipt update with no affected log row is reported", async () => {
    const db = waDatabase(allTriggers(), { hideUpdatedRow: true });
    expect(await kirimStrukWa(db, input)).toMatchObject({ ok: false, reason: expect.stringMatching(/status/i) });
    expect(db.logs).toHaveLength(1);
  });
});

describe("WA gerbang STOP dibaca jalur struk", () => {
  const input = { invoiceNo: "QA-002", customerId: owner.id, phone: owner.phone, customerName: owner.name, total: 1000, items: [{ deskripsi: "Jasa Uji", qty: 1, harga: 1000 }] };
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(sendWA).mockResolvedValue({ ok: true }); });

  it("struk ke nomor STOP tidak dicatat dan tidak dikirim", async () => {
    const db = waDatabase(allTriggers(), { gerbang: { tahan: { "628123456789": "STOP_PELANGGAN" } } });
    expect(await kirimStrukWa(db, input)).toMatchObject({ ok: false, reason: expect.stringMatching(/STOP/) });
    expect(db.logs).toEqual([]);
    expect(sendWA).not.toHaveBeenCalled();
  });

  it("struk: status akhir ditandai lewat wa_log_tandai (bukan update langsung oleh kasir)", async () => {
    const db = waDatabase(allTriggers());
    expect(await kirimStrukWa(db, input)).toEqual({ ok: true });
    const tandai = db.rpcCalls.filter((c) => c.name === "wa_log_tandai");
    expect(tandai).toHaveLength(1);
    expect(tandai[0].args).toMatchObject({ p_status: "sent", p_log: db.logs[0].id });
    expect(db.logs[0].status).toBe("sent");
  });
});


