import { NumberInput } from "@/components/NumberInput";
import { branchDisplayName } from "@/lib/branch-display";
import Link from "next/link";
import { BackLink } from "@/components/BackLink";
import { EmployeeOccupationField } from "@/components/EmployeeOccupationField";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { bolehKelolaMaster, bolehKelolaPayroll } from "@/lib/master-guard";
import { bacaGajiPokok } from "@/lib/employee-salary";
import { SecHeader } from "@/components/SecHeader";
import { SubmitButton } from "@/components/SubmitButton";
import { editKaryawan } from "../actions";
import { AkhiriPenugasanForm } from "../AkhiriPenugasanForm";
import { hariIniWIB } from "@/lib/tanggal";
import { cekPeranVsJabatan, pesanPeranVsJabatan } from "@/lib/peran-vs-jabatan";
import { keadaanPenugasan, labelPenugasan, tanggalSingkat } from "@/lib/employee-assignment";
import { pasangKomponen, lepasKomponen, pasangTemplateKaryawan } from "../../komponen-gaji/actions";

const rp = (value: number) => `Rp ${Number(value).toLocaleString("id-ID")}`;
type Komponen = { id: string; nama: string; tipe: string; nominal: number; is_active: boolean; calculation_basis: "fixed" | "net_turnover"; sales_source: string; sales_scope: string; rate_percent: number };

