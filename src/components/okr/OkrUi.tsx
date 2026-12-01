import { NumberInput } from "@/components/NumberInput";
import Link from "next/link";
import { SubmitButton } from "@/components/SubmitButton";
import { BackLink } from "@/components/BackLink";
import { simpanKr, simpanObjective, simpanTugas, arsipkan, simpanNilaiManual } from "@/app/(app)/okr/actions";
import {
  GAYA_WARNA, LABEL_SATUAN, LABEL_UNIT, SATUAN_OKR, STATUS_TUGAS, UNIT_OKR, formatNilai, formatProgres, tanggalPendek, titikTren,
  type ItemOkr, type MetrikKatalog, type TugasOkr, type TitikTren,
} from "@/lib/okr";
import s from "./okr.module.css";

export type Cabang = { id: string; code: string; name: string };
export type Pic = { id: string; nama: string; peran: string };

export function Banner({ error, success }: { error?: string; success?: string }) {
  return (
    <>
      {error && <div className={`${s.banner} ${s.galat}`} role="alert">{error}</div>}
      {success && <div className={`${s.banner} ${s.ok}`} role="status">{success}</div>}
    </>
  );
}
export function Galat({ pesan }: { pesan: string }) { return <div className={`${s.banner} ${s.galat}`} role="alert">{pesan}</div>; }

export function Kepala({ judul, kembali }: { judul: string; kembali?: string }) {
  return (
    <div className={s.kepala}>
      {kembali && <BackLink href={kembali} className="back-btn" prefetch={false}><i className="ti ti-arrow-left" /> Kembali</BackLink>}
      <div className={s.judul}><i className="ti ti-target-arrow" /> {judul}</div>
    </div>
  );
}

export function Lencana({ teks, warna }: { teks: string; warna: keyof typeof GAYA_WARNA }) {
  const w = GAYA_WARNA[warna];
  return <span className={s.lencana} style={{ background: w.bg, color: w.fg }}>{teks}</span>;
}

export function LencanaSumber({ item }: { item: ItemOkr }) {
  if (item.sumber === "otomatis") return <span className={s.lencana} style={{ background: "#dbeafe", color: "#1e40af" }} title={item.tanggal_nilai ? `Dari data sistem, ${tanggalPendek(item.tanggal_nilai)}` : "Dari data sistem"}>Otomatis</span>;
  if (item.sumber === "ditimpa") return <span className={s.lencana} style={{ background: "#ffedd5", color: "#9a3412" }} title={item.manual_note ?? "Nilai otomatis ditimpa manual"}>Ditimpa manual</span>;
  return <span className={s.lencana} style={{ background: "#f3f4f6", color: "#374151" }}>Manual</span>;
}

/** Bar progres 0–100 (dijepit); penanda tipis = persentase "seharusnya hari ini". */
export function BarProgres({ item, seharusnya }: { item: ItemOkr; seharusnya?: number | null }) {
  const w = GAYA_WARNA[item.warna];
  const p = item.progres;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <div className={s.batang} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p === null ? undefined : Math.round(p)} aria-label={`Progres ${item.nama}`} style={{ flex: 1 }}>
        <div className={s.isi} style={{ width: `${p ?? 0}%`, background: w.bar }} />
        {seharusnya !== null && seharusnya !== undefined && <div className={s.penanda} style={{ left: `${Math.min(100, Math.max(0, seharusnya))}%` }} title="Seharusnya hari ini" />}
      </div>
      <span style={{ fontSize: 12, fontWeight: 700, minWidth: 44, textAlign: "right" }}>{formatProgres(item.progres_mentah)}</span>
    </div>
  );
}

export function Sparkline({ tren, warna }: { tren: TitikTren[]; warna: keyof typeof GAYA_WARNA }) {
  const t = titikTren(tren);
  if (t.length < 2) return <span className={s.meta} title="Perlu minimal 2 hari data">—</span>;
  const W = 64, H = 20, langkah = W / (t.length - 1);
  const d = t.map((y, i) => `${i === 0 ? "M" : "L"}${(i * langkah).toFixed(1)},${(H - 2 - y * (H - 4)).toFixed(1)}`).join(" ");
  return <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Tren harian"><path d={d} fill="none" stroke={GAYA_WARNA[warna].bar} strokeWidth={1.5} /></svg>;
}

