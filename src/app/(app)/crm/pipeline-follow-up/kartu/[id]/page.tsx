import Link from "next/link";
import { KartuAksi } from "@/components/followup-pipeline/KartuAksi";
import { Galat, Judul } from "@/components/followup-pipeline/PipelineTab";
import { HALAMAN_PIPELINE, adalahUuid, ringkasAlasan, tanggalPendek, type Kartu } from "@/lib/followup-pipeline";
import { muat, muatStatus, pesanAkses } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";
import { ambilAksi, catatAksiAksi, catatKontakAksi, tutupKasusAksi } from "../../actions";

const HASIL_LABEL: Record<string, string> = { terkirim: "Terkirim", tidak_dibalas: "Tidak dibalas", tertarik: "Tertarik", janji_datang: "Janji datang", nanti: "Nanti", tidak_berminat: "Tidak berminat", nomor_salah: "Nomor salah", stop: "STOP" };

// Kartu pelanggan. Membuka kartu = tercatat di audit (siapa, kapan, kasus mana). Nomor lengkap hanya bila Anda petugas yang ditugaskan, Owner, atau Admin Umum.
export default async function KartuPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  const tolak = pesanAkses(st.ok ? st.data : null);
  if (!st.ok || tolak) return (<><Judul teks="Kartu pelanggan" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? tolak ?? "" : st.pesan} /></>);
  if (!adalahUuid(id)) return (<><Judul teks="Kartu pelanggan" balik={HALAMAN_PIPELINE} /><Galat pesan="Kasus tidak ditemukan." /></>);
  const r = await muat<Kartu>(supabase, "followup_buka_kartu", { p_kasus: id });
  if (!r.ok) return (<><Judul teks="Kartu pelanggan" balik={HALAMAN_PIPELINE} /><Galat pesan={r.pesan} /></>);
  const k = r.data;
  return (
    <>
      <Judul teks={`Kartu pelanggan · ${k.nama}`} balik={HALAMAN_PIPELINE} />
      <div className="crm-sec" style={{ marginBottom: 12 }}>
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", alignItems: "baseline" }}>
          <b style={{ fontSize: 15 }}>{k.nama}</b>
          <span data-nomor style={{ fontSize: 13 }}>{k.nomor_penuh_boleh && k.nomor_penuh ? k.nomor_penuh : k.hp ?? "-"}</span>
          {!k.nomor_penuh_boleh && <span style={{ fontSize: 11, color: "var(--td)" }}>Nomor lengkap hanya untuk petugas yang ditugaskan.</span>}
        </div>
        <dl className="fu-facts" style={{ marginTop: 8 }}>
          <dt>Hewan</dt><dd>{k.hewan ?? "-"}</dd>
          <dt>Alasan masuk daftar</dt><dd>{k.segmen} · {k.segmen_nama}{ringkasAlasan(k.alasan, k.perkiraan) ? ` — ${ringkasAlasan(k.alasan, k.perkiraan)}` : ""}</dd>
          <dt>Cabang</dt><dd>{k.cabang}{k.alamat ? ` · ${k.alamat}` : ""}{k.telepon_cabang ? ` · ${k.telepon_cabang}` : ""}</dd>
          <dt>Status</dt><dd>{k.status} · dihubungi {k.jumlah_kontak}× · jatuh tempo {tanggalPendek(k.jatuh_tempo)}{k.janji_tanggal ? ` · janji ${tanggalPendek(k.janji_tanggal)}` : ""}</dd>
          <dt>Izin</dt><dd>{k.izin === "izin" ? "Izin" : k.izin === "stop" ? "STOP" : "Belum ada catatan izin"}</dd>
        </dl>
      </div>
      <KartuAksi kartu={k} catatAksi={catatAksiAksi} catatKontak={catatKontakAksi} ambil={ambilAksi} tutup={tutupKasusAksi} />
      <section className="crm-sec" style={{ marginTop: 12 }}>
        <b style={{ fontSize: 13 }}>Riwayat kontak</b>
        {k.riwayat.length === 0 && <div style={{ fontSize: 12, color: "var(--td)", marginTop: 4 }}>Belum ada.</div>}
        {k.riwayat.map((x, i) => <div key={i} style={{ borderTop: ".5px solid var(--bd)", padding: "6px 0", fontSize: 12 }}>{tanggalPendek(x.waktu)} · {x.jenis === "balasan" ? "balasan" : "kontak"} · {x.saluran} · <b>{HASIL_LABEL[x.hasil] ?? x.hasil}</b> · {x.oleh ?? "-"}{x.catatan ? ` — ${x.catatan}` : ""}</div>)}
      </section>
      <div style={{ fontSize: 11, marginTop: 8 }}><Link href={HALAMAN_PIPELINE}>Kembali ke daftar kerja</Link></div>
    </>
  );
}