export default async function RincianKaryawanPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ edit?: string; error?: string; success?: string }>;
}) {
  if (!await bolehKelolaMaster()) redirect("/hris/karyawan");
  const { id } = await params;
  const { edit, error, success } = await searchParams;
  const supabase = await createClient();
  const aturGaji = await bolehKelolaPayroll();
  const [empResult, detailResult, componentsResult, assignedResult, branchesResult, penugasanResult, jejakResult] = await Promise.all([
    supabase.from("employees").select("id, nama, nik, jabatan, departemen, phone, email, tgl_masuk, status, branch_id, trashed_at, profile_id").eq("id", id).maybeSingle(),
    supabase.from("employee_import_details").select("fields, imported_at").eq("employee_id", id).maybeSingle(),
    supabase.from("salary_components").select("id, nama, tipe, nominal, is_active, calculation_basis, sales_source, sales_scope, rate_percent").order("nama"),
    supabase.from("employee_salary_components").select("id, component_id, nominal, rate_percent_override").eq("employee_id", id),
    supabase.from("branches").select("id, code, name, type, is_active"),
    supabase.from("employee_branch_assignments")
      .select("branch_id, role, effective_date, end_date, ended_reason").eq("employee_id", id).order("effective_date"),
    // Jejak perubahan cabang: hanya bisa dibaca OWNER/ADMIN (RLS), ditulis khusus
    // lewat RPC. Ditampilkan supaya "tercatat siapa yang mengubah" benar-benar
    // bisa dilihat, bukan cuma tersimpan.
    supabase.from("employee_branch_change_log")
      .select("id, action, old_branch_id, new_branch_id, branch_id, effective_date, end_date, reason, actor_id, created_at")
      .eq("employee_id", id).order("created_at", { ascending: false }).limit(20),
  ]);
  if (empResult.error) throw new Error("Profil karyawan gagal dimuat");
  const employee = empResult.data;
  if (employee?.trashed_at) redirect("/hris/karyawan?view=trash");
  if (!employee) notFound();
  // Jabatan tidak mengatur menu login; tandai bila role akunnya tidak lazim untuk jabatan klinisnya.
  const akunResult = employee.profile_id
    ? await supabase.from("profiles").select("role").eq("id", employee.profile_id).maybeSingle()
    : { data: null };
  const beda = cekPeranVsJabatan(employee.jabatan, (akunResult.data as { role: string } | null)?.role);
  const gajiPokok = aturGaji ? ((await bacaGajiPokok(supabase, [id])).get(id) ?? 0) : null;
  const nilai = (key: string): string | number | null =>
    key === "gaji_pokok" ? gajiPokok : (employee as Record<string, string | number | null>)[key];
  const branchCatalog = branchesResult.data ?? [];
  const namaCabang = (branchId: string) => {
    const branch = branchCatalog.find(item => item.id === branchId);
    return branch ? branchDisplayName(branch, branchCatalog) : "Cabang tidak ditemukan";
  };
  const primaryBranchName = employee.branch_id ? namaCabang(employee.branch_id) : "Belum ditentukan";
  // Cabang nonaktif tidak ditawarkan, kecuali cabang yang sedang dipakai karyawan ini.
  const pilihanCabang = branchCatalog
    .filter(branch => branch.is_active || branch.id === employee.branch_id)
    .map(branch => ({ id: branch.id, name: branchDisplayName(branch, branchCatalog) }))
    .sort((a, b) => a.name.localeCompare(b.name, "id"));
  const hariIni = hariIniWIB();
  type Penugasan = { branch_id: string; role: "PRIMARY" | "SECONDARY"; effective_date: string; end_date: string | null; ended_reason: string | null };
  const penugasan = ((penugasanResult.data ?? []) as Penugasan[]).map(row => ({
    ...row,
    branchName: namaCabang(row.branch_id),
    keadaan: keadaanPenugasan(row, hariIni),
    keterangan: labelPenugasan(row, hariIni),
  }));
  type JejakCabang = {
    id: string; action: string; old_branch_id: string | null; new_branch_id: string | null;
    branch_id: string | null; effective_date: string | null; end_date: string | null;
    reason: string | null; actor_id: string; created_at: string;
  };
  const jejak = (jejakResult.data ?? []) as JejakCabang[];
  const pelakuIds = [...new Set(jejak.map(row => row.actor_id))];
  const { data: pelakuData } = pelakuIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", pelakuIds)
    : { data: [] };
  const namaPelaku = new Map(((pelakuData ?? []) as { id: string; full_name: string | null }[])
    .map(row => [row.id, row.full_name ?? "Pengguna"]));
  const AKSI_JEJAK: Record<string, string> = {
    primary_branch: "Cabang utama dipindahkan",
    assignment_ended: "Penugasan diakhiri",
    assignment_reopened: "Penugasan dibuka kembali",
  };
  const detail = detailResult.data;
  const fields = detail?.fields && typeof detail.fields === "object" && !Array.isArray(detail.fields)
    ? detail.fields as Record<string, string> : {};
  const components = (componentsResult.data ?? []) as Komponen[];
  const assigned = (assignedResult.data ?? []) as { id: string; component_id: string; nominal: number | null; rate_percent_override: number | null }[];
  const componentMap = new Map(components.map(c => [c.id, c]));
  // H02: template slip + riwayat pengecualian (OWNER/FINANCE saja; RLS mengembalikan kosong untuk peran lain).
  const [templatesResult, linkResult, historyResult] = aturGaji ? await Promise.all([
    supabase.from("payslip_templates").select("id, kode, nama").eq("periode_tipe", "tetap").order("nama"),
    supabase.from("employee_payslip_templates").select("template_id").eq("employee_id", id).maybeSingle(),
    supabase.from("payslip_override_history").select("id, action, template_id, component_id, old_value, new_value, reason, changed_at")
      .eq("employee_id", id).order("changed_at", { ascending: false }).limit(20),
  ]) : [{ data: [], error: null }, { data: null, error: null }, { data: [], error: null }];
  const templates = (templatesResult.data ?? []) as { id: string; kode: string; nama: string }[];
  const templateId = (linkResult.data as { template_id: string } | null)?.template_id ?? "";
  const templateName = new Map(templates.map(t => [t.id, t.nama]));
  type Riwayat = { id: string; action: string; template_id: string | null; component_id: string | null; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> | null; reason: string | null; changed_at: string };
  const riwayat = (historyResult.data ?? []) as Riwayat[];
  const nilaiRiwayat = (v: Record<string, unknown> | null) => !v ? "—" : v.template_id ? templateName.get(String(v.template_id)) ?? "template" :
    v.rate_percent_override != null ? `${v.rate_percent_override}%` : v.nominal != null ? rp(Number(v.nominal)) : "ikut template/master";
  const LABEL_RIWAYAT: Record<string, string> = { template_set: "Template ditetapkan", template_removed: "Template dilepas", component_set: "Komponen/pengecualian diubah", component_removed: "Komponen dilepas" };
  const benefitError = componentsResult.error || assignedResult.error || templatesResult.error || linkResult.error || historyResult.error;
  const inputs = [
    ["nik", "NIK", "text"], ["nama", "Nama *", "text"], ["jabatan", "Jabatan", "text"],
    ["departemen", "Departemen", "text"], ["phone", "No. HP", "tel"], ["email", "Email", "email"],
    ["tgl_masuk", "Tanggal Masuk", "date"],
    ...(aturGaji ? [["gaji_pokok", "Gaji Pokok (Rp)", "number"] as const] : []),
  ] as const;
  return <>
    <BackLink href="/hris/karyawan" className="back-btn"><i className="ti ti-arrow-left" /> Kembali ke Karyawan</BackLink>
    {error && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{error}</div>}
    {success && <div role="status" className="p2ban" style={{ color: "#15803d" }}>{success === "benefit" ? "Benefit karyawan berhasil diperbarui." : "Data karyawan berhasil diperbarui."}</div>}
    {beda && <div role="alert" className="p2ban" data-testid="peran-vs-jabatan" style={{ color: "#b45309", marginTop: 8 }}>
      <i className="ti ti-alert-triangle" /> {pesanPeranVsJabatan(beda)}{" "}
      <Link href={`/pengaturan/pengguna/${employee.profile_id}/edit`}>Ubah role akun</Link>
      {["OWNER", "ADMIN", "ADMIN_UMUM"].includes(beda.sekarang) && " (akun Admin/Super Admin hanya bisa diubah Super Admin)"}
    </div>}
    <div className="crm-sec" style={{ marginTop: 12 }}>
      <SecHeader num="01" title="PROFIL KARYAWAN" desc={`${employee.nama} · ${employee.nik ?? "Tanpa NIK"}`} action={edit !== "1" ? <Link className="btn-def" href={`/hris/karyawan/${id}?edit=1`}><i className="ti ti-pencil" /> Edit Karyawan</Link> : undefined} />
      {edit === "1" ? <form action={editKaryawan}>
        <input type="hidden" name="id" value={id} />
        <div className="grid2">
          {inputs.map(([key, label, type]) => key === 'jabatan' ? <EmployeeOccupationField key={key} value={employee.jabatan} /> : <div key={key}>
            <label className="flab" htmlFor={key}>{label}</label>
            <NumberInput id={key} className="fi" name={key} type={type} defaultValue={nilai(key) ?? ""} required={key === "nama" || key === "gaji_pokok"} min={type === "number" ? 0 : undefined} step={type === "number" ? "any" : undefined} />
          </div>)}
          <div>
            <label className="flab" htmlFor="branch_id">Cabang utama{employee.status === "Aktif" ? " *" : ""}</label>
            <select id="branch_id" className="fi" name="branch_id" defaultValue={employee.branch_id ?? ""} required={employee.status === "Aktif"}>
              <option value="">Belum ditentukan</option>
              {pilihanCabang.map(branch => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </div>
          <div>
            <label className="flab" htmlFor="alasan_cabang">Alasan pindah cabang (opsional)</label>
            <input id="alasan_cabang" className="fi" name="alasan_cabang" minLength={3} maxLength={300} placeholder="Diisi bila cabang utama diganti" />
          </div>
          <div><label className="flab">Status</label><input type="hidden" name="status" value={employee.status} />{employee.status}<p>Gunakan aksi di daftar karyawan untuk mengubah status dengan alasan. Status ini tidak mencabut akses login.</p></div>
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}><SubmitButton className="btn-acc" pendingText="Menyimpan…">Simpan Perubahan</SubmitButton><Link className="btn-def" href={`/hris/karyawan/${id}`}>Batal</Link></div>
      </form> : <dl className="grid2">
        {inputs.map(([key, label]) => <div key={key}><dt className="flab">{label.replace(" *", "")}</dt><dd style={{ margin: 0 }}>{key === "gaji_pokok" ? rp(gajiPokok ?? 0) : nilai(key) || "—"}</dd></div>)}
        <div><dt className="flab">Status</dt><dd style={{ margin: 0 }}>{employee.status}</dd></div>
      </dl>}
      <p>Cabang utama: <b>{branchesResult.error ? "Gagal dimuat" : primaryBranchName}</b>. Ganti cabang utama lewat tombol Edit Karyawan di atas; perubahannya tercatat beserta pelakunya.</p>
    </div>
    <div className="crm-sec">
      <SecHeader num="02" title="PENUGASAN CABANG" desc="Cabang utama dan cabang tambahan tempat orang ini boleh dipilih sebagai petugas."
        action={<Link className="btn-def" href="/hris/karyawan/penugasan">Tambah penugasan</Link>} />
      {penugasanResult.error ? <p role="alert">Penugasan cabang gagal dimuat. Muat ulang halaman.</p> : <div style={{ overflowX: "auto" }}>
        <table className="tbl"><thead><tr><th>Cabang</th><th>Jenis</th><th>Mulai</th><th>Keadaan</th><th>Alasan berakhir</th><th>Aksi</th></tr></thead><tbody>
          {penugasan.map(row => <tr key={row.branch_id} style={{ opacity: row.keadaan === "berakhir" ? .6 : 1 }}>
            <td style={{ fontSize: 11 }}>{row.branchName}</td>
            <td style={{ fontSize: 11, color: "var(--tm)" }}>{row.role === "PRIMARY" ? "Cabang utama" : "Tambahan"}</td>
            <td style={{ fontSize: 11 }}>{tanggalSingkat(row.effective_date, hariIni)}</td>
            <td style={{ fontSize: 11 }}>{row.keadaan === "berjalan" ? "Berjalan" : row.keadaan === "akan-datang" ? "Belum berlaku" : "Berakhir"}{row.keterangan ? ` · ${row.keterangan}` : ""}</td>
            <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{row.ended_reason ?? "—"}</td>
            <td>{row.role === "PRIMARY" ? <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Ubah lewat Edit Karyawan</span>
              : row.end_date ? <span style={{ fontSize: 10.5, color: "var(--tm)" }}>Sudah diakhiri</span>
              : <AkhiriPenugasanForm employeeId={id} branchId={row.branch_id} branchName={row.branchName} today={hariIni} minDate={row.effective_date} />}</td>
          </tr>)}
          {!penugasan.length && <tr><td colSpan={6} style={{ fontSize: 11, color: "var(--td)", textAlign: "center", padding: "12px 0" }}>Belum ada penugasan cabang untuk karyawan ini.</td></tr>}
        </tbody></table>
      </div>}
      <div style={{ marginTop: 14 }}>
        <b style={{ fontSize: 11 }}>Riwayat perubahan cabang</b>
        {jejakResult.error ? <p role="alert" style={{ fontSize: 11 }}>Riwayat perubahan cabang gagal dimuat.</p>
          : !jejak.length ? <p style={{ fontSize: 10.5, color: "var(--tm)" }}>Belum ada perubahan cabang yang tercatat untuk karyawan ini.</p>
          : <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr>
              <th>Waktu</th><th>Perubahan</th><th>Dari → ke</th><th>Tanggal</th><th>Alasan</th><th>Oleh</th>
            </tr></thead><tbody>
              {jejak.map(row => <tr key={row.id}>
                <td style={{ fontSize: 10.5 }}>{new Date(row.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</td>
                <td style={{ fontSize: 10.5 }}>{AKSI_JEJAK[row.action] ?? row.action}</td>
                <td style={{ fontSize: 10.5 }}>
                  {row.action === "primary_branch"
                    ? `${row.old_branch_id ? namaCabang(row.old_branch_id) : "Belum ada"} → ${row.new_branch_id ? namaCabang(row.new_branch_id) : "—"}`
                    : row.branch_id ? namaCabang(row.branch_id) : "—"}
                </td>
                <td style={{ fontSize: 10.5 }}>
                  {row.end_date ? `berakhir ${tanggalSingkat(row.end_date, hariIni)}`
                    : row.effective_date ? `mulai ${tanggalSingkat(row.effective_date, hariIni)}` : "—"}
                </td>
                <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{row.reason ?? "—"}</td>
                <td style={{ fontSize: 10.5 }}>{namaPelaku.get(row.actor_id) ?? "Pengguna"}</td>
              </tr>)}
            </tbody></table></div>}
      </div>
    </div>
    {aturGaji && <div className="crm-sec">
      <SecHeader num="03" title="BENEFIT & KOMPONEN GAJI" desc="Gaji pokok, tunjangan, insentif omzet, dan potongan yang berlaku untuk karyawan ini." action={<Link className="btn-def" href={`/hris/komponen-gaji?emp=${id}`}>Master Komponen</Link>} />
      <p>Gaji pokok: <b>{rp(gajiPokok ?? 0)}</b>. Nominal atau persentase khusus kosong mengikuti master. Perubahan berlaku pada perhitungan gaji berikutnya; slip yang telah disahkan tetap tersimpan.</p>
      {benefitError ? <p role="alert">Komponen gaji gagal dimuat. Muat ulang halaman sebelum mengubah benefit.</p> : <>
        <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>Komponen</th><th>Jenis</th><th>Nominal / tarif</th><th>Aksi</th></tr></thead><tbody>
          {assigned.map(a => { const c = componentMap.get(a.component_id); return <tr key={a.id}><td>{c?.nama ?? "Komponen tidak tersedia"}{c && !c.is_active && " (Nonaktif)"}</td><td>{c?.tipe ?? "—"}</td><td>{c?.calculation_basis === "net_turnover" ? `${a.rate_percent_override ?? c.rate_percent}% omzet neto · ${c.sales_source}/${c.sales_scope}` : rp(a.nominal ?? c?.nominal ?? 0)}{(c?.calculation_basis === "net_turnover" ? a.rate_percent_override === null : a.nominal === null) && " (ikut master)"}</td><td><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{c && <Link className="btn-def" href={`/hris/komponen-gaji?${new URLSearchParams({ emp: id, edit: c.id })}`} style={{ fontSize: 10.5 }}>Edit master</Link>}<form action={lepasKomponen}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="employee_id" value={id} /><input type="hidden" name="return_to" value="profil" /><SubmitButton className="btn-def" pendingText="Melepas…">Lepas</SubmitButton></form></div></td></tr>; })}
          {!assigned.length && <tr><td colSpan={4}>Belum ada komponen benefit untuk karyawan ini.</td></tr>}
        </tbody></table></div>
        <form action={pasangTemplateKaryawan} style={{ marginTop: 12, display: "flex", gap: 8, alignItems: "flex-end", flexWrap: "wrap" }}>
          <input type="hidden" name="employee_id" value={id} />
          <div><label className="flab" htmlFor="payslip-template">Template slip gaji</label>
            <select id="payslip-template" className="fi" name="template_id" defaultValue={templateId}>
              <option value="">Tanpa template (komponen per karyawan saja)</option>
              {templates.map(t => <option key={t.id} value={t.id}>{t.nama} ({t.kode})</option>)}
            </select></div>
          <SubmitButton className="btn-def" pendingText="Menyimpan…">Simpan template</SubmitButton>
          <Link href="/hris/komponen-gaji" style={{ fontSize: 11 }}>Atur isi template</Link>
        </form>
        <p style={{ fontSize: 11 }}>Komponen di template berlaku otomatis. Komponen yang dipasang di bawah pada komponen yang sama adalah pengecualian khusus karyawan ini dan wajib diberi alasan.</p>
        <form action={pasangKomponen} style={{ marginTop: 12 }}>
          <input type="hidden" name="employee_id" value={id} /><input type="hidden" name="return_to" value="profil" />
          <div className="grid2"><div><label className="flab" htmlFor="component">Komponen *</label><select id="component" className="fi" name="component_id" required defaultValue=""><option value="">Pilih komponen untuk tambah atau ubah tarif</option>{components.filter(c => c.is_active).map(c => <option key={c.id} value={c.id}>{c.nama} · {c.tipe} · {c.calculation_basis === "net_turnover" ? `${c.rate_percent}% omzet neto` : rp(c.nominal)}</option>)}</select></div><div><label className="flab" htmlFor="nominal">Nominal khusus (Rp, hanya tetap)</label><NumberInput id="nominal" className="fi" name="nominal" type="number" min={0} step="any" placeholder="Kosong = ikut master" /></div><div><label className="flab" htmlFor="rate_percent_override">Persentase khusus (hanya omzet)</label><NumberInput id="rate_percent_override" className="fi" name="rate_percent_override" type="number" min={0.0001} max={100} step="0.0001" placeholder="Kosong = ikut master" /></div><div><label className="flab" htmlFor="override_reason">Alasan pengecualian (wajib bila menimpa template)</label><input id="override_reason" className="fi" name="override_reason" maxLength={300} /></div></div>
          <SubmitButton className="btn-acc" pendingText="Menyimpan…" style={{ marginTop: 12 }}>Simpan Benefit</SubmitButton>
        </form>
      </>}
      {!benefitError && riwayat.length > 0 && <div style={{ overflowX: "auto", marginTop: 12 }}>
        <b style={{ fontSize: 11 }}>Riwayat template & pengecualian</b>
        <table className="tbl"><thead><tr><th>Waktu</th><th>Perubahan</th><th>Komponen</th><th>Sebelum</th><th>Sesudah</th><th>Alasan</th></tr></thead><tbody>
          {riwayat.map(r => <tr key={r.id}><td>{new Date(r.changed_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</td><td>{LABEL_RIWAYAT[r.action] ?? r.action}</td>
            <td>{r.component_id ? componentMap.get(r.component_id)?.nama ?? "—" : "—"}</td><td>{nilaiRiwayat(r.old_value)}</td><td>{nilaiRiwayat(r.new_value)}</td><td>{r.reason ?? "—"}</td></tr>)}
        </tbody></table></div>}
      <p><Link href="/hris/penggajian">Buka Penggajian & Slip Gaji</Link></p>
    </div>}
    <div className="crm-sec"><SecHeader num="04" title="RINCIAN IMPOR EXCEL" desc="Data tambahan dari sumber impor." />
      {detailResult.error ? <p>Rincian impor gagal dimuat.</p> : !detail ? <p>Belum ada rincian dari unggahan Excel.</p> : <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(210px,1fr))", gap: 12 }}>{Object.entries(fields).map(([label, value]) => <div key={label}><dt className="flab">{label}</dt><dd style={{ margin: 0, overflowWrap: "anywhere" }}>{value || "—"}</dd></div>)}</dl>}
    </div>
  </>;
}
