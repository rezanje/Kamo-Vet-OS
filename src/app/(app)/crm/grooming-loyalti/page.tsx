import Link from "next/link";
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { NumberInput } from "@/components/NumberInput";
import { simpanGroomingLoyalti } from "./actions";
import { GroomingLoyaltiTab } from "./GroomingLoyaltiTab";

type Item = { id: string; kode: string; nama: string; harga: number; kategori?: string };
type Promo = { id: string; nama: string; dari: string | null; sampai: string | null; aktif: boolean };
type Periode = { dari: string; sampai: string; catatan?: string };
type Setelan = {
  flag_rilis: boolean; aktif: boolean; berlaku: boolean; ambang: number; kedaluwarsa_hari: number; voucher_hari?: number | null; tanggal_mulai: string; periode_kecuali: Periode[]; nilai_min_stempel?: number;
  item_hitung: Item[]; item_gratis: Item[]; promo_kecuali: Promo[]; kandidat_item: Item[]; kandidat_promo: Promo[];
  riwayat: { at: string; aksi: string; oleh: string | null }[];
};
const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

export default async function GroomingLoyaltiPage({ searchParams }: { searchParams: Promise<{ error?: string; success?: string }> }) {
  const { error, success } = await searchParams;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user?.id ?? "").maybeSingle();
  if (!me || !["OWNER", "ADMIN", "ADMIN_UMUM"].includes(me.role)) redirect("/crm");
  const { data, error: errBaca } = await supabase.rpc("loyalti_grooming_baca_setting");
  if (errBaca || !data) {
    return (
      <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
        <i className="ti ti-alert-triangle" /> Pengaturan Grooming Loyalti belum tersedia (database belum diperbarui atau akses ditolak). Hubungi tim teknis.
      </div>
    );
  }
  const s = data as Setelan;
  const pilihHitung = new Set(s.item_hitung.map((i) => i.id)), pilihGratis = new Set(s.item_gratis.map((i) => i.id)), pilihPromo = new Set(s.promo_kecuali.map((p) => p.id));
  const kandidat = [...s.kandidat_item];
  for (const i of [...s.item_hitung, ...s.item_gratis]) if (!kandidat.some((k) => k.id === i.id)) kandidat.push(i);
  const periode: Periode[] = [...s.periode_kecuali, ...Array.from({ length: Math.max(2, 4 - s.periode_kecuali.length) }, () => ({ dari: "", sampai: "", catatan: "" }))];
  const kunci = randomUUID();
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/crm" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Grooming Loyalti</span>
      </div>
      <div style={{ marginBottom: 11 }}><GroomingLoyaltiTab aktif="pengaturan" bolehPengaturan /></div>
      {error && <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", marginBottom: 12 }}><i className="ti ti-alert-circle" /> {error}</div>}
      {success && <div className="p2ban" style={{ background: "#f0fdf4", border: ".5px solid #86efac", color: "#166534", marginBottom: 12 }}><i className="ti ti-check" /> Pengaturan tersimpan.</div>}
      <div className="p2ban" style={{ background: s.berlaku ? "#f0fdf4" : "#fffbeb", border: ".5px solid " + (s.berlaku ? "#86efac" : "#fcd34d"), color: s.berlaku ? "#166534" : "#92400e", marginBottom: 12 }}>
        <i className={`ti ${s.berlaku ? "ti-circle-check" : "ti-player-pause"}`} />{" "}
        {s.berlaku ? "Program BERJALAN: kasir dan klinik otomatis memberi grooming gratis."
          : !s.flag_rilis ? "Program belum dirilis (sakelar rilis sistem masih mati). Pengaturan boleh disiapkan dulu; tidak ada grooming gratis yang diberikan sampai sakelar rilis dinyalakan oleh tim teknis."
            : "Program dimatikan di bawah (kotak Aktifkan). Tidak ada grooming gratis yang diberikan."}
      </div>
      <form action={simpanGroomingLoyalti} className="crm-sec" style={{ maxWidth: 760 }}>
        <input type="hidden" name="kunci" value={kunci} />
        <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 10 }}>
          Satu pemilik hewan = satu kartu stempel (berapa pun hewan yang dibawa). Tiap grooming standar/basic satu hewan = satu stempel. Grooming ke-{s.ambang} gratis. Gratis diberikan sistem, bukan diketik kasir; biayanya dibukukan sebagai biaya promo.
        </div>
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
          <input type="checkbox" name="aktif" defaultChecked={s.aktif} /> <b>Aktifkan program Grooming Loyalti</b>
        </label>
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <div className="fg"><label className="flab" htmlFor="ambang">Grooming ke berapa yang gratis</label><NumberInput id="ambang" className="fi" type="number" name="ambang" min={2} max={100} defaultValue={s.ambang} required /></div>
          <div className="fg"><label className="flab" htmlFor="hari">Masa berlaku kartu (hari, dihitung dari stempel pertama)</label><NumberInput id="hari" className="fi" type="number" name="kedaluwarsa_hari" min={30} max={3650} defaultValue={s.kedaluwarsa_hari} required /></div>
          <div className="fg"><label className="flab" htmlFor="vhari">Masa berlaku kode voucher gratis (hari sejak terbit; kosong = sampai kartu berakhir)</label><NumberInput id="vhari" className="fi" type="number" name="voucher_hari" min={1} max={3650} defaultValue={s.voucher_hari ?? undefined} /></div>
          <div className="fg"><label className="flab" htmlFor="mulai">Tanggal mulai program{s.aktif ? "" : " (isi sendiri; tidak ada tanggal bawaan)"}</label><input id="mulai" className="fi" type="date" name="tanggal_mulai" defaultValue={s.aktif ? s.tanggal_mulai : ""} required /></div>
        </div>
        <div className="fg" style={{ marginBottom: 8 }}>
          <label className="flab" htmlFor="minstempel">Nilai minimum per stempel (Rp; WAJIB lebih dari 0 agar program aktif)</label>
          <NumberInput id="minstempel" className="fi" type="number" name="nilai_min_stempel" min={0} max={100000000} defaultValue={Number(s.nilai_min_stempel ?? 0)} />
          <div style={{ fontSize: 11, color: "var(--td)" }}>Grooming yang nilai per hewannya (setelah potongan) di bawah angka ini tidak menambah stempel, dan qty di bawah 1 tidak pernah menjadi stempel. Wajib diisi supaya stempel tidak bisa ditimbun lewat transaksi bernilai receh.</div>
        </div>
        <div style={{ fontSize: 11, color: "var(--td)", margin: "4px 0 12px" }}>Grooming sebelum tanggal mulai tidak dihitung dari riwayat sistem. Kartu yang masa berlakunya lewat hangus; kartu baru dibuka pada grooming berikutnya.</div>

        <fieldset style={{ border: ".5px solid var(--bd, #e5e7eb)", borderRadius: 8, padding: 10, marginBottom: 12 }}>
          <legend style={{ fontSize: 12, fontWeight: 600 }}>Item grooming yang DIHITUNG (hanya standar/basic)</legend>
          {kandidat.length === 0 && <div style={{ fontSize: 11 }}>Belum ada item jasa grooming aktif.</div>}
          {kandidat.map((i) => (
            <label key={i.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "2px 0" }}>
              <input type="checkbox" name="item_hitung" value={i.id} defaultChecked={pilihHitung.has(i.id)} /> {i.nama} <span style={{ color: "var(--td)" }}>({i.kode}{i.kategori ? ` · ${i.kategori}` : ""} · {rp(Number(i.harga))})</span>
            </label>
          ))}
        </fieldset>
        <fieldset style={{ border: ".5px solid var(--bd, #e5e7eb)", borderRadius: 8, padding: 10, marginBottom: 12 }}>
          <legend style={{ fontSize: 12, fontWeight: 600 }}>Item grooming yang boleh GRATIS</legend>
          <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 6 }}>Harus juga tercentang di daftar dihitung. Bila satu kunjungan membawa beberapa hewan, yang digratiskan adalah grooming TERMURAH dari daftar ini.</div>
          {kandidat.map((i) => (
            <label key={i.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "2px 0" }}>
              <input type="checkbox" name="item_gratis" value={i.id} defaultChecked={pilihGratis.has(i.id)} /> {i.nama} <span style={{ color: "var(--td)" }}>({rp(Number(i.harga))})</span>
            </label>
          ))}
        </fieldset>
        <fieldset style={{ border: ".5px solid var(--bd, #e5e7eb)", borderRadius: 8, padding: 10, marginBottom: 12 }}>
          <legend style={{ fontSize: 12, fontWeight: 600 }}>Promo yang TIDAK dihitung (mis. Grooming B1G1)</legend>
          <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 6 }}>Grooming yang memakai promo yang dicentang tidak menambah stempel, dan baris gratis dari promo itu tidak pernah dihitung.</div>
          {s.kandidat_promo.length === 0 && <div style={{ fontSize: 11 }}>Belum ada promo bernama grooming/B1G1.</div>}
          {s.kandidat_promo.map((p) => (
            <label key={p.id} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, padding: "2px 0" }}>
              <input type="checkbox" name="promo_kecuali" value={p.id} defaultChecked={pilihPromo.has(p.id)} /> {p.nama} <span style={{ color: "var(--td)" }}>({p.dari ?? "?"} s/d {p.sampai ?? "?"}{p.aktif ? "" : " · nonaktif"})</span>
            </label>
          ))}
        </fieldset>
        <fieldset style={{ border: ".5px solid var(--bd, #e5e7eb)", borderRadius: 8, padding: 10, marginBottom: 12 }}>
          <legend style={{ fontSize: 12, fontWeight: 600 }}>Periode tidak dihitung (SEMUA grooming pada rentang ini tidak menambah stempel)</legend>
          <div style={{ fontSize: 11, color: "var(--td)", marginBottom: 6 }}>Contoh baris: dari 2026-12-12 sampai 2026-12-12, catatan &quot;Hari Grooming B1G1&quot;. Kosongkan baris yang tidak dipakai.</div>
          {periode.map((p, i) => (
            <div key={i} style={{ display: "flex", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
              <input className="fi" type="date" name="periode_dari" defaultValue={p.dari} aria-label={`Periode ${i + 1} dari`} />
              <input className="fi" type="date" name="periode_sampai" defaultValue={p.sampai} aria-label={`Periode ${i + 1} sampai`} />
              <input className="fi" type="text" name="periode_catatan" defaultValue={p.catatan ?? ""} maxLength={200} placeholder="Catatan" aria-label={`Periode ${i + 1} catatan`} style={{ minWidth: 220 }} />
            </div>
          ))}
        </fieldset>
        <button type="submit" className="btn-def"><i className="ti ti-device-floppy" /> Simpan</button>
      </form>
      {s.riwayat.length > 0 && (
        <div className="crm-sec" style={{ maxWidth: 760, marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Riwayat perubahan pengaturan</div>
          {s.riwayat.map((r, i) => <div key={i} style={{ fontSize: 11 }}>{new Date(r.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} · {r.aksi} · {r.oleh ?? "-"}</div>)}
        </div>
      )}
    </>
  );
}
