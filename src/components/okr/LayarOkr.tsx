// Layar OKR & Task Manager (server component). Tab: Dashboard, OKR Target, Key Result, Task & Aktivitas.
// Data & hitungan: lib/okr-server.ts + lib/okr.ts. Tulis: app/(app)/laporan/okr/actions.ts.
import Link from "next/link";
import type { ReactNode } from "react";
import {
  fmtAngka, fmtPersen, labelSumber, NAMA_BULAN, rekapPerPic, rekapTugas, rerata, rupiahSumber, STATUS_TUGAS, SUMBER_OKR,
  tugasTerlambat, UNIT_UMUM, warnaProgres, type Sumber, type Terhitung,
} from "@/lib/okr";
import type { DataOkr, KrTerhitung, ObjectiveTerhitung, TugasLengkap } from "@/lib/okr-server";
import { hapusAksi, simpanKrAksi, simpanObjectiveAksi, simpanTugasAksi, ubahStatusAksi } from "@/app/(app)/laporan/okr/actions";
import { NumberInput } from "@/components/NumberInput";
import { PilihStatus, TombolKonfirmasi } from "./OkrKlien";
import s from "./okr.module.css";

export const TAB_OKR = ["dashboard", "okr", "kr", "tugas"] as const;
export type TabOkr = (typeof TAB_OKR)[number];
export const bacaTab = (v: unknown): TabOkr => ((TAB_OKR as readonly string[]).includes(String(v)) ? (v as TabOkr) : "dashboard");

export type SaringTugas = { pic: string; status: string; kr: string };

export type PropsLayar = {
  data: DataOkr;
  tab: TabOkr;
  ubah: string;
  saring: SaringTugas;
  pesan: string;
  galat: string;
  daftarBulan: { tahun: number; bulan: number }[];
  hariIni: string;
};

const WARNA = { hijau: s.hijau, kuning: s.kuning, merah: s.merah, abu: s.abu };
const TEKS = { hijau: s.tHijau, kuning: s.tKuning, merah: s.tMerah, abu: s.tAbu };

function Progres({ p }: { p: number | null }) {
  const w = warnaProgres(p);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
      <div className={s.bar} style={{ flex: 1 }}><div className={`${s.barIsi} ${WARNA[w]}`} style={{ width: `${p ?? 0}%` }} /></div>
      <span className={TEKS[w]} style={{ minWidth: 54, textAlign: "right", fontSize: 12 }}>{fmtPersen(p)}</span>
    </div>
  );
}

function Berjalan({ h, sumber }: { h: Terhitung; sumber: Sumber }) {
  const rp = rupiahSumber(sumber);
  return (
    <>
      <b>{fmtAngka(h.berjalan, rp)}</b>
      {h.otomatis && <span className={s.otomatis} title={`Dihitung otomatis dari ERP: ${labelSumber(sumber)}`}><i className="ti ti-bolt" /> ERP</span>}
      {h.cadangan && <span className={s.cadangan} title="Angka otomatis belum dapat dihitung; ini angka manual terakhir">manual</span>}
      {h.proyeksi !== null && <div className={s.kecil}>perkiraan akhir bulan ≈ {fmtAngka(h.proyeksi, rp)}</div>}
    </>
  );
}

/** Field tersembunyi supaya sesudah simpan kembali ke tampilan yang sama. */
function Konteks({ data, tab, saring }: { data: DataOkr; tab: TabOkr; saring?: SaringTugas }) {
  return (
    <>
      <input type="hidden" name="_tahun" value={data.tahun} />
      <input type="hidden" name="_bulan" value={data.bulan} />
      <input type="hidden" name="_tab" value={tab} />
      {saring?.pic && <input type="hidden" name="_pic" value={saring.pic} />}
      {saring?.status && <input type="hidden" name="_status" value={saring.status} />}
      {saring?.kr && <input type="hidden" name="_kr" value={saring.kr} />}
    </>
  );
}

function href(data: DataOkr, q: Record<string, string | number | undefined>) {
  const p = new URLSearchParams({ tahun: String(data.tahun), bulan: String(data.bulan) });
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  return `/laporan/okr?${p.toString()}`;
}

