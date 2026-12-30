import Link from "next/link";
import { ListPagination } from "@/components/ListPagination";
import { BuatDaftarPanel } from "@/components/followup-pipeline/BuatDaftarPanel";
import { DaftarPanel } from "@/components/followup-pipeline/DaftarPanel";
import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { FILTER_STATUS, HALAMAN_PIPELINE, LABEL_HUBUNGI_NONAKTIF, PER_HALAMAN, argumenKerja, bacaFilterKerja, queryKerja, type DaftarKerja } from "@/lib/followup-pipeline";
import { muat, muatStatus, pesanAkses } from "@/lib/followup-pipeline-server";
import { infoHalaman } from "@/lib/pagination";
import { createClient } from "@/lib/supabase/server";
import { buatKasusAksi, tugaskanAksi, tutupKasusAksi } from "./actions";

type Sp = Record<string, string | string[] | undefined>;
type Konfigurasi = { segmen: { kode: string; nama: string }[]; cabang: { cabang_id: string; nama: string; aktif: boolean }[]; petugas: { user_id: string; nama: string; aktif: boolean; cabang: string[] }[] };

function Hitung({ judul, nilai, catatan }: { judul: string; nilai: number; catatan?: string }) {
  return (
    <div className="crm-sec" style={{ margin: 0, padding: "10px 12px", minWidth: 120, flex: "1 1 120px" }}>
      <div style={{ fontSize: 9.5, color: "var(--td)", textTransform: "uppercase", letterSpacing: 0.3 }}>{judul}</div>
      <div style={{ fontSize: 19, fontWeight: 800 }}>{nilai.toLocaleString("id-ID")}</div>
      {catatan && <div style={{ fontSize: 10.5, color: "var(--td)" }}>{catatan}</div>}
    </div>
  );
}

