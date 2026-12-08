// Kartu Dashboard "Target Omset Bulan Ini" (permintaan Andri, 8 Des 2026). Hanya tampilan; angkanya dari lib/target-omset(-server).
// Server component tanpa JavaScript klien. Arti status ditulis dengan kata + ikon (bukan warna saja), warna berkontras >= 4,5:1 di atas putih.
import Link from "next/link";
import type { KartuTargetOmset as Kartu } from "@/lib/target-omset-server";
import {
  HREF_TARGET, LABEL_STATUS, LABEL_STATUS_PENDEK, WARNA_STATUS, hitungLaju, namaBulan, persenTeks, rentangHariLabel, rp, rpJt, susunCabang,
  type DataTargetOmset, type Laju,
} from "@/lib/target-omset";

function Batang({ persen, waktu, warna, label }: { persen: number | null; waktu?: number; warna: string; label: string }) {
  const isi = Math.max(0, Math.min(100, persen ?? 0));
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(isi)}
      style={{ position: "relative", height: 10, borderRadius: 5, background: "var(--bd)", overflow: "hidden" }}>
      <div data-isi style={{ width: `${isi}%`, height: "100%", background: warna }} />
      {waktu !== undefined && (
        <div data-penanda-waktu title={`Hari ini = ${Math.round(waktu)}% dari bulan`} style={{ position: "absolute", top: 0, bottom: 0, left: `${Math.min(100, waktu)}%`, width: 2, background: "#0f172a" }} />
      )}
    </div>
  );
}

function Statistik({ label, nilai, sub, nama }: { label: string; nilai: string; sub?: string; nama: string }) {
  return (
    <div data-stat={nama} style={{ minWidth: 0, padding: "6px 9px", border: ".5px solid var(--bd)", borderRadius: 8, background: "#fff" }}>
      <div style={{ fontSize: 10.5, color: "var(--tm)", lineHeight: 1.25 }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 800, marginTop: 1 }}>{nilai}</div>
      {sub ? <div style={{ fontSize: 10, color: "var(--tm)", lineHeight: 1.25, marginTop: 1 }}>{sub}</div> : null}
    </div>
  );
}

function teksLajuDibutuhkan(l: Laju): { nilai: string; sub: string } {
  if (l.status === "tercapai") return { nilai: "—", sub: "Target sudah tercapai, tidak perlu dikejar lagi." };
  if (l.sisaTarget === null) return { nilai: "—", sub: "" };
  if (l.lajuDibutuhkan === null) return { nilai: rp(l.sisaTarget), sub: "Hari terakhir bulan ini: sisa target harus tercapai hari ini." };
  return { nilai: `${rp(l.lajuDibutuhkan)} / hari`, sub: `Sisa target ${rpJt(l.sisaTarget)} ÷ ${l.sisaHari} hari lagi. Laju sekarang ${rpJt(l.lajuSekarang)} / hari.` };
}

