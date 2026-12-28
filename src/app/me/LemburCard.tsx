import { durasiLembur, jamWib, lemburLupaPulang, type LemburSaya } from "@/lib/absen-lembur";
import { AbsenMandiri } from "./AbsenMandiri";
import { absenLembur } from "./actions";

const BADGE: Record<string, string> = { Berjalan: "b", Menunggu: "o", Disetujui: "g", Ditolak: "r" };

const tgl = (s: string) => new Date(s + "T00:00:00").toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "short" });

// Lembur = absen masuk lembur → absen pulang lembur + catatan. Tanpa absen lembur, jam tambahan tidak dihitung lembur.
export function LemburCard({
  riwayat, masihMasukBiasa, masukBiasaTerakhir, sekarangMs,
}: {
  riwayat: LemburSaya[];
  /** Absen masuk biasa belum ditutup: absen pulang dulu. */
  masihMasukBiasa: boolean;
  masukBiasaTerakhir: string | null;
  sekarangMs: number;
}) {
  const lupa = (l: LemburSaya) => l.status === "Berjalan" && !!l.waktu_mulai && lemburLupaPulang(l.waktu_mulai, sekarangMs, masukBiasaTerakhir);
  const berjalan = riwayat.find((l) => l.status === "Berjalan" && !lupa(l)) ?? null;

  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: "var(--posb)", letterSpacing: ".04em", marginBottom: 8 }}><i className="ti ti-clock-plus" /> LEMBUR</div>
      {berjalan ? (
        <>
          <div style={{ fontSize: 11.5, marginBottom: 8 }}>Lembur berjalan sejak jam <b>{jamWib(berjalan.waktu_mulai)}</b></div>
          <AbsenMandiri aksi={absenLembur} jenis="pulang" label="Absen Pulang Lembur" icon="ti-logout-2" warna="var(--am)"
            catatan={{ label: "Catatan lembur", placeholder: "mis. bantu stok opname sampai selesai" }} />
        </>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ fontSize: 10.5, color: "var(--tm)", flex: "1 1 200px" }}>
            {masihMasukBiasa
              ? "Kamu masih tercatat masuk kerja. Absen pulang dulu di atas, baru absen masuk lembur."
              : "Absen masuk lembur waktu mulai, absen pulang lembur waktu selesai. Jamnya dihitung otomatis, lalu disetujui HR/Admin."}
          </div>
          {!masihMasukBiasa && (
            <div style={{ marginLeft: "auto" }}>
              <AbsenMandiri aksi={absenLembur} jenis="masuk" label="Absen Masuk Lembur" icon="ti-login-2" />
            </div>
          )}
        </div>
      )}
      {riwayat.length > 0 && (
        <div style={{ marginTop: 10, borderTop: ".5px solid var(--bd)", paddingTop: 8, display: "flex", flexDirection: "column", gap: 7 }}>
          {riwayat.map((l) => (
            <div key={l.id} style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 11 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div>
                  <b>{tgl(l.tanggal)}</b>
                  {l.waktu_mulai && ` · ${jamWib(l.waktu_mulai)} - ${jamWib(l.waktu_selesai) ?? "?"}`}
                  {l.jam !== null && ` · ${durasiLembur(l.jam)}`}
                </div>
                {l.alasan && <div style={{ fontSize: 10.5, color: "var(--tm)" }}>{l.alasan}</div>}
                {lupa(l) && <div style={{ fontSize: 10.5, color: "var(--tm)" }}>Kabari HR jam pulang yang benar.</div>}
                {l.catatan_penyetuju && <div style={{ fontSize: 10.5, color: "var(--tm)" }}>Catatan HR: {l.catatan_penyetuju}</div>}
              </div>
              <span className={`bge ${lupa(l) ? "r" : BADGE[l.status] ?? "x"}`} style={{ whiteSpace: "nowrap" }}>{lupa(l) ? "Lupa absen pulang" : l.status}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
