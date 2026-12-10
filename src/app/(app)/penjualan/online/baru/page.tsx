import { loadSaleReplacement } from "@/lib/sale-replacement";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { loadUnitOptions } from "@/lib/satuan";
import { OnlineForm } from "./OnlineForm";
import { readCompleteList } from "@/lib/checked-list";
import { muatGudangOrderOnline } from "@/lib/online-gudang";

export default async function OnlineBaruPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; replace_sale?: string; request_scope?:string; request_done?:string; success?: string }>;
}) {
  const { error, success, request_scope, request_done, replace_sale } = await searchParams;
  const supabase = await createClient();
  const replacement = await loadSaleReplacement(supabase, replace_sale);
  if (replacement && !replacement.channel) throw new Error("Gunakan kasir untuk pengganti penjualan toko.");
  const {data:{user}} = await supabase.auth.getUser();

  // Semua gudang aktif cabang mana pun (kecuali expired/transit) — Aldi 5 Nov 2026:
  // order online boleh langsung dari gudang petshop cabang.
  const [{ data: whRaw, error: whErr }, items, { data: initialCustomer }] = await Promise.all([
    muatGudangOrderOnline(supabase),
    readCompleteList<{ id: string; code: string; name: string; sell_price: number; item_type: string | null }>((from, to) => supabase.from("items").select("id, code, name, sell_price, item_type", { count: "exact" }).eq("is_active", true).order("name").order("id").range(from, to), "Daftar barang order online", { maxRows: null }),
    // Hanya pelanggan order sumber; pelanggan lain dicari di server sambil mengetik.
    replacement?.customer_id
      ? supabase.from("customers").select("id, name, phone").eq("id", replacement.customer_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  // `data` juga null kalau query gagal (RLS/jaringan) — bedakan dari "memang belum ada
  // gudang ONLINE" (M6), supaya operator tidak disuruh minta admin buat sesuatu yang sudah ada.
  if (whErr) console.error("[OnlineBaruPage] gagal query gudang online:", whErr);

  const warehouses = whRaw.filter(w => !replacement || w.branch_id === replacement.branch_id);

  const units = await loadUnitOptions(supabase, items.map(it => it.id));

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <BackLink href="/penjualan/online" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </BackLink>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Order Online Baru</span>
      </div>

      {success && <div className="p2ban">{success}</div>}
      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}

      {whErr ? (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> Gagal memuat daftar gudang. Coba muat ulang halaman;
          kalau masih gagal, hubungi admin.
        </div>
      ) : warehouses.length === 0 ? (
        <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#b45309" }}>
          <i className="ti ti-alert-triangle" /> Belum ada gudang aktif yang bisa dipakai. Minta admin
          membuat gudang cabang dulu sebelum mencatat order.
        </div>
      ) : (
        <OnlineForm
          replacement={replacement ?? undefined}
          userId={user?.id} confirmedScope={request_scope} confirmedKey={request_done}
          warehouses={warehouses}
          // E2: paket (Grup) dijual per satuan dasarnya saja; stok & HPP dari isi paket (database).
          items={items.map(({ item_type, ...it }) => ({...it, units: item_type === "Grup" ? (units.get(it.id) ?? []).slice(0, 1) : units.get(it.id) ?? []}))}
          initialCustomer={(initialCustomer ?? null) as { id: string; name: string; phone: string | null } | null}
        />
      )}
    </>
  );
}
