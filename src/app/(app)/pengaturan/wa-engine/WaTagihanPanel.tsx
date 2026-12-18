import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/SubmitButton";
import { NumberInput } from "@/components/NumberInput";
import { statusPengirimWa } from "@/lib/wa-provider";
import { NAMA_HARI, PLACEHOLDER_TAGIHAN, kekuranganAturan, rupiah } from "@/lib/wa-tagihan";
import { bacaAturanBlast, bacaRekeningCabang, jalankanBlastTagihan, type HasilBlast } from "@/lib/wa-tagihan-server";
import { hapusRekeningCabang, jalankanBlastManual, simpanAturanBlast, simpanRekeningCabang } from "./tagihan-actions";

const PERAN = ["OWNER", "ADMIN", "ADMIN_UMUM", "FINANCE"];
const SUMBER: Record<string, string> = { klinik: "Klinik", ranap: "Rawat inap", reseller: "Faktur penjualan" };
const sukses: Record<string, string> = {
  aturan: "Pengaturan blast tagihan tersimpan.", rekening: "Rekening cabang tersimpan.", "rekening-hapus": "Rekening cabang dihapus.",
};

/** Tab "Blast tagihan" di halaman WA Engine (tanpa rute/menu baru). */
export async function WaTagihanPanel({ sp }: { sp: Record<string, string | undefined> }) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("role, is_active").eq("id", user.id).maybeSingle();
  const boleh = !!profile?.is_active && PERAN.includes(profile.role);
  if (!boleh) return <div className="p2ban" role="alert">Halaman ini hanya untuk Owner, Admin, Admin Umum, atau Finance.</div>;

  const [aturan, rekening, { data: cabang }, { data: logs }] = await Promise.all([
    bacaAturanBlast(supabase), bacaRekeningCabang(supabase),
    supabase.from("branches").select("id, name").eq("is_active", true).order("name"),
    supabase.from("whatsapp_message_log").select("id, phone, status, error, provider, created_at, customers(name), branches(name)")
      .eq("trigger_key", "billing_reminder").order("created_at", { ascending: false }).limit(30),
  ]);
  const kurang = kekuranganAturan(aturan);
  const pengirim = statusPengirimWa();
  const rekeningPer = new Map(rekening.map(r => [r.branch_id, r]));
  let pratinjau: HasilBlast | null = null; let pratinjauError: string | null = null;
  if (sp.pratinjau === "1") {
    try { pratinjau = await jalankanBlastTagihan(supabase, { dryRun: true }); }
    catch (error) { pratinjauError = error instanceof Error ? error.message : "Pratinjau belum bisa dibuat."; }
  }
  const one = <T,>(r: T | T[] | null | undefined) => (Array.isArray(r) ? r[0] : r) ?? null;

  return (
    <>
      {sp.error && <div className="p2ban" role="alert" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {sp.error}</div>}
      {sp.success && sukses[sp.success] && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> {sukses[sp.success]}</div>}
      {sp.success === "kirim" && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> Daftar disiapkan: {sp.created ?? 0} pesan menunggu di Antrian Kirim, {sp.held ?? 0} ditahan (STOP/izin), {sp.skip ?? 0} dilewati. Belum ada yang terkirim: tekan Kirim di Antrian Kirim.</div>}

      <div className="crm-sec">
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#16a34a", marginBottom: 8 }}>PENGIRIM WHATSAPP</div>
        <p role="status" style={{ fontSize: 12 }}>
          Pengirim utama: <b>{pengirim.provider === "openwa" ? "OpenWA (server sendiri)" : "Fonnte"}</b>{pengirim.alamat ? ` · ${pengirim.alamat}` : ""} —{" "}
          {pengirim.utamaSiap ? "sudah dikonfigurasi." : `belum siap (${pengirim.kurang.join(", ")} belum diisi admin).`}
          {pengirim.provider === "openwa" && (pengirim.cadangan ? " Cadangan Fonnte aktif bila OpenWA pasti gagal." : " Tanpa cadangan Fonnte.")}
        </p>
        <p style={{ fontSize: 10.5, color: "var(--tm)" }}>Pengirim diatur lewat env server (WA_PROVIDER, OPENWA_URL, OPENWA_API_KEY, OPENWA_SESSION_ID, FONNTE_TOKEN), bukan di halaman ini.</p>
      </div>

      <div className="crm-sec">
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#16a34a", marginBottom: 8 }}>ATURAN & TEMPLATE</div>
        {kurang.length > 0 && <div className="p2ban" role="note">Belum lengkap: {kurang.join(", ")}. Blast tidak akan jalan sebelum semuanya diisi dan saklar diaktifkan.</div>}
        <form action={simpanAturanBlast}>
          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 700, marginBottom: 12 }}>
            <input type="checkbox" name="is_enabled" defaultChecked={aturan.is_enabled} /> Siapkan daftar blast tagihan tiap hari kirim, ±09.00 WIB (tidak mengirim; admin menekan Kirim di Antrian Kirim)
          </label>
          <div className="frow" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 180px), 1fr))" }}>
            <div><label className="flab" htmlFor="min_days_overdue">Umur tagihan minimal (hari)</label><NumberInput id="min_days_overdue" className="fi" type="number" min={0} max={3650} name="min_days_overdue" defaultValue={aturan.min_days_overdue ?? ""} placeholder="mis. 7" /><small>Dihitung dari tanggal tagihan (faktur penjualan: jatuh tempo).</small></div>
            <div><label className="flab" htmlFor="repeat_every_days">Ulangi pengingat tiap (hari)</label><NumberInput id="repeat_every_days" className="fi" type="number" min={1} max={365} name="repeat_every_days" defaultValue={aturan.repeat_every_days ?? ""} placeholder="mis. 7" /></div>
            <div><label className="flab" htmlFor="max_reminders">Maksimal pengingat per tagihan</label><NumberInput id="max_reminders" className="fi" type="number" min={1} max={100} name="max_reminders" defaultValue={aturan.max_reminders ?? ""} placeholder="mis. 3" /></div>
            <div><label className="flab" htmlFor="min_amount">Sisa tagihan minimal (Rp)</label><NumberInput id="min_amount" className="fi" type="number" min={0} step={1} name="min_amount" defaultValue={aturan.min_amount ?? ""} placeholder="kosong = semua" /></div>
          </div>
          <div style={{ marginTop: 10 }}><div className="flab">Hari kirim</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>{[1, 2, 3, 4, 5, 6, 7].map(h => <label key={h} style={{ fontSize: 11.5 }}><input type="checkbox" name="send_weekdays" value={h} defaultChecked={aturan.send_weekdays?.includes(h)} /> {NAMA_HARI[h]}</label>)}</div></div>
          <div style={{ marginTop: 10 }}><div className="flab">Sumber tagihan</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, fontSize: 11.5 }}>
              <label><input type="checkbox" name="include_clinic" defaultChecked={aturan.include_clinic} /> Klinik (rawat jalan)</label>
              <label><input type="checkbox" name="include_inpatient" defaultChecked={aturan.include_inpatient} /> Rawat inap</label>
              <label><input type="checkbox" name="include_reseller" defaultChecked={aturan.include_reseller} /> Faktur penjualan (reseller)</label>
            </div></div>
          <div className="fg" style={{ marginTop: 10 }}><label className="flab" htmlFor="template">Template pesan</label>
            <textarea id="template" className="fi" name="template" rows={8} maxLength={2000} defaultValue={aturan.template ?? ""} placeholder={"Halo Kak {nama_pelanggan}, ...\n{daftar_tagihan}\nTotal {total_sisa}\nTransfer ke {bank} {no_rekening} a.n. {atas_nama}"} />
            <small>Kode yang bisa dipakai: {PLACEHOLDER_TAGIHAN.map(([k, d]) => <span key={k} title={d} style={{ marginRight: 6 }}><code>{k}</code></span>)}</small></div>
          <div style={{ marginTop: 10 }}><SubmitButton className="btn-acc" icon="ti-device-floppy" pendingText="Menyimpan…">Simpan pengaturan</SubmitButton></div>
        </form>
      </div>

      <div className="crm-sec">
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#16a34a", marginBottom: 8 }}>REKENING TUJUAN PER CABANG</div>
        <p style={{ fontSize: 10.5, color: "var(--tm)" }}>Pelanggan dari cabang tanpa rekening tidak dikirimi pengingat (tercatat &quot;dilewati&quot; di pratinjau).</p>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 640 }}><thead><tr><th>Cabang</th><th>Bank</th><th>No. rekening</th><th>Atas nama</th><th>Catatan</th><th /></tr></thead><tbody>
          {(cabang ?? []).map(b => { const r = rekeningPer.get(b.id); return <tr key={b.id}>
            <td style={{ fontSize: 11 }}>{b.name}</td>
            <td colSpan={5}><form action={simpanRekeningCabang} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
              <input type="hidden" name="branch_id" value={b.id} />
              <input className="fi" name="bank" defaultValue={r?.bank ?? ""} placeholder="Bank" aria-label={`Bank ${b.name}`} style={{ width: 90 }} required />
              <input className="fi" name="account_no" defaultValue={r?.account_no ?? ""} placeholder="No. rekening" aria-label={`Nomor rekening ${b.name}`} style={{ width: 140 }} required />
              <input className="fi" name="account_name" defaultValue={r?.account_name ?? ""} placeholder="Atas nama" aria-label={`Atas nama ${b.name}`} style={{ width: 160 }} required />
              <input className="fi" name="note" defaultValue={r?.note ?? ""} placeholder="Catatan (opsional)" aria-label={`Catatan ${b.name}`} style={{ width: 150 }} />
              <SubmitButton className="btn-def" pendingText="…">Simpan</SubmitButton>
              {r && <button className="btn-def" formAction={hapusRekeningCabang} formNoValidate>Hapus</button>}
            </form></td>
          </tr>; })}
        </tbody></table></div>
      </div>

      <div className="crm-sec">
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#16a34a", marginBottom: 8 }}>PRATINJAU HARI INI</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link href="/pengaturan/wa-engine?tab=tagihan&pratinjau=1#pratinjau" className="btn-def">Lihat siapa yang akan masuk daftar (tanpa kirim)</Link>
          <form action={jalankanBlastManual}><SubmitButton className="btn-acc" icon="ti-list-check" pendingText="Menyiapkan…" disabled={!aturan.is_enabled || kurang.length > 0}>Siapkan daftar sekarang</SubmitButton></form>
        </div>
        <div id="pratinjau" />
        {pratinjauError && <div className="p2ban" role="alert" style={{ marginTop: 8 }}>{pratinjauError}</div>}
        {pratinjau && <div style={{ marginTop: 10, fontSize: 11.5 }}>
          {pratinjau.kurang.length > 0 ? <p>Aturan belum lengkap: {pratinjau.kurang.join(", ")}.</p>
            : pratinjau.bukanHariKirim ? <p>Hari ini bukan hari kirim.</p>
            : <>
              <p><b>{pratinjau.kelompok.length}</b> pesan akan masuk Antrian Kirim · <b>{pratinjau.lewati.length}</b> dilewati.</p>
              {pratinjau.kelompok.map(k => <details key={`${k.customerId}:${k.branchId}`} style={{ borderTop: ".5px solid var(--bd)", padding: "6px 0" }}>
                <summary>{k.customerName} · {k.branchName} · {k.tagihan.length} tagihan · {rupiah(k.totalSisa)} · {k.phone}</summary>
                <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{k.tagihan.map(t => `${SUMBER[t.source]} ${t.refNo}`).join(", ")}</div>
                <pre style={{ whiteSpace: "pre-wrap", fontSize: 11, background: "#f8fafc", padding: 8, borderRadius: 6 }}>{k.message}</pre>
              </details>)}
              {pratinjau.lewati.length > 0 && <details><summary>Dilewati ({pratinjau.lewati.length})</summary>
                <ul style={{ fontSize: 11 }}>{pratinjau.lewati.map((l, i) => <li key={i}>{l.customerName} · {l.branchName} · {l.jumlahTagihan} tagihan — {l.alasan}</li>)}</ul></details>}
            </>}
        </div>}
      </div>

      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <div style={{ fontSize: 12.5, fontWeight: 800, color: "#16a34a", marginBottom: 8 }}>RIWAYAT PENGINGAT TAGIHAN</div>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 650 }}><thead><tr><th>Waktu</th><th>Pelanggan</th><th>Cabang</th><th>Nomor</th><th>Status</th><th>Lewat</th><th>Catatan</th></tr></thead><tbody>
          {(logs ?? []).map(l => <tr key={l.id}>
            <td style={{ fontSize: 10.5 }}>{new Date(l.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</td>
            <td style={{ fontSize: 11 }}>{one(l.customers as { name: string } | { name: string }[] | null)?.name ?? "—"}</td>
            <td style={{ fontSize: 11 }}>{one(l.branches as { name: string } | { name: string }[] | null)?.name ?? "—"}</td>
            <td style={{ fontSize: 11 }}>{l.phone}</td>
            <td><span className={`bge ${l.status === "sent" ? "g" : l.status === "failed" ? "r" : "b"}`}>{l.status === "sent" ? "Terkirim" : l.status === "failed" ? "Gagal" : "Antre"}</span></td>
            <td style={{ fontSize: 10.5 }}>{l.provider === "openwa" ? "OpenWA" : l.provider === "fonnte" ? "Fonnte" : "—"}</td>
            <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{l.error ?? "—"}</td>
          </tr>)}
          {(logs ?? []).length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", color: "var(--td)", padding: 18, fontSize: 11 }}>Belum ada pengingat tagihan.</td></tr>}
        </tbody></table></div>
      </div>
    </>
  );
}
