// Tab "Nomor WA" (14 Des 2026): tiap cabang menyambungkan nomor WA-nya sendiri dengan scan barcode, tanpa bantuan developer.
// Cabang yang belum tersambung otomatis memakai nomor Pusat.
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SubmitButton } from "@/components/SubmitButton";
import { bolehKelolaMaster } from "@/lib/master-guard";
import { konfigurasiOpenWaApi, labelStatusSesi, openWa, type SesiOpenWa } from "@/lib/openwa";
import { aturAktifNomor, cekNomor, kirimTesNomor, putuskanNomor, sambungkanNomor } from "./nomor-actions";

type Baris = { id: string; branch_id: string | null; session_id: string | null; phone: string | null; status: string; is_active: boolean; checked_at: string | null; last_error: string | null };
type Cabang = { id: string; name: string; code: string | null };

const PESAN: Record<string, string> = {
  tersambung: "Nomor WA tersambung. Pesan cabang ini sekarang dikirim dari nomor tersebut.",
  dicek: "Status nomor diperbarui.",
  diputus: "Nomor WA diputus. Cabang ini memakai nomor Pusat sampai disambungkan lagi.",
  disimpan: "Pengaturan nomor tersimpan.",
  tes: "Pesan tes terkirim. Cek WhatsApp di nomor tujuan.",
};

const tampilNomor = (p: string | null) => (p ? `+${p.replace(/^(\d{2})(\d{3})(\d{4})(\d+)$/, "$1 $2-$3-$4")}` : "—");

/** Status + barcode terbaru untuk satu nomor (dibaca langsung dari server WA, tidak disimpan). */
async function bacaScan(baris: Baris | undefined, sesiLive: SesiOpenWa | undefined) {
  let qr: string | null = null;
  let status = sesiLive?.status ?? baris?.status ?? "belum";
  let catatan: string | null = null;
  if (baris?.session_id) {
    const sesi = await openWa.bacaSesi(baris.session_id);
    if (sesi.ok) {
      status = sesi.data.status;
      if (status === "qr_ready") {
        const kode = await openWa.qr(baris.session_id);
        if (kode.ok) qr = kode.data; else catatan = kode.reason;
      }
    } else catatan = sesi.reason;
  }
  return { qr, status, catatan };
}

