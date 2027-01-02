import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { SecHeader } from "@/components/SecHeader";
import { bolehKelolaMaster } from "@/lib/master-guard";
import { groomingDoctorRequired, isGroomingOutlet } from "@/lib/grooming-requirements";
import { simpanAturanGroomingCabang, simpanLokasiCabang } from "./actions";
import { IdentitasCabangForm } from "./IdentitasCabangForm";
import { LokasiCabangForm } from "./LokasiCabangForm";
import { LOGO_BUCKET, jalurLogoSah } from "@/lib/cabang-identitas";

// REAL data. branches = readable by all authenticated; warehouses = RLS-filtered
// (STAFF sees only assigned-branch warehouses, OWNER/ADMIN see all).
// Cabang baru dibuat OWNER di Perusahaan → Cabang (U11). Yang bisa diubah dari sini
// titik lokasi absen, aturan grooming, dan identitas dokumen cetak (alamat, telepon, logo; nama tetap di Perusahaan → Cabang).
export default async function CabangPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; success?: string }>;
}) {
  const { error, success } = await searchParams;
  const supabase = await createClient();
  const bolehKelola = await bolehKelolaMaster();

  const [{ data: branches }, { data: warehouses }, { data: groomingRules, error: groomingRulesError }] = await Promise.all([
    supabase.from("branches").select("id, code, name, type, is_active, lat, lng, radius_m").order("name"),
    supabase.from("warehouses").select("code, name, type, branches(name)").order("code"),
    supabase.from("branch_grooming_rules").select("branch_id,doctor_required"),
  ]);

  // Identitas dokumen cetak dibaca terpisah: gagal baca tidak boleh merusak bagian lain layar ini.
  type IdentitasRow = { id: string; alamat: string | null; telepon: string | null; logo_path: string | null };
  let identitas: IdentitasRow[] = []; let identitasGalat = false;
  const logoUrl = new Map<string, string>();
  try {
    const { data, error: idError } = await supabase.from("branches").select("id, alamat, telepon, logo_path");
    if (idError) throw idError;
    identitas = (data ?? []) as IdentitasRow[];
    const paths = identitas.filter((r) => r.logo_path && jalurLogoSah(r.id, r.logo_path)).map((r) => r.logo_path as string);
    if (paths.length) {
      const { data: signed } = await supabase.storage.from(LOGO_BUCKET).createSignedUrls(paths, 3600);
      for (const s of signed ?? []) if (s.path && s.signedUrl) logoUrl.set(s.path, s.signedUrl);
    }
  } catch { identitasGalat = true; }
  const identitasById = new Map(identitas.map((r) => [r.id, r]));

  const cabang = (branches ?? []) as {
    id: string; code: string; name: string; type: string; is_active: boolean;
    lat: number | null; lng: number | null; radius_m: number;
  }[];
  const berlokasi = cabang.filter((b) => b.lat !== null && b.lng !== null).length;
  const groomingByBranch = new Map((groomingRules ?? []).map(rule => [rule.branch_id, rule.doctor_required]));

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 11 }}>
        <Link href="/pengaturan" className="back-btn">
          <i className="ti ti-arrow-left" /> Kembali
        </Link>
        <span style={{ color: "var(--td)" }}>·</span>
        <span style={{ fontSize: 13, fontWeight: 500 }}>Cabang &amp; Gudang</span>
      </div>

      {error && (
        <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c" }}>
          <i className="ti ti-alert-circle" /> {error}
        </div>
      )}
      {success && (
        <div className="p2ban" style={{ background: "#e8f5ee", border: ".5px solid #86efac", color: "#15803d" }}>
          <i className="ti ti-circle-check" /> {success === "grooming" ? "Aturan grooming cabang tersimpan." : "Lokasi cabang tersimpan."}
        </div>
      )}

      <div className="pg-sub" style={{ marginBottom: 10 }}>
        {cabang.length} cabang · {warehouses?.length ?? 0} gudang dapat diakses ·
        {" "}{berlokasi} cabang sudah punya titik absen
      </div>

      <div className="crm-sec">
        <SecHeader
          num="01" title="IDENTITAS CABANG DI DOKUMEN CETAK"
          desc="Logo, nama, alamat, dan telepon cabang yang tercetak di kop dokumen: rekam medis, invoice, resep, struk, dan Faktur Penjualan (sesuai cabang penerbit dokumennya, termasuk DC dan petshop). Kosong = kop memakai nama cabang saja."
        />
        {identitasGalat ? <p role="alert">Identitas cabang belum dapat dimuat. Muat ulang sebelum menyimpan.</p> : cabang.map((b) => {
          const idn = identitasById.get(b.id);
          return (
            <IdentitasCabangForm
              key={b.id} bolehKelola={bolehKelola}
              branch={{ id: b.id, code: b.code, name: b.name, alamat: idn?.alamat ?? null, telepon: idn?.telepon ?? null, logoUrl: idn?.logo_path ? (logoUrl.get(idn.logo_path) ?? null) : null }}
            />
          );
        })}
        <div style={{ fontSize: 10, color: "var(--td)", marginTop: 8 }}>
          Nama cabang diubah di Perusahaan › Cabang (tombol Ubah). Semua cabang ditampilkan di sini, termasuk DC dan petshop.
        </div>
      </div>

      <div className="crm-sec">
        <SecHeader
          num="02" title="LOKASI ABSEN CABANG"
          desc="Absen staf hanya diterima dari dalam radius ini. Titik kosong = staf tidak bisa absen di cabang itu sampai titiknya diisi."
        />
        {/* Satu form utuh per cabang, bukan tabel: input yang ditaruh di luar <form>
            lalu disambung lewat atribut form= tidak ikut terkirim ke server action. */}
        <div>
          {cabang.map((b) => (
            <LokasiCabangForm key={b.id} cabang={{ ...b, alamat: identitasById.get(b.id)?.alamat ?? null }} bolehKelola={bolehKelola} action={simpanLokasiCabang} />
          ))}
        </div>
        <div style={{ fontSize: 10, color: "var(--td)", marginTop: 8 }}>
          Cara isi titik: tekan <b>Pilih di peta</b>, cari nama tempat atau alamatnya (bisa juga tempel link Google Maps), geser pin sampai pas, lalu <b>Simpan</b>. Atau tekan{" "}
          <b>Pakai lokasi saya sekarang</b> saat sedang berada di cabang. Bisa juga salin angka dari
          Google Maps (mis. <code>-6.5971, 106.7991</code>) ke kolom lintang &amp; bujur.
        </div>
      </div>

      <div className="crm-sec">
        <SecHeader num="03" title="PELAKSANA GROOMING PER CABANG" desc="Groomer selalu wajib. Cabang berklinik juga memerlukan dokter, kecuali diatur berbeda di sini." />
        {groomingRulesError ? <p role="alert">Aturan grooming belum dapat dimuat. Muat ulang sebelum menyimpan.</p> : cabang.filter(branch => isGroomingOutlet(branch.type)).map(branch => (
          <form key={branch.id} action={simpanAturanGroomingCabang} style={{ display: "flex", gap: 12, alignItems: "end", flexWrap: "wrap", borderBottom: "1px solid var(--bd)", padding: "10px 0" }}>
            <input type="hidden" name="id" value={branch.id} />
            <div style={{ minWidth: 180, flex: "1 1 180px" }}><strong>{branch.name}</strong><div style={{ color: "var(--tm)" }}>{branch.code} · {branch.type}</div></div>
            <label className="flab">Pelaksana wajib untuk Grooming
              <select className="fi" name="doctor_required" defaultValue={groomingDoctorRequired(branch.type, groomingByBranch.get(branch.id)) ? "1" : "0"} disabled={!bolehKelola}>
                <option value="1">Dokter dan groomer</option>
                <option value="0">Groomer saja</option>
              </select>
            </label>
            {bolehKelola && <button type="submit" className="btn-def">Simpan</button>}
          </form>
        ))}
      </div>

      <div className="grid2" style={{ alignItems: "start" }}>
        <div className="card">
          <div className="card-hd">
            <i className="ti ti-building-store" style={{ color: "var(--acc)" }} /> Cabang
          </div>
          <table className="tbl">
            <thead>
              <tr><th>Kode</th><th>Nama</th><th>Tipe</th><th>Status</th></tr>
            </thead>
            <tbody>
              {cabang.map((b) => (
                <tr key={b.code}>
                  <td style={{ fontFamily: "monospace", fontSize: 10 }}>{b.code}</td>
                  <td>{b.name}</td>
                  <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{b.type}</td>
                  <td>
                    <span className={`bge ${b.is_active ? "g" : "x"}`}>
                      {b.is_active ? "Aktif" : "Nonaktif"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <div className="card-hd">
            <i className="ti ti-stack" style={{ color: "#16a34a" }} /> Gudang
          </div>
          <table className="tbl">
            <thead>
              <tr><th>Kode</th><th>Nama</th><th>Cabang</th><th>Tipe</th></tr>
            </thead>
            <tbody>
              {warehouses?.map((w) => {
                const branch = (Array.isArray(w.branches) ? w.branches[0] : w.branches) as { name: string } | undefined;
                return (
                  <tr key={w.code}>
                    <td style={{ fontFamily: "monospace", fontSize: 10 }}>{w.code}</td>
                    <td>{w.name}</td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{branch?.name ?? "—"}</td>
                    <td style={{ fontSize: 10.5, color: "var(--tm)" }}>{w.type}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
