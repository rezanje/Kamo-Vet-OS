import { redirect } from "next/navigation";
import { availableOperationalBranches } from "@/lib/operational-branch";
import { branchDisplayName } from "@/lib/branch-display";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { CONDITION_LABEL } from "@/lib/inpatient";
import { readStayTypes, STAY_TYPE_LABEL } from "@/lib/inpatient-stay";
import { BILLING_UNREAD, readInpatientBillingStatuses } from "@/lib/inpatient-billing-status";
import { cabangPunyaKandang, kandangPerPasien } from "@/lib/kandang";
import { muatPapanKandang } from "@/lib/kandang-server";
import { canSeeLaporanTertinggal, isLunasBelumPulang, laporanHarian, laporanTertinggal, readDailyLogsBatched, wibDate } from "@/lib/inpatient-daily-report";

type Rel<T> = T | T[] | null;
function one<T>(r: Rel<T>): T | null {
  return Array.isArray(r) ? (r[0] ?? null) : r;
}

const FILTER_LUNAS_BELUM_PULANG = "lunas_belum_pulang";
const COND_BADGE: Record<string, string> = { stabil: "g", kritis: "r", sembuh: "b", rip: "r" };

function petAge(dob: string | null | undefined): string | null {
  if (!dob) return null;
  const d = new Date(dob), now = new Date();
  let months = (now.getFullYear() - d.getFullYear()) * 12 + (now.getMonth() - d.getMonth());
  if (now.getDate() < d.getDate()) months--;
  if (months < 0) return null;
  const y = Math.floor(months / 12), m = months % 12;
  return y >= 1 ? `${y} Tahun` : `${m} Bulan`;
}

