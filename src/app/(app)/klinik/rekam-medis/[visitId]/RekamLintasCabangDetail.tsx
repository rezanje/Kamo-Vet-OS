import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { LABEL_IMPOR, LABEL_RAWAT_INAP } from "@/lib/riwayat-pasien";
import type { RekamLintasCabang } from "@/lib/riwayat-pasien-server";
import { IsiKunjunganRiwayat } from "../pasien/[petId]/RiwayatPasienView";

/**
 * Rekam medis kunjungan cabang LAIN (Andri 28 Nov 2026: rekam medis harus muncul di semua cabang untuk semua peran klinik).
 * Baca saja: tanpa form, simpan, adendum, tagihan, persetujuan, atau rawat inap. Mengubah tetap dari cabang kunjungan itu
 * (database menolak penulisan lintas cabang). Hanya isi klinis; harga/tagihan cabang lain tidak dibaca.
 */
export function RekamLintasCabangDetail({ data }: { data: Extract<RekamLintasCabang, { status: "ada" }> }) {
  const { kunjungan: k, hewan, pemilik, petId, cabangNama } = data;
  const tanggal = new Date(k.tanggal).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta", day: "2-digit", month: "long", year: "numeric",
  });
  const jenis = [hewan.jenis, hewan.ras].filter(Boolean).join(" · ");
  const sub = [cabangNama ?? (k.impor ? "Riwayat impor (tanpa cabang)" : null), k.dokter, k.poli].filter(Boolean).join(" · ");
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
        <BackLink href="/klinik/rekam-medis" className="back-btn"><i className="ti ti-arrow-left" /> Rekam medis</BackLink>
        {petId && (
          <>
            <span style={{ color: "var(--td)" }}>·</span>
            <Link href={`/klinik/rekam-medis/pasien/${petId}`} style={{ fontSize: 12, fontWeight: 600 }}>Riwayat {hewan.nama}</Link>
          </>
        )}
      </div>
      <div className="pg-hd" style={{ marginBottom: 2 }}>REKAM MEDIS</div>
      <div className="pg-sub" style={{ marginBottom: 12 }}>
        {hewan.nama}{jenis ? ` · ${jenis}` : ""} · {pemilik.nama?.trim() || "—"}{pemilik.telepon ? ` · ${pemilik.telepon}` : ""}
      </div>
      <div role="note" className="p2ban" style={{ marginBottom: 12 }} data-testid="rekam-lintas-cabang">
        Rekam medis {cabangNama ? `cabang ${cabangNama}` : "cabang lain"} · baca saja. Mengubah, menambah item, persetujuan, rawat inap,
        dan tagihan hanya bisa dari cabang kunjungan itu.
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div style={{ padding: "14px 14px 0" }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <b style={{ fontSize: 15 }}>{tanggal}</b>
            {k.impor && <span className="bge" title="Riwayat hasil impor data lama" style={{ fontSize: 9.5 }}>{LABEL_IMPOR}</span>}
            {k.rawatInap && <span className="bge o" style={{ fontSize: 9.5 }}>{LABEL_RAWAT_INAP}{k.rawatInap.aktif ? " · masih dirawat" : ""}</span>}
            {k.diarsipkan && <span className="bge" style={{ fontSize: 9.5 }}>Diarsipkan</span>}
          </div>
          {sub && <div style={{ fontSize: 11, color: "var(--tm)", marginTop: 2 }}>{sub}</div>}
          <div style={{ fontSize: 12, marginTop: 6 }}><span style={{ color: "var(--td)" }}>Keluhan: </span>{k.keluhan ?? "—"}</div>
        </div>
        <IsiKunjunganRiwayat k={k} bisaDibuka={false} tanpaTombol />
      </div>
    </>
  );
}
