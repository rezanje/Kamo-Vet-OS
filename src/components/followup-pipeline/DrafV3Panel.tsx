import { DITAHAN_V3, DITUNDA_V3, PENSIUN_V3, SEGMEN_PILOT_V3, TEMPLATE_V3, VARIABEL_V3, isiNaskahV3, unitPengirim, type DataNaskahV3 } from "@/lib/followup-template-v3";
import { sapaan } from "@/lib/followup-sapaan";

// Draf Template Pesan v3 (hanya tampil; tidak mengubah naskah yang sedang dipakai). Pratinjau memakai data CONTOH, bukan pelanggan sungguhan.
const CONTOH: Omit<DataNaskahV3, "unit"> = { sapaan: sapaan("PAK HERI CIAWI"), hewan: "Mochi", alamat: "Jl. Contoh No. 1", telepon: null, tanggal: "2027-01-12", bulanTahun: "12/2025", jenisVaksin: "rabies", sisa: 2, nHari: 35 };

export function DrafV3Panel() {
  return (
    <section className="crm-sec" data-draf-v3 aria-label="Draf template v3" style={{ marginTop: 16, display: "grid", gap: 10 }}>
      <div style={{ fontWeight: 700, fontSize: 13.5 }}>Draf Template Pesan v3 (belum dipakai)</div>
      <div className="p2ban" role="note" style={{ background: "#fffbeb", color: "#92400e", fontSize: 11.5 }}>
        Semua draf NONAKTIF. Naskah di atas tetap yang dipakai kartu. Draf baru dinyalakan per segmen setelah Andri memberi go; pilot: {SEGMEN_PILOT_V3.join(", ")} di Cimanggu dan Ciawi. Tanpa baris STOP. Bagian yang datanya belum ada sengaja ditulis tanpa variabelnya.
      </div>
      {TEMPLATE_V3.map((t) => {
        const r = isiNaskahV3(t.teks, { ...CONTOH, unit: unitPengirim("Kamo Pets Clinic Ciawi", t.unit) });
        return (
          <div key={t.kodeDraf} data-draf={t.kodeDraf} style={{ borderTop: ".5px solid var(--bd)", paddingTop: 8, fontSize: 12.5 }}>
            <div><b>{t.segmen}</b> · {t.judul} · <code>{t.kodeDraf}</code> · pakai naskah saat ini <code>{t.kodeSaatIni}</code>{(SEGMEN_PILOT_V3 as readonly string[]).includes(t.segmen) ? " · PILOT" : ""} · DRAF</div>
            <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", margin: "4px 0", background: "#f9fafb", padding: 8, borderRadius: 8 }}>{r.teks}</pre>
            {t.catatan && <div style={{ fontSize: 11, color: "var(--td)" }}>{t.catatan}</div>}
          </div>
        );
      })}
      <div data-variabel-siap style={{ fontSize: 11.5 }}>
        <b>Variabel yang dipakai (tersedia sekarang):</b> {VARIABEL_V3.map((v) => v.v).join(" ")}
      </div>
      <div data-variabel-ditunda style={{ fontSize: 11.5 }}>
        <b>Variabel ditunda (data/keputusan belum ada):</b>
        <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{DITUNDA_V3.map((d) => <li key={d.v}><code>{d.v}</code> ({d.butuh}): {d.alasan}</li>)}</ul>
      </div>
      <div data-ditahan style={{ fontSize: 11.5 }}>
        <b>Ditahan / dipensiunkan:</b>
        <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
          {DITAHAN_V3.map((d) => <li key={d.segmen}><b>{d.segmen}</b>: {d.syarat.join(" ")}</li>)}
          {Object.entries(PENSIUN_V3).map(([k, v]) => <li key={k}><b>{k}</b> dipensiunkan, pengganti {v.join(" + ")} (belum dimatikan).</li>)}
        </ul>
      </div>
    </section>
  );
}