// Dua tab: "Perlu dikerjakan" (belum disentuh, atau sudah menunggu terlalu lama / janji lewat) dan "Sedang menunggu" (sudah dihubungi, menunggu balasan atau kedatangan; kembali otomatis).
// Aturannya ada di database (fu_menunggu); halaman hanya meminta saringan 'perlu' / 'menunggu' dan menampilkan jumlahnya.
// Daftar kerja: siapa yang perlu dihubungi hari ini. Petugas (kepala toko / admin cabang) hanya melihat pelanggan cabangnya; Owner/Admin Umum melihat semua cabang pilot.
// Nomor di tabel selalu tersamar; nomor lengkap hanya di kartu (dicatat di audit) untuk petugas yang ditugaskan, Owner, atau Admin Umum.
export default async function PipelineFollowUpPage({ searchParams }: { searchParams: Promise<Sp> }) {
  const f = bacaFilterKerja(await searchParams);
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  const status = st.ok ? st.data : null;
  const tolak = pesanAkses(status);
  const manajer = !!status?.boleh_kelola;
  if (!st.ok || tolak || !status) {
    return (<><Judul teks="Pipeline Follow-up" /><Galat pesan={st.ok ? tolak ?? "Tidak bisa dimuat." : st.pesan} /></>);
  }
  const bacaDaftar = (hal: number) => muat<DaftarKerja>(supabase, "followup_daftar_kerja", argumenKerja(f, hal));
  let d = await bacaDaftar(f.hal);
  if (d.ok && f.hal > 1 && infoHalaman(f.hal, d.data.total, PER_HALAMAN).page !== f.hal) d = await bacaDaftar(1);
  const konf = manajer || status.boleh_ringkasan ? await muat<Konfigurasi>(supabase, "followup_konfigurasi") : null;
  const k = konf?.ok ? konf.data : null;
  const pc = d.ok ? d.data.penghitung : {};
  // Database lama (sebelum daftar bersih) belum punya penghitung perlu/menunggu: jatuh kembali ke jumlah status lama, tanpa NaN.
  const jumlahTerbuka = (pc.terdeteksi ?? 0) + (pc.ditugaskan ?? 0) + (pc.dihubungi ?? 0) + (pc.tertarik_janji ?? 0);
  const perlu = pc.perlu ?? jumlahTerbuka;
  const menunggu = pc.menunggu ?? 0;
  const tab = (status: string) => `${HALAMAN_PIPELINE}${queryKerja({ ...f, status, hal: 1 })}`;
  const tabs = [{ id: "perlu", label: "Perlu dikerjakan", n: perlu }, { id: "menunggu", label: "Sedang menunggu", n: menunggu }];
  const bolehTutup = status.level === "owner" || status.level === "admin_umum";
  const pageInfo = infoHalaman(f.hal, d.ok ? d.data.total : 0, PER_HALAMAN);

  return (
    <>
      <Judul teks="Pipeline Follow-up" />
      <PipelineTab aktif="kerja" manajer={manajer} ringkasan={status.boleh_ringkasan} owner={status.level === "owner"} />
      <div className="p2ban" role="note" style={{ background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e", marginBottom: 12, fontSize: 11.5 }}>
        <i className="ti ti-info-circle" /> Tahap 1: sistem belum mengirim WhatsApp. {LABEL_HUBUNGI_NONAKTIF}. Buka kartu pelanggan, salin naskah atau buka WhatsApp Anda sendiri, kirim satu per satu, lalu catat hasilnya. Tidak ada kirim massal.
      </div>
      {!d.ok && <Galat pesan={d.pesan} />}
      {manajer && k && <div style={{ marginBottom: 12 }}><BuatDaftarPanel cabang={k.cabang.filter((c) => c.aktif)} segmen={k.segmen} buat={buatKasusAksi} /></div>}
      {d.ok && (
        <>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <Hitung judul="Perlu dikerjakan" nilai={perlu} />
            <Hitung judul="Sedang menunggu" nilai={menunggu} catatan="sudah dihubungi" />
            <Hitung judul="Jatuh tempo hari ini" nilai={pc.hari_ini ?? 0} />
            <Hitung judul="Tugas saya" nilai={pc.milik_saya ?? 0} />
            <Hitung judul="Datang" nilai={(pc.datang ?? 0) + (pc.ulang ?? 0)} catatan="dalam 14 hari" />
          </div>
          <nav aria-label="Daftar kerja" style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
            {tabs.map((x) => (
              <Link key={x.id} href={tab(x.id)} prefetch={false} className="back-btn" aria-current={f.status === x.id ? "page" : undefined}
                style={f.status === x.id ? { background: "#eff6ff", color: "#2563eb", borderColor: "#bfdbfe", fontWeight: 700 } : undefined}>{x.label} <span>{x.n.toLocaleString("id-ID")}</span></Link>
            ))}
          </nav>
          {f.status === "menunggu" && <div className="p2ban" role="note" style={{ marginBottom: 10, fontSize: 11.5 }}><i className="ti ti-clock" /> Pelanggan di sini sudah dihubungi dan sedang ditunggu balasannya atau kedatangannya. Mereka kembali otomatis ke Perlu dikerjakan setelah jeda kontak berlalu atau hari janji lewat, atau langsung bila ada catatan baru. Sudah selesai? Centang lalu Tutup kasus.</div>}
          {/* Saringan = formulir GET: Enter hanya memuat ulang daftar, tidak menulis apa pun. */}
          <form method="get" className="crm-sec" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "end", marginBottom: 12 }}>
            {k && <label style={{ fontSize: 12 }}>Cabang<select name="cabang" defaultValue={f.cabang} style={{ display: "block" }}><option value="">Semua cabang</option>{k.cabang.map((c) => <option key={c.cabang_id} value={c.cabang_id}>{c.nama}</option>)}</select></label>}
            <label style={{ fontSize: 12 }}>Segmen<select name="segmen" defaultValue={f.segmen} style={{ display: "block" }}><option value="">Semua segmen</option>{(k?.segmen ?? Object.keys(d.data.per_segmen).map((x) => ({ kode: x, nama: x }))).map((s) => <option key={s.kode} value={s.kode}>{s.kode}{s.nama !== s.kode ? ` · ${s.nama}` : ""}{d.data.per_segmen[s.kode] ? ` (${d.data.per_segmen[s.kode]})` : ""}</option>)}</select></label>
            <label style={{ fontSize: 12 }}>Status<select name="status" defaultValue={f.status} style={{ display: "block" }}>{FILTER_STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select></label>
            <label style={{ fontSize: 12, display: "flex", gap: 4, alignItems: "center" }}><input type="checkbox" name="saya" value="1" defaultChecked={f.saya} /> Hanya tugas saya</label>
            {manajer && <label style={{ fontSize: 12 }}>Kelompok<select name="kontrol" defaultValue={f.kontrol} style={{ display: "block" }}><option value="tanpa">Kerja (tanpa pembanding)</option><option value="saja">Pembanding saja</option><option value="semua">Semua</option></select></label>}
            <button type="submit" className="back-btn"><i className="ti ti-filter" /> Terapkan</button>
          </form>
          <DaftarPanel baris={d.data.baris} bolehTugaskan={manajer || status.level === "admin_pusat"} petugas={(k?.petugas ?? []).filter((p) => p.aktif)} tugaskan={tugaskanAksi} bolehTutup={bolehTutup} tutup={tutupKasusAksi} />
          <div style={{ marginTop: 10 }}>
            <ListPagination path={HALAMAN_PIPELINE} query={Object.fromEntries(new URLSearchParams(queryKerja(f, {}).replace(/^\?/, "")).entries())} total={d.data.total} pageInfo={pageInfo} />
          </div>
          <div style={{ fontSize: 11, color: "var(--td)", marginTop: 8 }}>Data per {d.data.hari}. Segmen grooming mengikuti <Link href="/crm/grooming-loyalti/segmen">Segmen Grooming</Link> (hanya baca).</div>
        </>
      )}
    </>
  );
}
