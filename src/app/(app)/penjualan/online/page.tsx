import { NumberInput } from "@/components/NumberInput";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { tandaiCair } from "./actions";
import { CairSekaligusForm, type GrupPiutang } from "./CairSekaligusForm";
import { hariIniWIB } from "@/lib/tanggal";
import { SARINGAN_KOSONG, bacaSaringanOnline, type RingkasanJual } from "@/lib/online-ringkasan";
import { muatRingkasanOnline, terapkanSaringanOnline } from "@/lib/online-ringkasan-server";
import { RingkasanOnline } from "./RingkasanOnline";
import { SaringanOnlineForm } from "./SaringanOnlineForm";
import { PencairanShopeeImpor } from "./PencairanShopeeImpor";
import { BATAS_HARI_BELUM_CAIR, belumCairTerlalu } from "@/lib/online-cair-umur";

type Row = {
  id: string;
  no_struk: string | null;
  created_at: string;
  channel: string | null;
  buyer_name: string | null;
  external_ref: string | null;
  total: number;
  komisi: number;
  marketplace_status: string | null;
  disbursed_at: string | null;
  customers: { name: string } | { name: string }[] | null;
};

const rp = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
const fmtD = (iso: string) =>
  new Date(iso).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short", year: "numeric" });

const CHANNEL_STYLE: Record<string, { bg: string; fg: string }> = {
  "Shopee": { bg: "#fff1eb", fg: "#ea580c" },
  "Tokopedia": { bg: "#e8f5ee", fg: "#16a34a" },
  "TikTok Shop": { bg: "#f4f4f5", fg: "#3f3f46" },
  "WA": { bg: "#e8f5ee", fg: "#15803d" },
};