function PetPhoto({ url }: { url?: string | null }) {
  return (
    <div style={{ width: 40, height: 40, borderRadius: 8, background: "var(--sf1)", border: ".5px solid var(--bd)", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", flexShrink: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <i className="ti ti-paw" style={{ fontSize: 18, color: "var(--td)" }} />}
    </div>
  );
}

// Dashboard Status Rawat Inap — design klinik/08 (card counter + filter cabang + tabel).
export default async function RawatInapPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; filter?: string; q?: string }>;
}) {
  const { branch = "", filter = "aktif", q: qRaw = "" } = await searchParams;
  const q = qRaw.trim();
  const supabase = await createClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // U07: bacaan yang tidak saling bergantung jalan bersamaan (dulu enam bacaan berurutan).
  const [branches, { data: labelCatalog }, { data: me }] = await Promise.all([
    availableOperationalBranches(supabase, user.id, "klinik"),
    supabase.from("branches").select("code,name,type").eq("is_active", true),
    // Hanya untuk menentukan siapa yang melihat ringkasan "Laporan tertinggal"; tidak memberi/mencabut hak apa pun.
    supabase.from("profiles").select("role").eq("id", user.id).maybeSingle(),
  ]);
  const bolehLihatTertinggal = canSeeLaporanTertinggal(me?.role as string | null | undefined);
  const branchIds = branches.map(b => b.id);

  // Server jalan di UTC, klinik di WIB. Tanpa geser +7 jam, pasien yang masuk
  // 00.00–07.00 WIB terhitung "kemarin" di kartu RAWAT INAP HARI INI.
  const tglWIB = wibDate;
  const hariIniWIB = tglWIB(new Date().toISOString());

  let query = supabase
    .from("inpatient_records")
    .select("id, visit_id, branch_id, condition_status, admitted_at, discharged_at, doctor_name, treatment_plan, branches(name), visits(pets(name, species, breed, dob, photo_url), customers(name, phone))")
    .in("branch_id", branchIds)
    .order("admitted_at", { ascending: false });
  if (branch) query = query.eq("branch_id", branch);
  // "Lunas belum pulang" = pasien aktif yang disaring lagi menurut kolom Tagihan (di bawah).
  const hanyaAktif = filter === "aktif" || filter === FILTER_LUNAS_BELUM_PULANG;
  if (hanyaAktif) query = query.is("discharged_at", null);

  // Card counters (§3 dashboard req) — dihitung dari query terpisah tanpa filter tabel.
  // Kartu hanya butuh pasien yang masih dirawat atau masuk hari ini, jadi riwayat lama
  // tidak ikut dibaca (dulu seluruh riwayat, yang juga terpotong batas 1.000 baris).
  let counterQ = supabase.from("inpatient_records").select("condition_status, admitted_at, discharged_at").in("branch_id", branchIds)
    .or(`discharged_at.is.null,admitted_at.gte."${new Date(`${hariIniWIB}T00:00:00+07:00`).toISOString()}"`);
  if (branch) counterQ = counterQ.eq("branch_id", branch);

  const [{ data: records }, { data: allRecs }] = await Promise.all([query, counterQ]);
  // K14: tipe dibaca terpisah supaya daftar tetap tampil sebelum migrasinya terpasang.
  // Laporan harian: satu bacaan bertumpuk untuk semua pasien aktif di daftar (bukan satu per pasien).
  const aktifIds = (records ?? []).filter((r) => !r.discharged_at).map((r) => r.id as string);
  const [stayTypes, billingStatuses, dailyLogs, papanKandang] = await Promise.all([
    readStayTypes(supabase, (records ?? []).map((r) => r.id as string)),
    readInpatientBillingStatuses(supabase, records ?? []),
    readDailyLogsBatched(supabase, aktifIds),
    // null = fitur kandang belum terpasang/terbaca: daftar tampil seperti dulu tanpa nomor kandang.
    muatPapanKandang(supabase, branch || null),
  ]);
  const kandangDari = kandangPerPasien(papanKandang);
  const rowsByTab = filter === FILTER_LUNAS_BELUM_PULANG
    ? (records ?? []).filter((r) => isLunasBelumPulang(r, billingStatuses.get(r.visit_id)))
    : (records ?? []);
  // Pencarian (Andri, 9 Nov): disaring dari daftar yang sudah dibaca — nama hewan, pemilik, no. HP, dokter.
  // ponytail: saring di server Next, bukan di DB; tab "Semua" ikut batas baca 1.000 baris terbaru.
  const kunci = q.toLowerCase();
  const rows = kunci
    ? rowsByTab.filter((r) => {
        const visit = one(r.visits as Rel<{ pets: Rel<{ name: string }>; customers: Rel<{ name: string; phone: string }> }>);
        const pet = one(visit?.pets ?? null);
        const cust = one(visit?.customers ?? null);
        return [pet?.name, cust?.name, cust?.phone, r.doctor_name, kandangDari.get(r.id as string)?.code].some((v) => (v ?? "").toLowerCase().includes(kunci));
      })
    : rowsByTab;
  const tertinggal = bolehLihatTertinggal && dailyLogs
    ? laporanTertinggal(
        (records ?? []).filter((r) => !r.discharged_at).map((r) => ({
          id: r.id as string,
          label: one(one(r.visits as Rel<{ pets: Rel<{ name: string }> }>)?.pets ?? null)?.name ?? "—",
        })),
        dailyLogs, hariIniWIB)
    : [];

  const counts = {
    total: (allRecs ?? []).filter((r) => !r.discharged_at).length,
    hariIni: (allRecs ?? []).filter((r) => tglWIB(r.admitted_at) === hariIniWIB).length,
    // Yang dihitung: masih di klinik & sudah boleh pulang (perlu ditindaklanjuti staff).
    // Sebelumnya semua pasien berstatus "sembuh" ikut terhitung selamanya — termasuk
    // yang sudah pulang berbulan-bulan lalu, jadi angkanya cuma naik dan tak pernah turun.
    sembuh: (allRecs ?? []).filter((r) => r.condition_status === "sembuh" && !r.discharged_at).length,
    kritis: (allRecs ?? []).filter((r) => r.condition_status === "kritis" && !r.discharged_at).length,
  };

  const nowMs = new Date().getTime();
  const lamaInap = (admitted: string, discharged?: string | null) => {
    const akhir = discharged ? new Date(discharged).getTime() : nowMs;
    const days = Math.max(1, Math.ceil((akhir - new Date(admitted).getTime()) / 86400000));
    return `${days} Hari`;
  };

  return (
    <>
      <div style={{ marginBottom: 4 }}>
        <Link href="/klinik" className="back-btn"><i className="ti ti-arrow-left" /> Kembali</Link>
      </div>

      {/* Judul besar + filter cabang (gaya referensi) */}
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 14 }}>
        <div style={{ width: 44, height: 44, borderRadius: 11, background: "#fffbeb", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
          <i className="ti ti-bed" style={{ fontSize: 22, color: "#d97706" }} />
        </div>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>STATUS RAWAT INAP</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>Pantau daftar pasien yang sedang dirawat inap di setiap cabang</div>
        </div>
        {papanKandang && (
          <Link href={`/klinik/rawat-inap/kandang${branch ? `?cabang=${branch}` : ""}`} className="btn-def" style={{ marginLeft: "auto", padding: "7px 14px", fontSize: 11.5, textDecoration: "none", alignSelf: "flex-end" }}>
            <i className="ti ti-layout-grid" /> Kandang
          </Link>
        )}
        <form method="GET" style={{ marginLeft: papanKandang ? 0 : "auto", display: "flex", gap: 6, alignItems: "flex-end" }}>
          <input type="hidden" name="filter" value={filter} />
          <div>
            <label style={{ fontSize: 10, color: "var(--tm)", display: "block", marginBottom: 3 }}>Pilih Cabang</label>
            <select className="fi" name="branch" defaultValue={branch} style={{ width: "min(100%, 260px)", fontSize: 11.5 }}>
              <option value="">Semua Cabang</option>
              {(branches ?? []).map((b) => <option key={b.id} value={b.id}>{branchDisplayName(b, labelCatalog ?? [])}</option>)}
            </select>
          </div>
          <button type="submit" className="btn-acc" style={{ padding: "7px 14px", fontSize: 11.5, background: "var(--posb)" }}>
            <i className="ti ti-refresh" /> Refresh
          </button>
        </form>
      </div>

      {/* Card counters berwarna (gaya referensi) */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4,1fr)", gap: 12, marginBottom: 14 }}>
        {([
          { label: "TOTAL RAWAT INAP", val: counts.total, color: "var(--posb)", bg: "#eff6ff", icon: "ti-bed" },
          { label: "RAWAT INAP HARI INI", val: counts.hariIni, color: "#d97706", bg: "#fffbeb", icon: "ti-clock" },
          { label: "SEMBUH / BOLEH PULANG", val: counts.sembuh, color: "#16a34a", bg: "#e8f5ee", icon: "ti-paw" },
          { label: "KRITIS", val: counts.kritis, color: "#b91c1c", bg: "#fef2f2", icon: "ti-alert-circle" },
        ] as const).map((c) => (
          <div key={c.label} className="card" style={{ padding: 16, display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ width: 44, height: 44, borderRadius: 11, background: c.bg, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
              <i className={`ti ${c.icon}`} style={{ color: c.color, fontSize: 22 }} />
            </div>
            <div>
              <div style={{ fontSize: 10, color: c.color, fontWeight: 700, letterSpacing: ".03em" }}>{c.label}</div>
              <div style={{ fontSize: 26, fontWeight: 800, color: "#141413", lineHeight: 1.1 }}>{c.val}</div>
              <div style={{ fontSize: 10, color: "var(--tm)" }}>Pasien</div>
            </div>
          </div>
        ))}
      </div>

      {tertinggal.length > 0 && (
        <section data-testid="laporan-tertinggal" className="p2ban" style={{ display: "block", marginBottom: 14, background: "#fffbeb", border: ".5px solid #fcd34d", color: "#92400e" }}>
          <div style={{ fontWeight: 800, fontSize: 12, marginBottom: 4 }}>
            <i className="ti ti-clipboard-off" /> Laporan tertinggal — {tertinggal.length} pasien aktif belum ada laporan harian hari ini
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 11.5 }}>
            {tertinggal.map((t) => (
              <li key={t.id}>
                <Link href={`/klinik/rawat-inap/${t.id}`}>{t.label}</Link>
                {t.daysSince === null ? " — belum pernah ada laporan" : t.daysSince > 1 ? ` — laporan terakhir ${t.daysSince} hari lalu` : ""}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="crm-sec">
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12 }}>
          <i className="ti ti-clipboard-list" style={{ fontSize: 18, color: "var(--posb)" }} />
          <div style={{ fontSize: 13, fontWeight: 800, color: "var(--posb)", letterSpacing: ".02em" }}>DAFTAR PASIEN RAWAT INAP</div>
        </div>

        <div style={{ display: "flex", gap: 4, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
          {[
            { key: "aktif", label: "Sedang Dirawat" },
            { key: "semua", label: "Semua (termasuk pulang)" },
            { key: FILTER_LUNAS_BELUM_PULANG, label: "Lunas belum pulang" },
          ].map((t) => (
            <Link key={t.key} href={`/klinik/rawat-inap?filter=${t.key}${branch ? `&branch=${branch}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`} className="back-btn"
              style={{ padding: "5px 12px", borderRadius: 7, border: ".5px solid var(--bd)",
                background: filter === t.key ? "var(--sb)" : "#fff", color: filter === t.key ? "#fff" : "var(--tm)" }}>
              {t.label}
            </Link>
          ))}
          <form method="GET" role="search" style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            <input type="hidden" name="filter" value={filter} />
            {branch && <input type="hidden" name="branch" value={branch} />}
            <input className="fi" type="search" name="q" defaultValue={q} aria-label="Cari pasien rawat inap"
              placeholder={papanKandang ? "Cari hewan, kandang, pemilik, no. HP, dokter…" : "Cari hewan, pemilik, no. HP, dokter…"} style={{ width: "min(100%, 260px)", fontSize: 11.5 }} />
            <button type="submit" className="btn-acc" style={{ padding: "6px 12px", fontSize: 11.5, background: "var(--posb)" }}>
              <i className="ti ti-search" /> Cari
            </button>
            {q && (
              <Link href={`/klinik/rawat-inap?filter=${filter}${branch ? `&branch=${branch}` : ""}`} className="btn-def"
                style={{ padding: "6px 10px", fontSize: 11.5, textDecoration: "none" }}>Hapus</Link>
            )}
          </form>
        </div>

        {hanyaAktif && (
          <div style={{ fontSize: 11, color: "var(--tm)", marginBottom: 10 }}>
            Pasien yang sudah dipulangkan tidak tampil di sini; lihat tab Semua/Pulang (&ldquo;Semua (termasuk pulang)&rdquo;).
          </div>
        )}

        <div style={{ overflowX: "auto" }}>
          <table className="tbl" style={{ minWidth: 940 }}>
            <thead>
              <tr><th style={{ width: 30 }}>No.</th><th>Pasien</th><th>Tipe</th><th>Pemilik</th><th>Cabang</th><th>Dokter PIC</th><th>Tanggal Masuk</th><th>Lama Inap</th><th>Kondisi</th><th>Catatan</th><th>Aksi</th><th>Tagihan</th></tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => {
                const visit = one(r.visits as Rel<{ pets: Rel<{ name: string; species: string | null; breed: string | null; dob: string | null; photo_url: string | null }>; customers: Rel<{ name: string; phone: string }> }>);
                const pet = one(visit?.pets ?? null);
                const cust = one(visit?.customers ?? null);
                const br = one(r.branches as Rel<{ name: string }>);
                const age = petAge(pet?.dob);
                const billing = billingStatuses.get(r.visit_id) ?? BILLING_UNREAD;
                const lunasBelumPulang = isLunasBelumPulang(r, billingStatuses.get(r.visit_id));
                const laporan = r.discharged_at ? null : dailyLogs ? laporanHarian(dailyLogs.get(r.id as string) ?? [], hariIniWIB) : "tidak-terbaca" as const;
                return (
                  <tr key={r.id}>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{idx + 1}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <PetPhoto url={pet?.photo_url} />
                        <div>
                          <div style={{ fontWeight: 600, color: "var(--posb)" }}>{pet?.name ?? "—"}</div>
                          <div style={{ fontSize: 10, color: "var(--tm)" }}>{pet?.species}{pet?.breed ? ` / ${pet.breed}` : ""}{age ? ` · ${age}` : ""}</div>
                        </div>
                      </div>
                    </td>
                    <td><span className={`bge ${stayTypes.get(r.id) === "pet_hotel" ? "b" : "o"}`}>{STAY_TYPE_LABEL[stayTypes.get(r.id) ?? "sakit"]}</span>
                      {!r.discharged_at && kandangDari.has(r.id as string) && (
                        <div style={{ marginTop: 4 }}><span className="bge b" style={{ fontWeight: 700, whiteSpace: "nowrap" }}>Kandang {kandangDari.get(r.id as string)!.code}</span></div>
                      )}
                      {!r.discharged_at && !kandangDari.has(r.id as string) && cabangPunyaKandang(papanKandang, String(r.branch_id)) && (
                        <div style={{ marginTop: 4 }}><Link href={`/klinik/rawat-inap/${r.id}#kandang`} className="bge o" style={{ textDecoration: "none", whiteSpace: "nowrap" }}>Belum pilih kandang</Link></div>
                      )}
                    </td>
                    <td><div style={{ fontSize: 11.5 }}>{cust?.name ?? "—"}</div><div style={{ fontSize: 10, color: "var(--tm)" }}>{cust?.phone}</div></td>
                    <td style={{ fontSize: 11 }}>{br?.name ?? "—"}</td>
                    <td style={{ fontSize: 11 }}>{r.doctor_name ?? "—"}</td>
                    <td style={{ fontSize: 11, color: "var(--tm)" }}>{new Date(r.admitted_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                    <td style={{ fontSize: 11 }}>
                      {lamaInap(r.admitted_at, r.discharged_at)}
                      {r.discharged_at && <div style={{ fontSize: 9, color: "var(--tm)" }}>sudah pulang</div>}
                    </td>
                    <td><span className={`bge ${COND_BADGE[r.condition_status] ?? "o"}`}>{CONDITION_LABEL[r.condition_status as keyof typeof CONDITION_LABEL] ?? r.condition_status}</span></td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)", maxWidth: 160 }}>{r.treatment_plan ?? "—"}</td>
                    <td>
                      {/* Formulir harian dikasih pintu langsung dari daftar: dokter jaga
                          mengisinya tiap giliran, dan menyuruh mereka membuka detail dulu
                          membuat formulirnya terasa "tidak ada" (masukan drh. Ilham, 25 Agu). */}
                      {laporan && (
                        <div style={{ marginBottom: 5 }}>
                          <span className={`bge ${laporan === "tidak-terbaca" ? "o" : laporan.state === "ada" ? "g" : "r"}`}>
                            Laporan hari ini: {laporan === "tidak-terbaca" ? "tidak terbaca" : laporan.state === "ada" ? `ada (${laporan.count})` : "belum"}
                          </span>
                        </div>
                      )}
                      {lunasBelumPulang && (
                        <div style={{ marginBottom: 5, display: "flex", gap: 5, alignItems: "center", flexWrap: "wrap" }}>
                          <span className="bge b">Lunas, belum dipulangkan</span>
                          {/* Hanya pintasan ke Ubah Kondisi di detail; tidak memulangkan dan tidak mengubah siapa yang boleh.
                              `pulang=1` membuat detail memilihkan "Sembuh / Boleh Pulang" dan memberi petunjuk
                              bahwa pasien baru keluar dari daftar setelah Simpan Kondisi ditekan (laporan klinik, 11 Nov). */}
                          <Link href={`/klinik/rawat-inap/${r.id}?pulang=1#ubah-kondisi`} className="btn-def"
                            style={{ padding: "3px 9px", fontSize: 10.5, textDecoration: "none" }}>
                            <i className="ti ti-door-exit" /> Pulangkan
                          </Link>
                        </div>
                      )}
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                        {!r.discharged_at && papanKandang && stayTypes.get(r.id) !== "pet_hotel" && (
                          <Link href={`/klinik/rawat-inap/${r.id}/cepat`} className="btn-acc"
                            style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", background: "#16a34a" }}>
                            <i className="ti ti-hand-click" /> Catat cepat
                          </Link>
                        )}
                        {!r.discharged_at && (
                          <Link href={`/klinik/rawat-inap/${r.id}/catatan`} className="btn-acc"
                            style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none", background: "var(--posb)" }}>
                            <i className="ti ti-clipboard-plus" /> Isi laporan harian
                          </Link>
                        )}
                        {/* Catatan harian pasien aktif bisa dikoreksi dari detail; setelah pulang hanya dilihat. */}
                        <Link href={`/klinik/rawat-inap/${r.id}`} className="btn-def" title={r.discharged_at ? "Lihat detail" : "Lihat / Edit catatan harian"} style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none" }}>
                          <i className={`ti ${r.discharged_at ? "ti-eye" : "ti-pencil"}`} /> {r.discharged_at ? "Lihat detail" : "Lihat / Edit"}
                        </Link>
                      </div>
                    </td>
                    {/* Tagihan berjalan: kasir tidak perlu membuka rekam medis dulu untuk
                        menagih tahap berikutnya atau menerima uang (Andri, 29 Oktober). */}
                    <td>
                      <div style={{ marginBottom: 5 }}><span className={`bge ${billing.badge}`}>{billing.label}</span></div>
                      <Link href={`/klinik/pembayaran/${r.visit_id}`} className="btn-acc"
                        style={{ padding: "4px 10px", fontSize: 10.5, textDecoration: "none" }}>
                        <i className="ti ti-cash" /> {billing.action}
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={12} style={{ textAlign: "center", color: "var(--td)", padding: "20px 0", fontSize: 11 }}>{q ? <>Tidak ada pasien yang cocok dengan &ldquo;{q}&rdquo;.</> : "Tidak ada pasien rawat inap."}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
