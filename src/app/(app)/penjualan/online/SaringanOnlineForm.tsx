"use client";

import Link from "next/link";
import { CHANNELS } from "@/lib/online";
import { jagaEnterForm } from "@/lib/enter-tidak-simpan";
import { LABEL_STATUS_ONLINE, STATUS_ONLINE, type SaringanOnline } from "@/lib/online-ringkasan";

// Saringan daftar (GET). Enter di isian TIDAK mengirim form: saringan baru berlaku hanya lewat tombol "Terapkan".
export function SaringanOnlineForm({ saringan, aktif }: { saringan: SaringanOnline; aktif: boolean }) {
  return (
    <form method="get" action="/penjualan/online" aria-label="Saringan penjualan online" onKeyDownCapture={jagaEnterForm}
      style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end", marginBottom: 10 }}>
      <div className="fg" style={{ minWidth: 130 }}>
        <label className="flab" htmlFor="sar-dari">Dari tanggal</label>
        <input id="sar-dari" className="fi" type="date" name="dari" defaultValue={saringan.dari ?? ""} />
      </div>
      <div className="fg" style={{ minWidth: 130 }}>
        <label className="flab" htmlFor="sar-sampai">Sampai tanggal</label>
        <input id="sar-sampai" className="fi" type="date" name="sampai" defaultValue={saringan.sampai ?? ""} />
      </div>
      <div className="fg" style={{ minWidth: 130 }}>
        <label className="flab" htmlFor="sar-channel">Channel</label>
        <select id="sar-channel" className="fi" name="channel" defaultValue={saringan.channel ?? ""}>
          <option value="">Semua channel</option>
          {CHANNELS.map((c) => <option key={c} value={c}>{c === "WA" ? "WA / Transfer Manual" : c}</option>)}
        </select>
      </div>
      <div className="fg" style={{ minWidth: 130 }}>
        <label className="flab" htmlFor="sar-status">Status</label>
        <select id="sar-status" className="fi" name="status" defaultValue={saringan.status ?? ""}>
          <option value="">Semua status</option>
          {STATUS_ONLINE.map((s) => <option key={s} value={s}>{LABEL_STATUS_ONLINE[s]}</option>)}
        </select>
      </div>
      <button type="submit" className="btn-def"><i className="ti ti-filter" /> Terapkan</button>
      {aktif && <Link href="/penjualan/online" className="btn-def" style={{ textDecoration: "none" }}>Hapus saringan</Link>}
    </form>
  );
}