function KartuScan({ scope, nama, qr, status, catatan }: { scope: string; nama: string } & Awaited<ReturnType<typeof bacaScan>>) {
  const label = labelStatusSesi(status);
  return (
    <div className="crm-sec" style={{ border: "1px solid #93c5fd" }}>
      <div style={{ fontSize: 12.5, fontWeight: 800, color: "#2563eb", marginBottom: 10 }}>SAMBUNGKAN NOMOR WA — {nama.toUpperCase()}</div>
      <div style={{ display: "flex", gap: 18, flexWrap: "wrap", alignItems: "flex-start" }}>
        <div style={{ width: 264, minHeight: 264, border: ".5px solid var(--bd)", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", background: "#fff", textAlign: "center", padding: 8 }}>
          {status === "ready" ? <div style={{ color: "#15803d", fontWeight: 700, fontSize: 13 }}><i className="ti ti-circle-check" style={{ fontSize: 40 }} /><br />Sudah tersambung</div>
            // eslint-disable-next-line @next/next/no-img-element
            : qr ? <img src={qr} alt={`Barcode WhatsApp ${nama}`} width={248} height={248} />
            : <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{status === "initializing" || status === "created" || status === "authenticating"
                ? "Barcode sedang disiapkan. Klik “Barcode baru” dalam beberapa detik."
                : "Barcode belum tersedia. Klik “Sambungkan ulang”."}</div>}
        </div>
        <div style={{ flex: "1 1 260px", fontSize: 12, lineHeight: 1.6 }}>
          <div style={{ marginBottom: 8 }}>Status: <span className={`bge ${label.warna}`}>{label.label}</span></div>
          <ol style={{ paddingLeft: 18, margin: "0 0 10px" }}>
            <li>Buka WhatsApp di HP cabang (nomor khusus cabang, bukan nomor pribadi).</li>
            <li>Ketuk titik tiga / Pengaturan → <b>Perangkat tertaut</b> → <b>Tautkan perangkat</b>.</li>
            <li>Arahkan kamera HP ke barcode di samping.</li>
            <li>Setelah HP menampilkan “tertaut”, klik <b>Sudah scan, cek status</b>.</li>
          </ol>
          <div style={{ fontSize: 10.5, color: "var(--tm)", marginBottom: 10 }}>Barcode berganti tiap beberapa puluh detik. Kalau gagal dipindai, klik “Barcode baru”. HP cabang harus tetap menyala & tersambung internet.</div>
          {catatan && <div style={{ fontSize: 11, color: "#b91c1c", marginBottom: 8 }}>{catatan}</div>}
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <form action={cekNomor}><input type="hidden" name="scope" value={scope} /><input type="hidden" name="dari_scan" value="1" /><SubmitButton className="btn-acc" icon="ti-refresh" pendingText="Memeriksa…">Sudah scan, cek status</SubmitButton></form>
            <Link href={`/pengaturan/wa-engine?tab=nomor&scan=${encodeURIComponent(scope)}`} className="btn-def"><i className="ti ti-qrcode" /> Barcode baru</Link>
            {status !== "qr_ready" && status !== "ready" && <form action={sambungkanNomor}><input type="hidden" name="scope" value={scope} /><SubmitButton className="btn-def" icon="ti-plug-connected" pendingText="Menyiapkan…">Sambungkan ulang</SubmitButton></form>}
            <Link href="/pengaturan/wa-engine?tab=nomor" className="btn-def">Tutup</Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export async function WaNomorPanel({ sp }: { sp: Record<string, string | undefined> }) {
  const supabase = await createClient();
  const bolehKelola = await bolehKelolaMaster();
  const server = konfigurasiOpenWaApi();
  const [{ data: rows }, { data: branches }, live] = await Promise.all([
    supabase.from("wa_senders").select("id, branch_id, session_id, phone, status, is_active, checked_at, last_error"),
    supabase.from("branches").select("id, name, code").eq("is_active", true).order("name"),
    server.siap ? openWa.daftarSesi() : Promise.resolve(null),
  ]);
  const baris = new Map(((rows ?? []) as Baris[]).map((r) => [r.branch_id ?? "pusat", r]));
  const sesiLive = new Map((live?.ok ? live.data : []).map((s) => [s.id, s]));
  const daftar: { scope: string; nama: string; ket?: string }[] = [
    { scope: "pusat", nama: "Pusat", ket: "Dipakai cabang yang belum punya nomor sendiri" },
    ...((branches ?? []) as Cabang[]).map((b) => ({ scope: b.id, nama: b.name, ket: b.code ?? undefined })),
  ];
  const scan = sp.scan ? daftar.find((d) => d.scope === sp.scan) : undefined;
  const dataScan = scan && bolehKelola && server.siap ? await bacaScan(baris.get(scan.scope), sesiLive.get(baris.get(scan.scope)?.session_id ?? "")) : null;
  const siapTes = daftar.filter((d) => { const r = baris.get(d.scope); return !!r?.session_id && (sesiLive.get(r.session_id)?.status ?? r.status) === "ready"; });
  const tersambung = daftar.filter((d) => { const r = baris.get(d.scope); return r?.is_active && (sesiLive.get(r.session_id ?? "")?.status ?? r.status) === "ready"; }).length;

  return (
    <>
      {sp.error && <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {sp.error}</div>}
      {sp.success && PESAN[sp.success] && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> {PESAN[sp.success]}</div>}
      {!server.siap && <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}><i className="ti ti-info-circle" /> Server WA belum dipasang. Tombol sambungkan aktif setelah server WA siap.</div>}
      {server.siap && live && !live.ok && <div className="p2ban" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}><i className="ti ti-info-circle" /> {live.reason} Status di bawah adalah pemeriksaan terakhir.</div>}

      {scan && dataScan && <KartuScan scope={scan.scope} nama={scan.nama} {...dataScan} />}

      <div className="crm-sec" style={{ marginBottom: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 10, gap: 8, flexWrap: "wrap" }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: "#2563eb" }}>NOMOR WA PENGIRIM PER CABANG</div>
          <div style={{ fontSize: 11, color: "var(--tm)" }}>{tersambung} dari {daftar.length} tersambung</div>
        </div>
        <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 10 }}>Pesan otomatis (pengingat, struk, tagihan) dikirim dari nomor cabang pelanggan. Cabang yang belum tersambung atau dinonaktifkan memakai nomor Pusat.</div>
        <div style={{ overflowX: "auto" }}><table className="tbl" style={{ minWidth: 720 }}><thead><tr><th>Cabang</th><th>Nomor WA</th><th>Status</th><th>Dipakai kirim</th><th style={{ textAlign: "right" }}>Aksi</th></tr></thead><tbody>
          {daftar.map((d) => {
            const r = baris.get(d.scope);
            const live = r?.session_id ? sesiLive.get(r.session_id) : undefined;
            const status = live?.status ?? r?.status ?? "belum";
            const phone = live?.phone ?? r?.phone ?? null;
            const label = labelStatusSesi(r?.session_id ? status : "belum");
            return (
              <tr key={d.scope}>
                <td><div style={{ fontWeight: 700, fontSize: 12 }}>{d.nama}</div>{d.ket && <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{d.ket}</div>}</td>
                <td style={{ fontSize: 11.5 }}>{status === "ready" ? tampilNomor(phone) : "—"}</td>
                <td><span className={`bge ${label.warna}`}>{label.label}</span>{r?.last_error && status !== "ready" && <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>{r.last_error}</div>}</td>
                <td style={{ fontSize: 11 }}>{!r ? "—" : bolehKelola
                  ? <form action={aturAktifNomor}><input type="hidden" name="scope" value={d.scope} /><input type="hidden" name="aktif" value={r.is_active ? "0" : "1"} /><SubmitButton className="btn-def" pendingText="…">{r.is_active ? "Ya — matikan" : "Tidak — aktifkan"}</SubmitButton></form>
                  : r.is_active ? "Ya" : "Tidak"}</td>
                <td style={{ textAlign: "right" }}>{bolehKelola && server.siap && <div style={{ display: "inline-flex", gap: 6 }}>
                  {status !== "ready" && <form action={sambungkanNomor}><input type="hidden" name="scope" value={d.scope} /><SubmitButton className="btn-acc" icon="ti-qrcode" pendingText="Menyiapkan…">{r?.session_id ? "Sambungkan ulang" : "Sambungkan"}</SubmitButton></form>}
                  {r?.session_id && <form action={cekNomor}><input type="hidden" name="scope" value={d.scope} /><SubmitButton className="btn-def" icon="ti-refresh" pendingText="…">Cek</SubmitButton></form>}
                  {r?.session_id && status === "ready" && <form action={putuskanNomor}><input type="hidden" name="scope" value={d.scope} /><SubmitButton className="btn-def" icon="ti-plug-off" pendingText="…">Putuskan</SubmitButton></form>}
                </div>}</td>
              </tr>
            );
          })}
        </tbody></table></div>
        {bolehKelola && server.siap && siapTes.length > 0 && (
          <form action={kirimTesNomor} data-kirim-tes style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", marginTop: 12, fontSize: 11.5 }}>
            <b>Kirim pesan tes</b> dari
            <select name="scope" className="fi" defaultValue={siapTes[0].scope} style={{ width: "auto" }}>
              {siapTes.map((d) => <option key={d.scope} value={d.scope}>{d.nama}</option>)}
            </select>
            ke nomor
            <input name="tujuan" className="fi" inputMode="tel" placeholder="0812xxxx (nomor sendiri)" required style={{ width: 190 }} />
            <SubmitButton className="btn-def" icon="ti-send" pendingText="Mengirim…">Kirim tes</SubmitButton>
            <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Satu pesan singkat, hanya untuk mengecek nomor bisa mengirim.</span>
          </form>
        )}
      </div>
    </>
  );
}