function TombolHapus({ data, tab, jenis, id, nama, saring }: { data: DataOkr; tab: TabOkr; jenis: "objective" | "kr" | "tugas"; id: string; nama: string; saring?: SaringTugas }) {
  return (
    <form action={hapusAksi} style={{ display: "inline" }}>
      <Konteks data={data} tab={tab} saring={saring} />
      <input type="hidden" name="jenis" value={jenis} />
      <input type="hidden" name="id" value={id} />
      <TombolKonfirmasi className={s.btnHapus} pesan={`Hapus "${nama.slice(0, 80)}"? Tindakan ini tidak bisa dibatalkan.`}>Hapus</TombolKonfirmasi>
    </form>
  );
}

function PilihSumber({ nilai }: { nilai: Sumber }) {
  return (
    <select name="sumber" className="fi" defaultValue={nilai}>
      {SUMBER_OKR.map((x) => <option key={x} value={x}>{labelSumber(x)}</option>)}
    </select>
  );
}

const angkaDefault = (n: number | null) => (n === null ? "" : String(n));

// ── Tab: Dashboard ────────────────────────────────────────────────────────────────────────────────────────────────────

function TabDashboard({ data, hariIni }: { data: DataOkr; hariIni: string }) {
  const pObj = rerata(data.objectives.map((o) => o.hitung.progres));
  const pKr = rerata(data.krs.map((k) => k.hitung.progres));
  const rt = rekapTugas(data.tugas, hariIni);
  const perPic = rekapPerPic(data.tugas, hariIni);
  const krPerObj = new Map<string, KrTerhitung[]>();
  for (const k of data.krs) krPerObj.set(k.objective_id, [...(krPerObj.get(k.objective_id) ?? []), k]);
  return (
    <>
      <div className={s.kartu4}>
        <div className={s.kartu}><div className={s.kartuLabel}>Rata-rata progres OKR</div><div className={s.kartuAngka}>{fmtPersen(pObj)}</div><div className={s.kartuKet}>{data.objectives.length} objective</div></div>
        <div className={s.kartu}><div className={s.kartuLabel}>Rata-rata progres key result</div><div className={s.kartuAngka}>{fmtPersen(pKr)}</div><div className={s.kartuKet}>{data.krs.length} key result</div></div>
        <div className={s.kartu}><div className={s.kartuLabel}>Tugas selesai</div><div className={s.kartuAngka}>{rt.selesai} / {rt.total}</div><div className={s.kartuKet}>{rt.proses} dalam proses · {rt.belum} belum dimulai · {rt.tidak} tidak selesai</div></div>
        <div className={s.kartu}><div className={s.kartuLabel}>Tugas lewat deadline</div><div className={s.kartuAngka} style={{ color: rt.terlambat ? "#b91c1c" : undefined }}>{rt.terlambat}</div><div className={s.kartuKet}>belum selesai & deadline sudah lewat</div></div>
      </div>
      <div className={s.dua2}>
        <div className="card">
          <div className="card-hd"><i className="ti ti-target" /> Progres per objective</div>
          {data.objectives.length === 0 ? <p className={s.kecil}>Belum ada OKR untuk bulan ini.</p> : (
            <div style={{ overflowX: "auto" }}>
              <table className="tbl">
                <thead><tr><th>Unit</th><th>Objective</th><th style={{ textAlign: "right" }}>Current</th><th style={{ minWidth: 150 }}>Progres</th><th style={{ minWidth: 150 }}>Rata-rata KR</th></tr></thead>
                <tbody>
                  {data.objectives.map((o) => (
                    <tr key={o.id}>
                      <td><span className="bge b">{o.unit}</span></td>
                      <td>{o.objective}</td>
                      <td className={s.angka}><Berjalan h={o.hitung} sumber={o.sumber} /></td>
                      <td><Progres p={o.hitung.progres} /></td>
                      <td>
                        <Progres p={rerata((krPerObj.get(o.id) ?? []).map((k) => k.hitung.progres))} />
                        <div className={s.kecil}>{(krPerObj.get(o.id) ?? []).length} key result</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-hd"><i className="ti ti-users" /> Tugas per PIC</div>
          {perPic.length === 0 ? <p className={s.kecil}>Belum ada tugas bulan ini.</p> : (
            <table className="tbl">
              <thead><tr><th>PIC</th><th style={{ textAlign: "right" }}>Selesai</th><th style={{ textAlign: "right" }}>Proses</th><th style={{ textAlign: "right" }}>Belum</th><th style={{ textAlign: "right" }}>Tidak</th><th style={{ textAlign: "right" }}>Telat</th></tr></thead>
              <tbody>
                {perPic.map(({ pic, rekap }) => (
                  <tr key={pic}>
                    <td><Link href={href(data, { tab: "tugas", pic })} prefetch={false}>{pic}</Link> <span className={s.kecil}>({rekap.total})</span></td>
                    <td className={s.angka}>{rekap.selesai}</td><td className={s.angka}>{rekap.proses}</td><td className={s.angka}>{rekap.belum}</td>
                    <td className={s.angka}>{rekap.tidak}</td><td className={s.angka} style={{ color: rekap.terlambat ? "#b91c1c" : undefined }}>{rekap.terlambat}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </>
  );
}

// ── Tab: OKR Target ───────────────────────────────────────────────────────────────────────────────────────────────────

function FormObjective({ data, o }: { data: DataOkr; o: ObjectiveTerhitung | null }) {
  const tahunPilihan = Array.from(new Set([data.tahun - 1, data.tahun, data.tahun + 1]));
  return (
    <form action={simpanObjectiveAksi} className={s.form}>
      <Konteks data={data} tab="okr" />
      {o && <input type="hidden" name="id" value={o.id} />}
      <div className="card-hd" style={{ marginBottom: 8 }}><i className="ti ti-target" /> {o ? "Ubah objective" : "Tambah objective"}</div>
      <div className={s.formGrid}>
        <div><label className="flab" htmlFor="okr-tahun">Tahun</label>
          <select id="okr-tahun" name="tahun" className="fi" defaultValue={o?.tahun ?? data.tahun}>{tahunPilihan.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
        <div><label className="flab" htmlFor="okr-bulan">Bulan</label>
          <select id="okr-bulan" name="bulan" className="fi" defaultValue={o?.bulan ?? data.bulan}>{NAMA_BULAN.map((b, i) => <option key={b} value={i + 1}>{b}</option>)}</select></div>
        <div><label className="flab" htmlFor="okr-unit">Unit *</label>
          <input id="okr-unit" name="unit" className="fi" list="okr-unit-umum" required maxLength={60} defaultValue={o?.unit ?? ""} placeholder="ALL PETSHOP / ALL KLINIK / GROUP" /></div>
        <div className={s.penuh}><label className="flab" htmlFor="okr-objective">Objective *</label>
          <input id="okr-objective" name="objective" className="fi" required maxLength={300} defaultValue={o?.objective ?? ""} placeholder="mis. Rata-rata transaksi / Customer" /></div>
        <div><label className="flab" htmlFor="okr-awal">Start value</label>
          <NumberInput id="okr-awal" name="nilai_awal" className="fi" type="number" step="any" defaultValue={angkaDefault(o?.nilai_awal ?? null)} /></div>
        <div><label className="flab" htmlFor="okr-target">Target value</label>
          <NumberInput id="okr-target" name="target" className="fi" type="number" step="any" defaultValue={angkaDefault(o?.target ?? null)} /></div>
        <div><label className="flab" htmlFor="okr-urutan">Urutan tampil</label>
          <NumberInput id="okr-urutan" name="urutan" className="fi" type="number" step="1" defaultValue={o?.urutan ?? 0} /></div>
        <div className={s.dua}><label className="flab" htmlFor="okr-sumber">Current value diambil dari</label><PilihSumber nilai={o?.sumber ?? "manual"} />
          <div className={s.kecil} style={{ marginTop: 3 }}>Pilih sumber ERP supaya angka berjalan & progres terisi otomatis dari transaksi bulan itu.</div></div>
        <div><label className="flab" htmlFor="okr-manual">Current value (kalau manual)</label>
          <NumberInput id="okr-manual" name="nilai_manual" className="fi" type="number" step="any" defaultValue={angkaDefault(o?.nilai_manual ?? null)} /></div>
      </div>
      <div className={s.formAksi}>
        <button type="submit" className="btn-acc"><i className="ti ti-device-floppy" /> Simpan</button>
        <Link href={href(data, { tab: "okr" })} className="btn-def" prefetch={false} style={{ textDecoration: "none" }}>Batal</Link>
      </div>
    </form>
  );
}

function TabOkrTarget({ data, ubah }: { data: DataOkr; ubah: string }) {
  const sedang = ubah === "baru" ? null : data.objectives.find((o) => o.id === ubah) ?? null;
  return (
    <>
      {(ubah === "baru" || sedang) && <FormObjective data={data} o={sedang} />}
      <div className="card">
        <div className="card-hd" style={{ justifyContent: "space-between" }}>
          <span><i className="ti ti-target" /> Target general OKR bulanan per unit</span>
          <Link href={href(data, { tab: "okr", ubah: "baru" })} className="btn-acc" prefetch={false} style={{ textDecoration: "none" }}><i className="ti ti-plus" /> Tambah OKR</Link>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 880 }}>
            <thead><tr><th>Unit</th><th>Objective</th><th style={{ textAlign: "right" }}>Start value</th><th style={{ textAlign: "right" }}>Target value</th><th style={{ textAlign: "right" }}>Current value</th><th style={{ minWidth: 150 }}>Progres</th><th style={{ textAlign: "right" }}>Aksi</th></tr></thead>
            <tbody>
              {data.objectives.map((o) => {
                const rp = rupiahSumber(o.sumber);
                return (
                  <tr key={o.id}>
                    <td><span className="bge b">{o.unit}</span></td>
                    <td>{o.objective}{o.sumber !== "manual" && <div className={s.kecil}>{labelSumber(o.sumber)}</div>}</td>
                    <td className={s.angka}>{fmtAngka(o.nilai_awal, rp)}</td>
                    <td className={s.angka}>{fmtAngka(o.target, rp)}</td>
                    <td className={s.angka}><Berjalan h={o.hitung} sumber={o.sumber} /></td>
                    <td><Progres p={o.hitung.progres} /></td>
                    <td><div className={s.aksi}>
                      <Link className={s.btnKecil} href={href(data, { tab: "okr", ubah: o.id })} prefetch={false}>Edit</Link>
                      <TombolHapus data={data} tab="okr" jenis="objective" id={o.id} nama={o.objective} />
                    </div></td>
                  </tr>
                );
              })}
              {data.objectives.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 20 }} className={s.kecil}>Belum ada OKR untuk {NAMA_BULAN[data.bulan - 1]} {data.tahun}. Klik &quot;Tambah OKR&quot;.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

// ── Tab: Key Result ───────────────────────────────────────────────────────────────────────────────────────────────────

function FormKr({ data, k }: { data: DataOkr; k: KrTerhitung | null }) {
  return (
    <form action={simpanKrAksi} className={s.form}>
      <Konteks data={data} tab="kr" />
      {k && <input type="hidden" name="id" value={k.id} />}
      <div className="card-hd" style={{ marginBottom: 8 }}><i className="ti ti-list-check" /> {k ? "Ubah key result" : "Tambah key result"}</div>
      {data.objectives.length === 0 ? <p className={s.kecil}>Buat objective bulan ini dulu di tab OKR Target.</p> : (
        <div className={s.formGrid}>
          <div className={s.dua}><label className="flab" htmlFor="kr-obj">Objective *</label>
            <select id="kr-obj" name="objective_id" className="fi" required defaultValue={k?.objective_id ?? ""}>
              <option value="" disabled>Pilih objective…</option>
              {data.objectives.map((o) => <option key={o.id} value={o.id}>{o.unit} — {o.objective}</option>)}
            </select></div>
          <div><label className="flab" htmlFor="kr-unit">Unit *</label>
            <input id="kr-unit" name="unit" className="fi" list="okr-unit-umum" required maxLength={60} defaultValue={k?.unit ?? ""} /></div>
          <div className={s.penuh}><label className="flab" htmlFor="kr-isi">Key result *</label>
            <input id="kr-isi" name="key_result" className="fi" required maxLength={400} defaultValue={k?.key_result ?? ""} /></div>
          <div><label className="flab" htmlFor="kr-awal">Start value</label>
            <NumberInput id="kr-awal" name="nilai_awal" className="fi" type="number" step="any" defaultValue={angkaDefault(k?.nilai_awal ?? null)} /></div>
          <div><label className="flab" htmlFor="kr-target">Target value</label>
            <NumberInput id="kr-target" name="target" className="fi" type="number" step="any" defaultValue={angkaDefault(k?.target ?? null)} /></div>
          <div><label className="flab" htmlFor="kr-urutan">Urutan tampil</label>
            <NumberInput id="kr-urutan" name="urutan" className="fi" type="number" step="1" defaultValue={k?.urutan ?? 0} /></div>
          <div className={s.dua}><label className="flab" htmlFor="kr-sumber">Current value diambil dari</label><PilihSumber nilai={k?.sumber ?? "manual"} /></div>
          <div><label className="flab" htmlFor="kr-manual">Current value (kalau manual)</label>
            <NumberInput id="kr-manual" name="nilai_manual" className="fi" type="number" step="any" defaultValue={angkaDefault(k?.nilai_manual ?? null)} /></div>
        </div>
      )}
      <div className={s.formAksi}>
        {data.objectives.length > 0 && <button type="submit" className="btn-acc"><i className="ti ti-device-floppy" /> Simpan</button>}
        <Link href={href(data, { tab: "kr" })} className="btn-def" prefetch={false} style={{ textDecoration: "none" }}>Batal</Link>
      </div>
    </form>
  );
}

function TabKr({ data, ubah }: { data: DataOkr; ubah: string }) {
  const sedang = ubah === "baru" ? null : data.krs.find((k) => k.id === ubah) ?? null;
  const jumlahTugas = new Map<string, { total: number; selesai: number }>();
  for (const t of data.tugas) if (t.key_result_id) {
    const x = jumlahTugas.get(t.key_result_id) ?? { total: 0, selesai: 0 };
    x.total++; if (t.status === "Selesai") x.selesai++;
    jumlahTugas.set(t.key_result_id, x);
  }
  return (
    <>
      {(ubah === "baru" || sedang) && <FormKr data={data} k={sedang} />}
      <div className="card">
        <div className="card-hd" style={{ justifyContent: "space-between" }}>
          <span><i className="ti ti-list-check" /> Key result</span>
          <Link href={href(data, { tab: "kr", ubah: "baru" })} className="btn-acc" prefetch={false} style={{ textDecoration: "none" }}><i className="ti ti-plus" /> Tambah key result</Link>
        </div>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 920 }}>
            <thead><tr><th>Unit</th><th>Key result</th><th style={{ textAlign: "right" }}>Start</th><th style={{ textAlign: "right" }}>Target</th><th style={{ textAlign: "right" }}>Current</th><th style={{ minWidth: 140 }}>Progres</th><th style={{ textAlign: "right" }}>Tugas</th><th style={{ textAlign: "right" }}>Aksi</th></tr></thead>
            <tbody>
              {data.objectives.map((o) => {
                const anak = data.krs.filter((k) => k.objective_id === o.id);
                return [
                  <tr key={`h-${o.id}`} className={s.grupHd}><td colSpan={8}>{o.unit} · {o.objective} <span className={s.kecil}>({anak.length} key result)</span></td></tr>,
                  ...anak.map((k) => {
                    const rp = rupiahSumber(k.sumber);
                    const jt = jumlahTugas.get(k.id);
                    return (
                      <tr key={k.id}>
                        <td><span className="bge x">{k.unit}</span></td>
                        <td>{k.key_result}{k.sumber !== "manual" && <div className={s.kecil}>{labelSumber(k.sumber)}</div>}</td>
                        <td className={s.angka}>{fmtAngka(k.nilai_awal, rp)}</td>
                        <td className={s.angka}>{fmtAngka(k.target, rp)}</td>
                        <td className={s.angka}><Berjalan h={k.hitung} sumber={k.sumber} /></td>
                        <td><Progres p={k.hitung.progres} /></td>
                        <td className={s.angka}>{jt ? <Link href={href(data, { tab: "tugas", kr: k.id })} prefetch={false}>{jt.selesai}/{jt.total}</Link> : <span className={s.kecil}>0</span>}</td>
                        <td><div className={s.aksi}>
                          <Link className={s.btnKecil} href={href(data, { tab: "kr", ubah: k.id })} prefetch={false}>Edit</Link>
                          <TombolHapus data={data} tab="kr" jenis="kr" id={k.id} nama={k.key_result} />
                        </div></td>
                      </tr>
                    );
                  }),
                ];
              })}
              {data.krs.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 20 }} className={s.kecil}>Belum ada key result bulan ini.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

// ── Tab: Task & Aktivitas ─────────────────────────────────────────────────────────────────────────────────────────────

function FormTugas({ data, t, picList, saring }: { data: DataOkr; t: TugasLengkap | null; picList: string[]; saring: SaringTugas }) {
  return (
    <form action={simpanTugasAksi} className={s.form}>
      <Konteks data={data} tab="tugas" saring={saring} />
      {t && <input type="hidden" name="id" value={t.id} />}
      <input type="hidden" name="tahun" value={t?.tahun ?? data.tahun} />
      <input type="hidden" name="bulan" value={t?.bulan ?? data.bulan} />
      <div className="card-hd" style={{ marginBottom: 8 }}><i className="ti ti-checkbox" /> {t ? "Ubah tugas" : "Tambah tugas"}</div>
      <div className={s.formGrid}>
        <div className={s.penuh}><label className="flab" htmlFor="tg-kr">Key result</label>
          <select id="tg-kr" name="key_result_id" className="fi" defaultValue={t?.key_result_id ?? (saring.kr || "")}>
            <option value="">(tanpa key result)</option>
            {data.krs.map((k) => <option key={k.id} value={k.id}>{k.unit} — {k.key_result}</option>)}
          </select></div>
        <div className={s.penuh}><label className="flab" htmlFor="tg-isi">Task / aktivitas *</label>
          <input id="tg-isi" name="tugas" className="fi" required maxLength={500} defaultValue={t?.tugas ?? ""} /></div>
        <div><label className="flab" htmlFor="tg-pic">PIC</label>
          <input id="tg-pic" name="pic" className="fi" list="okr-pic" maxLength={60} defaultValue={t?.pic ?? (saring.pic || "")} /></div>
        <div><label className="flab" htmlFor="tg-status">Status</label>
          <select id="tg-status" name="status" className="fi" defaultValue={t?.status ?? "Belum Dimulai"}>{STATUS_TUGAS.map((x) => <option key={x} value={x}>{x}</option>)}</select></div>
        <div><label className="flab" htmlFor="tg-tenggat">Deadline (tanggal)</label>
          <input id="tg-tenggat" name="tenggat" className="fi" type="date" defaultValue={t?.tenggat ?? ""} /></div>
        <div><label className="flab" htmlFor="tg-tenggat-teks">Deadline berulang</label>
          <input id="tg-tenggat-teks" name="tenggat_teks" className="fi" maxLength={100} defaultValue={t?.tenggat_teks ?? ""} placeholder='mis. "Setiap Senin"' /></div>
        <div className={s.dua}><label className="flab" htmlFor="tg-tautan">Link bukti (Google Drive, dll.)</label>
          <input id="tg-tautan" name="tautan" className="fi" type="url" maxLength={1000} defaultValue={t?.tautan ?? ""} placeholder="https://…" /></div>
        <div className={s.penuh}><label className="flab" htmlFor="tg-laporan">Report / catatan hasil</label>
          <textarea id="tg-laporan" name="laporan" className="fi" rows={3} maxLength={4000} defaultValue={t?.laporan ?? ""} /></div>
      </div>
      <datalist id="okr-pic">{picList.map((p) => <option key={p} value={p} />)}</datalist>
      <div className={s.formAksi}>
        <button type="submit" className="btn-acc"><i className="ti ti-device-floppy" /> Simpan</button>
        <Link href={href(data, { tab: "tugas", pic: saring.pic, status: saring.status, kr: saring.kr })} className="btn-def" prefetch={false} style={{ textDecoration: "none" }}>Batal</Link>
      </div>
    </form>
  );
}

function TabTugas({ data, ubah, saring, hariIni }: { data: DataOkr; ubah: string; saring: SaringTugas; hariIni: string }) {
  const picList = Array.from(new Set(data.tugas.map((t) => t.pic).filter((p): p is string => !!p))).sort();
  const tampil = data.tugas.filter((t) =>
    (!saring.pic || (t.pic ?? "").toLowerCase() === saring.pic.toLowerCase())
    && (!saring.status || (saring.status === "telat" ? tugasTerlambat(t, hariIni) : t.status === saring.status))
    && (!saring.kr || (saring.kr === "tanpa" ? !t.key_result_id : t.key_result_id === saring.kr)));
  const sedang = ubah === "baru" ? null : data.tugas.find((t) => t.id === ubah) ?? null;
  return (
    <>
      {(ubah === "baru" || sedang) && <FormTugas data={data} t={sedang} picList={picList} saring={saring} />}
      <div className="card">
        <div className="card-hd" style={{ justifyContent: "space-between" }}>
          <span><i className="ti ti-checkbox" /> Task & aktivitas ({tampil.length} dari {data.tugas.length})</span>
          <Link href={href(data, { tab: "tugas", ubah: "baru", pic: saring.pic, status: saring.status, kr: saring.kr })} className="btn-acc" prefetch={false} style={{ textDecoration: "none" }}><i className="ti ti-plus" /> Tambah tugas</Link>
        </div>
        <form method="get" action="/laporan/okr" className={s.saring}>
          <input type="hidden" name="tahun" value={data.tahun} /><input type="hidden" name="bulan" value={data.bulan} /><input type="hidden" name="tab" value="tugas" />
          <div><label className="flab" htmlFor="sr-pic">PIC</label>
            <select id="sr-pic" name="pic" className="fi" defaultValue={saring.pic}><option value="">Semua PIC</option>{picList.map((p) => <option key={p} value={p}>{p}</option>)}</select></div>
          <div><label className="flab" htmlFor="sr-status">Status</label>
            <select id="sr-status" name="status" className="fi" defaultValue={saring.status}>
              <option value="">Semua status</option>{STATUS_TUGAS.map((x) => <option key={x} value={x}>{x}</option>)}<option value="telat">Lewat deadline</option>
            </select></div>
          <div><label className="flab" htmlFor="sr-kr">Key result</label>
            <select id="sr-kr" name="kr" className="fi" defaultValue={saring.kr} style={{ maxWidth: 320 }}>
              <option value="">Semua key result</option><option value="tanpa">(tanpa key result)</option>
              {data.krs.map((k) => <option key={k.id} value={k.id}>{k.key_result.slice(0, 70)}</option>)}
            </select></div>
          <button type="submit" className="btn-def" style={{ height: 32 }}>Saring</button>
          {(saring.pic || saring.status || saring.kr) && <Link href={href(data, { tab: "tugas" })} className={s.kecil} prefetch={false}>Hapus saringan</Link>}
        </form>
        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 1000 }}>
            <thead><tr><th>Task / aktivitas</th><th>Key result</th><th>PIC</th><th>Status</th><th>Deadline</th><th>Report</th><th style={{ textAlign: "right" }}>Aksi</th></tr></thead>
            <tbody>
              {tampil.map((t) => {
                const telat = tugasTerlambat(t, hariIni);
                return (
                  <tr key={t.id}>
                    <td style={{ maxWidth: 320 }}>{t.tugas}</td>
                    <td className={s.kecil} style={{ maxWidth: 240 }}>{t.kr ? t.kr.key_result : t.kode_kr_lama ? `(KR lama ${t.kode_kr_lama})` : "—"}</td>
                    <td>{t.pic ?? "—"}</td>
                    <td>
                      <form action={ubahStatusAksi} style={{ display: "flex", gap: 4 }}>
                        <Konteks data={data} tab="tugas" saring={saring} />
                        <input type="hidden" name="id" value={t.id} />
                        <PilihStatus nilai={t.status} pilihan={STATUS_TUGAS} label={`Status: ${t.tugas.slice(0, 40)}`} />
                      </form>
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      {t.tenggat ? <span style={{ color: telat ? "#b91c1c" : undefined, fontWeight: telat ? 600 : undefined }}>{tanggalPendek(t.tenggat)}{telat && " · telat"}</span> : null}
                      {t.tenggat_teks && <div className={s.kecil}>{t.tenggat_teks}</div>}
                      {!t.tenggat && !t.tenggat_teks && "—"}
                    </td>
                    <td className={s.laporan}>
                      {t.laporan ?? ""}
                      {t.tautan && <div><a href={t.tautan} target="_blank" rel="noopener noreferrer"><i className="ti ti-link" /> bukti</a></div>}
                      {!t.laporan && !t.tautan && "—"}
                    </td>
                    <td><div className={s.aksi}>
                      <Link className={s.btnKecil} href={href(data, { tab: "tugas", ubah: t.id, pic: saring.pic, status: saring.status, kr: saring.kr })} prefetch={false}>Edit</Link>
                      <TombolHapus data={data} tab="tugas" jenis="tugas" id={t.id} nama={t.tugas} saring={saring} />
                    </div></td>
                  </tr>
                );
              })}
              {tampil.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 20 }} className={s.kecil}>Tidak ada tugas yang cocok.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function tanggalPendek(t: string): string {
  const [y, m, d] = t.split("-").map(Number);
  return `${d} ${NAMA_BULAN[m - 1]?.slice(0, 3) ?? ""} ${y}`;
}

// ── Layar ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export function LayarOkr({ data, tab, ubah, saring, pesan, galat, daftarBulan, hariIni }: PropsLayar) {
  const tahunPilihan = Array.from(new Set([...daftarBulan.map((x) => x.tahun), data.tahun, Number(hariIni.slice(0, 4))])).sort((a, b) => b - a);
  const tabs: { id: TabOkr; label: string; ikon: string }[] = [
    { id: "dashboard", label: "Dashboard", ikon: "ti-chart-pie" },
    { id: "okr", label: "OKR Target", ikon: "ti-target" },
    { id: "kr", label: "Key Result", ikon: "ti-list-check" },
    { id: "tugas", label: "Task & Aktivitas", ikon: "ti-checkbox" },
  ];
  let isi: ReactNode;
  if (tab === "okr") isi = <TabOkrTarget data={data} ubah={ubah} />;
  else if (tab === "kr") isi = <TabKr data={data} ubah={ubah} />;
  else if (tab === "tugas") isi = <TabTugas data={data} ubah={ubah} saring={saring} hariIni={hariIni} />;
  else isi = <TabDashboard data={data} hariIni={hariIni} />;
  const r = data.rentang;
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
        <Link href="/laporan" className="back-btn" prefetch={false}><i className="ti ti-arrow-left" /> Daftar Laporan</Link>
      </div>
      <div className={s.kepala}>
        <div>
          <div className={s.judul}><i className="ti ti-chart-donut-3" /> Dashboard OKR & Task Manager</div>
          <div className={s.sub}>Target OKR bulanan, key result, dan tugas tim. Angka bertanda <span className={s.otomatis} style={{ marginLeft: 0 }}><i className="ti ti-bolt" /> ERP</span> dihitung otomatis dari transaksi Kamo Vet OS.</div>
        </div>
        <form method="get" action="/laporan/okr" className={s.periode}>
          <input type="hidden" name="tab" value={tab} />
          <div><label className="flab" htmlFor="okr-p-tahun">Tahun</label>
            <select id="okr-p-tahun" name="tahun" className="fi" defaultValue={data.tahun}>{tahunPilihan.map((t) => <option key={t} value={t}>{t}</option>)}</select></div>
          <div><label className="flab" htmlFor="okr-p-bulan">Bulan</label>
            <select id="okr-p-bulan" name="bulan" className="fi" defaultValue={data.bulan}>{NAMA_BULAN.map((b, i) => <option key={b} value={i + 1}>{b}</option>)}</select></div>
          <button type="submit" className="btn-def" style={{ height: 32 }}>Tampilkan</button>
          <span className={s.chip}>Hari berjalan: <b>{r.hariBerjalan}</b> / {r.hariSebulan}</span>
          <a className={s.chip} href={`/laporan/okr/unduh?tahun=${data.tahun}&bulan=${data.bulan}`} style={{ textDecoration: "none" }}><i className="ti ti-file-spreadsheet" /> Excel bulan ini</a>
          <a className={s.chip} href={`/laporan/okr/unduh?tahun=${data.tahun}&bulan=semua`} style={{ textDecoration: "none" }}><i className="ti ti-file-spreadsheet" /> Excel setahun</a>
        </form>
      </div>
      <nav className={s.tabs} aria-label="Bagian OKR">
        {tabs.map((t) => (
          <Link key={t.id} href={href(data, { tab: t.id })} prefetch={false} className={`${s.tab} ${tab === t.id ? s.tabAktif : ""}`} aria-current={tab === t.id ? "page" : undefined}>
            <i className={`ti ${t.ikon}`} /> {t.label}
          </Link>
        ))}
      </nav>
      {pesan && <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}><i className="ti ti-circle-check" /> {pesan}</div>}
      {galat && <div className="p2ban" role="alert" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}><i className="ti ti-alert-circle" /> {galat}</div>}
      {data.catatanOtomatis && <div className="p2ban"><i className="ti ti-info-circle" /> {data.catatanOtomatis}</div>}
      {data.adaOtomatis && r.status === "berjalan" && !data.catatanOtomatis && (
        <div className={s.kecil} style={{ marginBottom: 8 }}>
          Angka ERP dihitung tanggal 1–{r.hariBerjalan} {NAMA_BULAN[data.bulan - 1]} (semua cabang). Jumlah/omzet sebulan masih berjalan; lihat &quot;perkiraan akhir bulan&quot; di bawah angkanya.
        </div>
      )}
      <datalist id="okr-unit-umum">{UNIT_UMUM.map((u) => <option key={u} value={u} />)}</datalist>
      {isi}
    </>
  );
}