/** Persentase "seharusnya hari ini" terhadap rentang awal→target (untuk penanda bar). */
export function persenSeharusnya(item: ItemOkr): number | null {
  const tb = item.target_berjalan, st = item.start_value, tg = item.target_value;
  if (tb === null || tg === null) return null;
  if (item.jenis === "kumulatif" && item.arah === "naik") return tg === 0 ? null : (tb / tg) * 100;
  if (st === null || st === tg) return null;
  return ((tb - st) / (tg - st)) * 100;
}

export function TabelKr({ krs }: { krs: ItemOkr[] }) {
  if (krs.length === 0) return <div className={s.kosong}>Belum ada Key Result.</div>;
  return (
    <div className={s.tabel}>
      <table className="tbl">
        <thead><tr><th>Key Result</th><th className={s.angka}>Awal</th><th className={s.angka}>Target</th><th className={s.angka}>Sekarang</th><th style={{ minWidth: 130 }}>Progres</th><th className={s.angka}>Seharusnya hari ini</th><th>Tren</th><th>Tugas</th></tr></thead>
        <tbody>
          {krs.map((k) => (
            <tr key={k.id} style={k.arsip ? { opacity: 0.55 } : undefined}>
              <td><Link href={`/okr/kr/${k.id}`} prefetch={false} style={{ fontWeight: 600, textDecoration: "none", color: "var(--tx)" }}>{k.nama}</Link>{k.arsip && <> <span className={s.lencana} style={{ background: "#f3f4f6", color: "#374151" }}>Arsip</span></>}
                <div className={s.meta}>{k.pic_label ? `PIC: ${k.pic_label}` : ""}{k.metric_cabang_ids?.length ? ` · ${k.metric_cabang_ids.length} cabang` : ""}</div></td>
              <td className={s.angka}>{formatNilai(k.start_value, k.satuan)}</td>
              <td className={s.angka}>{formatNilai(k.target_value, k.satuan)}</td>
              <td className={s.angka}>{k.nilai === null && k.metric_key ? <span className={s.meta}>belum ada data</span> : formatNilai(k.nilai, k.satuan)} <LencanaSumber item={k} /></td>
              <td><BarProgres item={k} seharusnya={persenSeharusnya(k)} /></td>
              <td className={s.angka}>{formatNilai(k.target_berjalan, k.satuan)}</td>
              <td><Sparkline tren={k.tren} warna={k.warna} /></td>
              <td>{k.tugas ? `${k.tugas.selesai}/${k.tugas.total}` : "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────────────────── form Objective / KR ─────────────────────────
export function FormItem({ tipe, item, bulan, unit, induk, katalog, cabang, pic, kembali, kunci }: {
  tipe: "objective" | "kr"; item: ItemOkr | null; bulan: string; unit?: string; induk?: string; katalog: MetrikKatalog[]; cabang: Cabang[]; pic: Pic[]; kembali: string; kunci: string;
}) {
  const baru = item === null;
  const aksi = tipe === "objective" ? simpanObjective : simpanKr;
  const otomatis = !!item?.metric_key;
  const dipilih = new Set(item?.metric_cabang_ids ?? []);
  return (
    <form action={aksi} className={s.form} aria-label={baru ? `Tambah ${tipe === "kr" ? "Key Result" : "Objective"}` : `Ubah ${item.nama}`}>
      <input type="hidden" name="request_key" value={kunci} />
      <input type="hidden" name="kembali" value={kembali} />
      <input type="hidden" name="bulan" value={bulan} />
      {item && <input type="hidden" name="id" value={item.id} />}
      {induk && <input type="hidden" name="induk" value={induk} />}
      <div className={s.grid}>
        <label style={{ gridColumn: "1 / -1" }}>Nama<input name="nama" className="fi" defaultValue={item?.nama ?? ""} required minLength={2} maxLength={300} /></label>
        {tipe === "objective" && baru && (
          <label>Unit<select name="unit" className="fi" defaultValue={unit ?? "ALL_PETSHOP"}>{UNIT_OKR.map((u) => <option key={u} value={u}>{LABEL_UNIT[u]}</option>)}</select></label>
        )}
        <label>Satuan<select name="satuan" className="fi" defaultValue={item?.satuan ?? "angka"}>{SATUAN_OKR.map((x) => <option key={x} value={x}>{LABEL_SATUAN[x]}</option>)}</select></label>
        <label>Arah<select name="arah" className="fi" defaultValue={item?.arah ?? "naik"}><option value="naik">Naik lebih baik</option><option value="turun">Turun lebih baik</option></select></label>
        <label>Jenis nilai<select name="jenis" className="fi" defaultValue={item?.jenis ?? "level"}><option value="level">Level (rata-rata, persen, nilai sesaat)</option><option value="kumulatif">Kumulatif (hitungan bulan berjalan)</option></select></label>
        <label>Nilai awal<NumberInput name="start" className="fi" step="any"  defaultValue={item?.start_value ?? ""} required /></label>
        <label>Target<NumberInput name="target" className="fi" step="any"  defaultValue={item?.target_value ?? ""} required /></label>
        <label>PIC (akun)<select name="pic" className="fi" defaultValue={item?.pic_user_id ?? ""}><option value="">— tanpa akun —</option>{pic.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select></label>
        <label>PIC (teks bebas)<input name="pic_label" className="fi" defaultValue={item?.pic_label ?? ""} maxLength={100} /></label>
      </div>
      <fieldset style={{ border: ".5px solid var(--bd)", borderRadius: 8, padding: "8px 10px" }}>
        <legend style={{ fontSize: 12, fontWeight: 700 }}>Sumber nilai</legend>
        <div className={s.grid}>
          <label>Sumber<select name="sumber" className="fi" defaultValue={otomatis ? "otomatis" : "manual"}><option value="manual">Manual (diisi tangan)</option><option value="otomatis">Otomatis dari data sistem</option></select></label>
          <label>Metrik (bila otomatis)
            <select name="metric_key" className="fi" defaultValue={item?.metric_key ?? ""}>
              <option value="">— pilih metrik —</option>
              {katalog.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </label>
          <label>Ambang/parameter (bila metrik meminta)<NumberInput name="param" className="fi" step="any"  defaultValue={item?.metric_param ?? ""} /></label>
          <label>Periode dari (kosong = awal bulan)<input name="dari" type="date" className="fi" defaultValue={item?.periode_dari ?? ""} /></label>
          <label>Periode sampai (kosong = akhir bulan/hari ini)<input name="sampai" type="date" className="fi" defaultValue={item?.periode_sampai ?? ""} /></label>
        </div>
        <div className={s.meta} style={{ margin: "6px 0 2px" }}>Cabang (kosong = semua cabang yang boleh dilihat):</div>
        <div className={s.cabang}>
          {cabang.map((c) => <label key={c.id}><input type="checkbox" name="cabang" value={c.id} defaultChecked={dipilih.has(c.id)} /> {c.code}</label>)}
        </div>
        <details style={{ marginTop: 6 }}>
          <summary style={{ fontSize: 12, cursor: "pointer" }}>Definisi metrik di katalog ({katalog.length})</summary>
          <ul style={{ fontSize: 12, margin: "6px 0 0 16px" }}>{katalog.map((m) => <li key={m.key}><strong>{m.label}</strong> — {m.definisi}</li>)}</ul>
        </details>
      </fieldset>
      {!baru && <label>Alasan perubahan (opsional, tercatat di riwayat)<input name="alasan" className="fi" maxLength={500} /></label>}
      <div><SubmitButton className="btn-acc" icon="ti-device-floppy">{baru ? "Simpan" : "Simpan perubahan"}</SubmitButton></div>
    </form>
  );
}

export function FormArsip({ tipe, id, arsip, kembali, kunci, label }: { tipe: "objective" | "kr" | "tugas"; id: string; arsip: boolean; kembali: string; kunci: string; label: string }) {
  return (
    <form action={arsipkan} style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
      <input type="hidden" name="request_key" value={kunci} /><input type="hidden" name="kembali" value={kembali} />
      <input type="hidden" name="tipe" value={tipe} /><input type="hidden" name="id" value={id} />
      {arsip && <input type="hidden" name="pulihkan" value="1" />}
      <input name="alasan" className="fi" placeholder="Alasan (opsional)" maxLength={500} style={{ width: 150 }} aria-label="Alasan" />
      <SubmitButton className="btn-def" icon={arsip ? "ti-arrow-back-up" : "ti-archive"}>{arsip ? `Pulihkan ${label}` : `Arsipkan ${label}`}</SubmitButton>
    </form>
  );
}

export function FormNilaiManual({ item, kembali, kunci }: { item: ItemOkr; kembali: string; kunci: string }) {
  const otomatis = !!item.metric_key;
  return (
    <section className="card" aria-label="Nilai manual" style={{ padding: "10px 12px" }}>
      <h3 style={{ fontSize: 14, margin: "0 0 6px" }}>{otomatis ? "Timpa nilai otomatis dengan nilai manual" : "Isi nilai manual"}</h3>
      <div className={s.meta} style={{ marginBottom: 6 }}>
        Nilai saat ini: <strong>{formatNilai(item.nilai, item.satuan)}</strong> <LencanaSumber item={item} />
        {otomatis && <> · nilai sistem: <strong>{item.nilai_otomatis === null ? "belum ada data" : formatNilai(item.nilai_otomatis, item.satuan)}</strong></>}
        {item.manual_note && <> · catatan: {item.manual_note}</>}
      </div>
      <form action={simpanNilaiManual} className={s.saring}>
        <input type="hidden" name="request_key" value={kunci} /><input type="hidden" name="kembali" value={kembali} />
        <input type="hidden" name="tipe" value={item.tipe} /><input type="hidden" name="id" value={item.id} />
        <label>Nilai<NumberInput name="nilai" className="fi" step="any"  required defaultValue={item.manual_value ?? ""} /></label>
        <label style={{ flex: "1 1 220px" }}>Catatan{otomatis ? " (wajib saat menimpa nilai otomatis)" : " (opsional)"}<input name="catatan" className="fi" maxLength={500} required={otomatis} /></label>
        <SubmitButton className="btn-acc" icon="ti-device-floppy">Simpan nilai</SubmitButton>
      </form>
      {item.manual_value !== null && (
        <form action={simpanNilaiManual} style={{ marginTop: 6 }}>
          <input type="hidden" name="request_key" value={`${kunci.slice(0, 35)}f`} /><input type="hidden" name="kembali" value={kembali} />
          <input type="hidden" name="tipe" value={item.tipe} /><input type="hidden" name="id" value={item.id} /><input type="hidden" name="hapus" value="1" />
          <SubmitButton className="btn-def" icon="ti-arrow-back-up">{otomatis ? "Kembali ke nilai otomatis" : "Kosongkan nilai manual"}</SubmitButton>
        </form>
      )}
    </section>
  );
}

// ───────────────────────── tugas ─────────────────────────
const WARNA_STATUS: Record<string, { bg: string; fg: string }> = {
  Selesai: { bg: "#dcfce7", fg: "#166534" }, Berjalan: { bg: "#dbeafe", fg: "#1e40af" }, Tertunda: { bg: "#fee2e2", fg: "#991b1b" }, Belum: { bg: "#f3f4f6", fg: "#374151" },
};

export function BarisTugas({ t, kelola, saya, pic, kembali, kunci }: { t: TugasOkr; kelola: boolean; saya: boolean; pic: Pic[]; kembali: string; kunci: string }) {
  const w = WARNA_STATUS[t.status] ?? WARNA_STATUS.Belum;
  const bolehUbah = kelola || saya;
  return (
    <details className={s.tugas} style={t.archived_at ? { opacity: 0.55 } : undefined}>
      <summary>
        <span className={s.judulTugas}>{t.judul}{t.archived_at ? " (arsip)" : ""}</span>
        <span className={s.lencana} style={{ background: w.bg, color: w.fg }}>{t.status}</span>
        <span className={s.meta}>{t.pic_label ?? "tanpa PIC"} · tenggat {tanggalPendek(t.deadline)}{t.nilai_aktivitas !== null ? ` · nilai ${t.nilai_aktivitas}` : ""}</span>
      </summary>
      {t.report && <p style={{ fontSize: 12.5, margin: "6px 0", whiteSpace: "pre-wrap" }}><strong>Report:</strong> {t.report}</p>}
      {bolehUbah && !t.archived_at && (
        <form action={simpanTugas} className={s.form} style={{ marginTop: 6 }}>
          <input type="hidden" name="request_key" value={kunci} /><input type="hidden" name="kembali" value={kembali} />
          <input type="hidden" name="id" value={t.id} /><input type="hidden" name="kr_id" value={t.kr_id} />
          {!kelola && <input type="hidden" name="mode" value="pic" />}
          <div className={s.grid}>
            {kelola && <label style={{ gridColumn: "1 / -1" }}>Judul<input name="judul" className="fi" defaultValue={t.judul} required maxLength={500} /></label>}
            <label>Status<select name="status" className="fi" defaultValue={t.status}>{STATUS_TUGAS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            {kelola && <label>Tenggat<input name="deadline" type="date" className="fi" defaultValue={t.deadline ?? ""} /></label>}
            {kelola && <label>PIC (akun)<select name="pic" className="fi" defaultValue={t.pic_user_id ?? ""}><option value="">— tanpa akun —</option>{pic.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select></label>}
            {kelola && <label>PIC (teks)<input name="pic_label" className="fi" defaultValue={t.pic_label ?? ""} maxLength={100} /></label>}
            {kelola && <label>Nilai aktivitas<NumberInput name="nilai" className="fi" step="any"  defaultValue={t.nilai_aktivitas ?? ""} /></label>}
            <label style={{ gridColumn: "1 / -1" }}>Report<textarea name="report" className="fi" rows={2} defaultValue={t.report ?? ""} maxLength={4000} /></label>
          </div>
          <div><SubmitButton className="btn-acc" icon="ti-device-floppy">Simpan tugas</SubmitButton></div>
        </form>
      )}
      {kelola && <div style={{ marginTop: 6 }}><FormArsip tipe="tugas" id={t.id} arsip={!!t.archived_at} kembali={kembali} kunci={kunci} label="tugas" /></div>}
    </details>
  );
}

export function FormTugasBaru({ krId, pic, kembali, kunci }: { krId: string; pic: Pic[]; kembali: string; kunci: string }) {
  return (
    <form action={simpanTugas} className={s.form} aria-label="Tambah tugas">
      <input type="hidden" name="request_key" value={kunci} /><input type="hidden" name="kembali" value={kembali} /><input type="hidden" name="kr_id" value={krId} />
      <div className={s.grid}>
        <label style={{ gridColumn: "1 / -1" }}>Tugas / aktivitas<input name="judul" className="fi" required minLength={2} maxLength={500} /></label>
        <label>PIC (akun)<select name="pic" className="fi" defaultValue=""><option value="">— tanpa akun —</option>{pic.map((p) => <option key={p.id} value={p.id}>{p.nama}</option>)}</select></label>
        <label>PIC (teks)<input name="pic_label" className="fi" maxLength={100} /></label>
        <label>Status<select name="status" className="fi" defaultValue="Belum">{STATUS_TUGAS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        <label>Tenggat<input name="deadline" type="date" className="fi" /></label>
      </div>
      <div><SubmitButton className="btn-acc" icon="ti-plus">Tambah tugas</SubmitButton></div>
    </form>
  );
}

export function RiwayatList({ riwayat }: { riwayat: { id: number; objek: string; aksi: string; kolom: string | null; nilai_lama: string | null; nilai_baru: string | null; alasan: string | null; actor_nama?: string | null; dibuat_pada: string }[] }) {
  if (riwayat.length === 0) return <div className={s.kosong}>Belum ada riwayat.</div>;
  return (
    <ul className={s.riwayat}>
      {riwayat.map((h) => (
        <li key={h.id}>
          <strong>{h.aksi}</strong> {h.objek === "tugas" ? "(tugas) " : ""}{h.kolom ? `${h.kolom}: ` : ""}{h.nilai_lama !== null || h.nilai_baru !== null ? `${h.nilai_lama ?? "—"} → ${h.nilai_baru ?? "—"}` : ""}
          {h.alasan ? ` · alasan: ${h.alasan}` : ""}
          <div className={s.meta}>{h.actor_nama ?? "sistem"} · {h.dibuat_pada.slice(0, 16).replace("T", " ")}</div>
        </li>
      ))}
    </ul>
  );
}