function PerCabang({ data }: { data: DataTargetOmset }) {
  const baris = susunCabang(data.cabang, data.hari);
  return (
    <div data-per-cabang style={{ marginTop: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 700, marginBottom: 4 }}>
        Per cabang <span style={{ fontWeight: 400, color: "var(--tm)", fontSize: 10 }}>· yang paling tertinggal di atas; garis hitam = posisi hari ini di bulan ini</span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: "6px 14px" }}>
        {baris.map((c) => {
          const w = WARNA_STATUS[c.laju.status];
          return (
            <div key={c.id} data-cabang={c.nama} data-status={c.laju.status} style={{ minWidth: 0 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 11 }}>
                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 600 }} title={c.nama}>{c.nama}</span>
                <span style={{ flexShrink: 0, fontWeight: 700, color: w.teks }}>{c.laju.persen === null ? "" : persenTeks(c.laju.persen)}</span>
              </div>
              <Batang persen={c.laju.persen} waktu={c.laju.persen === null ? undefined : c.laju.persenWaktu} warna={w.batang} label={`Pencapaian ${c.nama}`} />
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, fontSize: 10, color: "var(--tm)" }}>
                <span>{rpJt(c.omzet)}{c.target === null ? "" : ` dari ${rpJt(c.target)}`}</span>
                <span style={{ flexShrink: 0, fontWeight: 600, color: w.teks }}>{LABEL_STATUS_PENDEK[c.laju.status]}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function KartuTargetOmset({ kartu }: { kartu: Kartu }) {
  if (kartu === null) return null;
  const judul = (
    <div className="card-hd"><i className="ti ti-target" style={{ color: "var(--acc)" }} /> Target omset bulan ini</div>
  );
  if (kartu.galat !== undefined) {
    return (
      <div className="card" data-kartu="target-omset" role="alert" style={{ marginBottom: 13 }}>
        {judul}
        <p style={{ fontSize: 11.5, margin: 0, color: "#92400e" }}><i className="ti ti-alert-triangle" /> {kartu.galat}</p>
      </div>
    );
  }
  const { data, bolehIsi } = kartu;
  const bulan = namaBulan(data.periode);
  const rentang = rentangHariLabel(data.hari);
  const l = hitungLaju(data.omzetDibandingkan, data.target, data.hari);
  const w = WARNA_STATUS[l.status];

  if (l.status === "tanpa-target") {
    return (
      <div className="card" data-kartu="target-omset" data-status="tanpa-target" style={{ marginBottom: 13 }}>
        {judul}
        <div role="status" style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "8px 10px", borderRadius: 8, background: w.latar, color: w.teks }}>
          <i className={`ti ${w.ikon}`} style={{ fontSize: 16, marginTop: 1 }} />
          <div style={{ fontSize: 12 }}>
            <div style={{ fontWeight: 700 }}>Target {bulan.split(" ")[0]} belum diisi</div>
            <div style={{ marginTop: 2 }}>
              {bolehIsi
                ? <>Isi target omset bulan {bulan} di <Link href={HREF_TARGET} style={{ color: "#1d4ed8", fontWeight: 600 }}>Penjualan › Target</Link> supaya persen tercapai dan proyeksi akhir bulan muncul di sini.</>
                : <>Minta Owner atau Admin mengisi target omset bulan {bulan} di menu Penjualan › Target supaya persen tercapai dan proyeksi akhir bulan muncul di sini.</>}
            </div>
          </div>
        </div>
        <div data-omzet-saja style={{ marginTop: 8, fontSize: 11.5 }}>
          Omzet {rentang} (WIB): <b style={{ fontSize: 14 }}>{rp(data.omzetTotal)}</b>
          <span style={{ color: "var(--tm)" }}> · sama dengan kartu Ringkasan Transaksi (sudah dikurangi retur, struk batal tidak dihitung)</span>
        </div>
      </div>
    );
  }

  const adaCabangTanpaTarget = data.omzetTanpaTarget !== 0;
  return (
    <div className="card" data-kartu="target-omset" data-status={l.status} style={{ marginBottom: 13 }}>
      <div className="card-hd" style={{ flexWrap: "wrap" }}>
        <i className="ti ti-target" style={{ color: "var(--acc)" }} /> Target omset bulan ini
        <span style={{ fontWeight: 400, color: "var(--tm)", fontSize: 11 }}>· {bulan} · omzet {rentang} (WIB)</span>
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 10, flexWrap: "wrap", marginBottom: 6 }}>
        <div style={{ minWidth: 0 }}>
          <div data-omzet style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.15 }}>{rp(l.omzet)}</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>omzet sejauh ini, dari target <b data-target style={{ color: "var(--tx)" }}>{rp(l.target ?? 0)}</b></div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div data-persen style={{ fontSize: 22, fontWeight: 800, lineHeight: 1.15, color: w.teks }}>{persenTeks(l.persen)}</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>tercapai</div>
        </div>
      </div>

      <Batang persen={l.persen} waktu={l.persenWaktu} warna={w.batang} label="Pencapaian target omset bulan ini" />
      <div style={{ fontSize: 10, color: "var(--tm)", marginTop: 2 }}>Garis hitam = posisi hari ini di bulan ini ({persenTeks(l.persenWaktu)} waktu terpakai).</div>

      <div data-status-teks role="status" style={{ display: "flex", gap: 6, alignItems: "center", margin: "8px 0", padding: "6px 10px", borderRadius: 8, background: w.latar, color: w.teks, fontSize: 12, fontWeight: 700 }}>
        <i className={`ti ${w.ikon}`} style={{ fontSize: 15 }} /> {LABEL_STATUS[l.status]}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 8 }}>
        {l.status === "tercapai"
          ? <Statistik nama="sisa" label="Kelebihan di atas target" nilai={rp(l.lebihTarget ?? 0)} sub="Sisa target: Rp 0" />
          : <Statistik nama="sisa" label="Sisa target" nilai={rp(l.sisaTarget ?? 0)} sub={`${persenTeks(Math.max(0, Math.round((100 - (l.persen ?? 0)) * 10) / 10))} dari target belum terkejar`} />}
        <Statistik nama="hari" label="Hari berlalu / sisa" nilai={`${l.hariKe} / ${l.sisaHari} hari`} sub={`Bulan ini ${l.hariDalamBulan} hari; hari ini ikut dihitung walau belum selesai.`} />
        <Statistik nama="laju" label="Laju harian yang dibutuhkan" nilai={teksLajuDibutuhkan(l).nilai} sub={teksLajuDibutuhkan(l).sub} />
        <Statistik nama="proyeksi" label="Proyeksi akhir bulan" nilai={rp(l.proyeksi)}
          sub={`${persenTeks(l.persenProyeksi)} dari target, bila laju ${rpJt(l.lajuSekarang)} / hari bertahan (omzet ÷ ${l.hariKe} hari × ${l.hariDalamBulan} hari).`} />
      </div>

      {data.cabang.length > 1 && <PerCabang data={data} />}

      <div data-catatan style={{ marginTop: 10, fontSize: 10, color: "var(--tm)", lineHeight: 1.4 }}>
        Omzet = struk kasir + invoice klinik + faktur grosir yang tidak batal, sudah dikurangi retur/refund, tanggal 1 s/d hari ini (WIB) — sama dengan kartu Ringkasan Transaksi.{" "}
        Target = {data.dasar === "perusahaan" ? "target omset perusahaan" : "jumlah target omset per cabang"} yang diisi di{" "}
        {bolehIsi ? <Link href={HREF_TARGET} style={{ color: "#1d4ed8" }}>Penjualan › Target</Link> : "Penjualan › Target"}.
        {adaCabangTanpaTarget && ` Omzet ${rp(data.omzetTanpaTarget)} dari cabang yang belum punya target tidak ikut dihitung dalam persen di atas.`}
        {!data.semuaCabang && " Angka hanya untuk cabang yang boleh Anda lihat."}
      </div>
    </div>
  );
}