export default async function PenjualanOnlinePage({
  searchParams,
}: {
  searchParams: Promise<{ success?: string; error?: string; dari?: string; sampai?: string; channel?: string; status?: string }>;
}) {
  const sp = await searchParams;
  const { success, error } = sp;
  const saringan = bacaSaringanOnline(sp);
  const saringanAktif = JSON.stringify(saringan) !== JSON.stringify(SARINGAN_KOSONG);
  const supabase = await createClient();

  // Tabel = 200 order terbaru sesuai saringan; angka ringkasan di atasnya dihitung dari SELURUH hasil saringan (satu jalur baca terverifikasi).
  const dataTabel = terapkanSaringanOnline(
    supabase.from("sales").select("id, no_struk, created_at, channel, buyer_name, external_ref, total, komisi, marketplace_status, disbursed_at, customers(name)"),
    saringan, false,
  ).order("created_at", { ascending: false }).limit(200);
  const ringkasanMuat: Promise<{ ringkasan: RingkasanJual | null; dibatalkan: number; galat: string | null }> = muatRingkasanOnline(supabase, saringan)
    .then((r) => ({ ringkasan: r.ringkasan, dibatalkan: r.dibatalkan, galat: null }))
    .catch((e: unknown) => {
      console.error("[PenjualanOnlinePage] ringkasan gagal dimuat:", e);
      return { ringkasan: null, dibatalkan: 0, galat: "Ringkasan belum dapat dimuat lengkap. Coba muat ulang halaman." };
    });
  const [{ data }, ringkasan] = await Promise.all([dataTabel, ringkasanMuat]);
  const rows = (data ?? []) as unknown as Row[];

  // Dihitung dari query terpisah (bukan dari `rows` yang dipaging 200) supaya order piutang
  // di luar 200 terbaru tetap ikut ke total (I4).
  // ponytail: sum dilakukan di JS, bukan lewat agregat PostgREST (`total.sum()`) — dicek
  // langsung ke database, `pgrst.db_aggregates_enabled` belum di-set di role manapun (default
  // off di Supabase). Query ini masih kena ceiling `max_rows` PostgREST (supabase/config.toml,
  // saat ini 1000) — di atas 1000 baris piutang, total ini diam-diam kurang. Upgrade path:
  // aktifkan db-aggregates-enabled di API settings project lalu pakai `.select("total.sum()")`,
  // atau pindahkan sum ke RPC/view di Postgres.
  const [{ data: piutangRows }, { data: bankRows }] = await Promise.all([
    supabase
      .from("sales")
      .select("id, no_struk, created_at, channel, buyer_name, external_ref, total, branch_id, branches(name), customers(name)")
      .eq("marketplace_status", "piutang").is("voided_at", null)
      .order("created_at", { ascending: true }),
    supabase.from("cash_accounts").select("id, nama").eq("is_active", true).eq("jenis", "Bank").order("nama"),
  ]);
  type PiutangRow = Omit<Row, "created_at" | "komisi" | "marketplace_status"> & {
    created_at: string; branch_id: string | null; branches: { name: string } | { name: string }[] | null;
  };
  const piutangList = (piutangRows ?? []) as unknown as PiutangRow[];
  const piutang = piutangList.reduce((a, r) => a + Number(r.total), 0);

  // Kelompok pencairan = marketplace + cabang (satu transfer platform = satu toko online).
  const grupMap = new Map<string, GrupPiutang>();
  for (const r of piutangList) {
    const key = `${r.channel ?? ""}|${r.branch_id ?? ""}`;
    const cabang = (Array.isArray(r.branches) ? r.branches[0] : r.branches)?.name ?? "—";
    const cust = Array.isArray(r.customers) ? r.customers[0] : r.customers;
    const g = grupMap.get(key) ?? { key, channel: r.channel ?? "—", cabang, orders: [] };
    g.orders.push({
      id: r.id, no_struk: r.no_struk, tanggal: fmtD(r.created_at), external_ref: r.external_ref,
      pembeli: cust?.name ?? r.buyer_name, total: Number(r.total),
    });
    grupMap.set(key, g);
  }
  const groups = [...grupMap.values()];
  const hariIni = hariIniWIB();
  // Order marketplace yang belum cair lebih dari 14 hari (dari seluruh piutang, bukan hanya 200 baris tabel).
  const belumCairLama = piutangList.filter((r) => belumCairTerlalu({ created_at: r.created_at, marketplace_status: "piutang" }, hariIni)).length;
  const rekeningBank = (bankRows ?? []) as { id: string; nama: string }[];

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <BackLink href="/penjualan" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </BackLink>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Penjualan Online</span>
      </div>

      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success}
        </div>
      )}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      {groups.length > 0 && (
        <div className="crm-sec">
          <SecHeader
            num="01"
            title="PENCAIRAN SEKALIGUS"
            desc="Dana marketplace sudah masuk rekening? Pilih tokonya, centang order yang ikut cair, isi dana yang masuk — selisihnya tercatat sebagai potongan platform."
          />
          <CairSekaligusForm key={success ?? "cair"} groups={groups} rekening={rekeningBank} today={hariIniWIB()} requestKey={randomUUID()} />
        </div>
      )}

      <div className="crm-sec">
        <SecHeader
          num={groups.length > 0 ? "02" : "01"}
          title="IMPOR PENCAIRAN SHOPEE"
          desc="Unggah laporan pencairan (Income) Shopee: dicocokkan ke order, dilihat dulu, dibukukan per toko dan tanggal dana dilepas."
        />
        <PencairanShopeeImpor rekening={rekeningBank} />
      </div>

      <div className="crm-sec">
        <SecHeader
          num={groups.length > 0 ? "03" : "02"}
          title="ORDER ONLINE"
          desc={`Marketplace & WA. Dana marketplace belum cair: ${rp(piutang)}.`}
          action={
            <div style={{ display: "flex", gap: 6 }}>
              <Link href="/penjualan/online/impor" className="btn-def" style={{ textDecoration: "none" }}>
                <i className="ti ti-file-import" /> Impor dari Shopee
              </Link>
              <Link href="/penjualan/online/baru" className="btn-acc" style={{ textDecoration: "none" }}>
                + Buat order
              </Link>
            </div>
          }
        />
        {belumCairLama > 0 && (
          <div data-belum-cair-lama className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309", marginBottom: 8 }}>
            <i className="ti ti-alert-triangle" /> {belumCairLama} order marketplace belum cair lebih dari {BATAS_HARI_BELUM_CAIR} hari. Cek di Seller Centre — mungkin ada masalah pencairan.
          </div>
        )}
        <SaringanOnlineForm saringan={saringan} aktif={saringanAktif} />
        <RingkasanOnline hasil={ringkasan.ringkasan} dibatalkan={ringkasan.dibatalkan} saringan={saringan} tampil={rows.length} galat={ringkasan.galat} />
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 900 }}>
            <thead>
              <tr>
                <th>Nomor #</th>
                <th>Tanggal</th>
                <th>Channel</th>
                <th>Pembeli</th>
                <th>Ref. order</th>
                <th style={{ textAlign: "right" }}>Total</th>
                <th style={{ textAlign: "right" }}>Komisi</th>
                <th>Dilepas</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cust = Array.isArray(r.customers) ? r.customers[0] : r.customers;
                const st = CHANNEL_STYLE[r.channel ?? ""] ?? { bg: "#f4f4f5", fg: "#3f3f46" };
                return (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 500, fontSize: 11.5 }}><Link href={`/penjualan/online/${r.id}`}>{r.no_struk ?? "Detail penjualan"}</Link></td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{fmtD(r.created_at)}</td>
                    <td>
                      <span
                        className="bge"
                        style={{ background: st.bg, color: st.fg, fontSize: 10 }}
                      >
                        {r.channel}
                      </span>
                    </td>
                    <td style={{ fontSize: 11.5 }}>{cust?.name ?? r.buyer_name ?? "—"}</td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{r.external_ref ?? "—"}</td>
                    <td style={{ textAlign: "right", fontSize: 11.5, fontWeight: 600 }}>{rp(Number(r.total))}</td>
                    <td style={{ textAlign: "right", fontSize: 11, color: "var(--tm)" }}>
                      {Number(r.komisi) > 0 ? rp(Number(r.komisi)) : "—"}
                    </td>
                    <td data-dilepas style={{ fontSize: 11, color: "var(--tm)" }}>{r.disbursed_at ? fmtD(r.disbursed_at) : "—"}</td>
                    <td>
                      {r.marketplace_status === "piutang" && belumCairTerlalu(r, hariIni) && (
                        <div data-lama style={{ color: "#b45309", fontSize: 10, marginBottom: 2 }}>
                          <i className="ti ti-alert-triangle" /> belum cair &gt; {BATAS_HARI_BELUM_CAIR} hari
                        </div>
                      )}
                      {r.marketplace_status === "piutang" ? (
                        <form action={tandaiCair} style={{ display: "flex", gap: 5, alignItems: "center" }}>
                          <input type="hidden" name="sale_id" value={r.id} />
                          <NumberInput
                            className="fi" type="number" name="nominal" min={1} step="any" required
                            placeholder="Dana cair" style={{ width: 110, padding: "3px 6px", fontSize: 10.5 }}
                          />
                          <button type="submit" className="btn-def" style={{ padding: "3px 9px", fontSize: 10.5 }}>
                            Tandai cair
                          </button>
                        </form>
                      ) : r.marketplace_status === "cair" ? (
                        <span className="bge g" style={{ fontSize: 10 }}>Cair</span>
                      ) : (
                        <span className="bge b" style={{ fontSize: 10 }}>Lunas</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>
                    {saringanAktif ? "Tidak ada order online sesuai saringan." : "Belum ada order online."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
