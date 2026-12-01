import { createClient } from "@/lib/supabase/server";
import { OkrError, muatAkses, muatCabang, muatDetail, muatKatalog, muatPic } from "@/lib/okr-server";
import { adalahUuid, formatNilai, namaBulan, tanggalPendek } from "@/lib/okr";
import { Banner, BarProgres, BarisTugas, FormArsip, FormItem, FormNilaiManual, FormTugasBaru, Galat, Kepala, LencanaSumber, RiwayatList, Sparkline, persenSeharusnya } from "@/components/okr/OkrUi";
import s from "@/components/okr/okr.module.css";

// Detail Key Result: nilai (otomatis/manual/ditimpa), tren harian, tugas (PIC, status, tenggat, report, nilai), ubah, arsip, riwayat.
export default async function KrPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  if (!adalahUuid(id)) return <Galat pesan="Key Result tidak dikenal." />;
  const supabase = await createClient();
  const akses = await muatAkses(supabase);
  if (!akses.lihat) return <div className="card"><p>Anda belum punya akses ke OKR.</p></div>;
  const { data: { user } } = await supabase.auth.getUser();
  try {
    const d = await muatDetail(supabase, "kr", id);
    const k = d.item;
    const induk = d.objective;
    const sendiri = `/okr/kr/${id}`;
    const kembali = induk ? `/okr/objective/${induk.id}` : "/okr";
    const [katalog, cabang, pic] = akses.kelola ? await Promise.all([muatKatalog(supabase), muatCabang(supabase), muatPic(supabase)]) : [[], [], []];
    const katalogMetrik = akses.kelola ? katalog.find((m) => m.key === k.metric_key) : undefined;
    return (
      <>
        <Kepala judul={k.nama} kembali={kembali} />
        <Banner error={sp.error} success={sp.success} />
        <section className={`card ${s.obj}`}>
          <div className={s.unit}>{induk ? `${induk.nama} · ` : ""}{namaBulan(k.bulan)}{k.arsip ? " · ARSIP" : ""}</div>
          <div className={s.meta}>
            Awal {formatNilai(k.start_value, k.satuan)} → target {formatNilai(k.target_value, k.satuan)} · {k.arah === "turun" ? "turun lebih baik" : "naik lebih baik"} · seharusnya hari ini {formatNilai(k.target_berjalan, k.satuan)}
          </div>
          <div style={{ fontSize: 22, fontWeight: 800, margin: "4px 0" }}>{k.nilai === null && k.metric_key ? <span className={s.meta}>belum ada data</span> : formatNilai(k.nilai, k.satuan)} <LencanaSumber item={k} /></div>
          <div style={{ maxWidth: 420 }}><BarProgres item={k} seharusnya={persenSeharusnya(k)} /></div>
          <div className={s.meta} style={{ marginTop: 6 }}>
            Sumber: {k.metric_key ? `metrik “${katalogMetrik?.label ?? k.metric_key}”${k.metric_cabang_ids?.length ? ` · ${k.metric_cabang_ids.length} cabang` : ""}${k.periode_dari ? ` · ${tanggalPendek(k.periode_dari)} s/d ${tanggalPendek(k.periode_sampai)}` : ""}` : k.metric_rencana ? `manual (rencana metrik: ${k.metric_rencana})` : "manual"}
            {k.tanggal_nilai ? ` · nilai sistem per ${tanggalPendek(k.tanggal_nilai)}` : ""} · tren: <Sparkline tren={k.tren} warna={k.warna} />
          </div>
          {katalogMetrik && <div className={s.meta} style={{ marginTop: 4 }}>Definisi: {katalogMetrik.definisi}</div>}
        </section>

        {akses.kelola && !k.arsip && <FormNilaiManual item={k} kembali={sendiri} kunci={crypto.randomUUID()} />}

        <section className="card" style={{ padding: "10px 12px", margin: "10px 0" }} aria-label="Tugas">
          <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Tugas ({(d.tugas ?? []).filter((t) => !t.archived_at).length})</h3>
          {(d.tugas ?? []).length === 0 && <div className={s.kosong}>Belum ada tugas.</div>}
          {(d.tugas ?? []).map((t) => <BarisTugas key={t.id} t={t} kelola={akses.kelola} saya={!!user && t.pic_user_id === user.id} pic={pic} kembali={sendiri} kunci={crypto.randomUUID()} />)}
          {akses.kelola && !k.arsip && (
            <details style={{ marginTop: 8 }}><summary style={{ cursor: "pointer", fontWeight: 600, fontSize: 13 }}><i className="ti ti-plus" /> Tambah tugas</summary>
              <div style={{ marginTop: 6 }}><FormTugasBaru krId={id} pic={pic} kembali={sendiri} kunci={crypto.randomUUID()} /></div></details>
          )}
        </section>

        {akses.kelola && !k.arsip && (
          <details className="card" style={{ padding: "10px 12px", marginBottom: 10 }}>
            <summary style={{ cursor: "pointer", fontWeight: 700, fontSize: 14 }}>Ubah Key Result (nama, satuan, awal, target, arah, PIC, sumber nilai)</summary>
            <div style={{ marginTop: 8 }}><FormItem tipe="kr" item={k} bulan={k.bulan} katalog={katalog} cabang={cabang} pic={pic} kembali={sendiri} kunci={crypto.randomUUID()} /></div>
          </details>
        )}
        {akses.kelola && <div style={{ margin: "10px 0" }}><FormArsip tipe="kr" id={id} arsip={k.arsip} kembali={sendiri} kunci={crypto.randomUUID()} label="Key Result" /></div>}

        <section className="card" style={{ padding: "10px 12px", marginBottom: 10 }} aria-label="Snapshot harian">
          <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Nilai per hari</h3>
          {d.snapshot.length === 0 ? <div className={s.kosong}>Belum ada snapshot. Tekan “Perbarui dari data sistem” di halaman OKR.</div> : (
            <div className={s.tabel}><table className="tbl"><thead><tr><th>Tanggal</th><th className={s.angka}>Nilai</th><th className={s.angka}>Dari sistem</th><th>Sumber</th><th className={s.angka}>Awal saat itu</th><th className={s.angka}>Target saat itu</th></tr></thead>
              <tbody>{[...d.snapshot].reverse().slice(0, 40).map((x) => <tr key={x.tanggal}><td>{tanggalPendek(x.tanggal)}</td><td className={s.angka}>{formatNilai(x.nilai, k.satuan)}</td><td className={s.angka}>{formatNilai(x.otomatis, k.satuan)}</td><td>{x.sumber}</td><td className={s.angka}>{formatNilai(x.start, k.satuan)}</td><td className={s.angka}>{formatNilai(x.target, k.satuan)}</td></tr>)}</tbody></table></div>
          )}
        </section>

        <section className="card" style={{ padding: "10px 12px" }} aria-label="Riwayat perubahan">
          <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>Riwayat perubahan</h3>
          <RiwayatList riwayat={d.riwayat} />
        </section>
      </>
    );
  } catch (e) {
    return <><Kepala judul="Key Result" kembali="/okr" /><Galat pesan={e instanceof OkrError ? e.message : "Key Result belum dapat dimuat."} /></>;
  }
}
