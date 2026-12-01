import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { BackLink } from "@/components/BackLink";
import { createClient } from "@/lib/supabase/server";
import { adalahUuid, labelKondisi, ringkasMenginap, tanggalPendekWIB } from "@/lib/pet-hotel";
import { PetHotelError, muatDetail } from "@/lib/pet-hotel-server";

const rp = (n: number) => "Rp " + Math.round(n).toLocaleString("id-ID");

// Ringkasan menginap + serah-terima ke Tagihan. Penagihan TIDAK diubah di sini: hanya menampilkan item "Pet Hotel" yang sudah ada
// di tagihan kunjungan dan tautan ke layar yang sudah ada (Obat Khusus, Tagihan, Pulangkan).
export default async function RingkasanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!adalahUuid(id)) notFound();
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  let detail;
  try { detail = await muatDetail(supabase, id); } catch (e) {
    return <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>{e instanceof PetHotelError ? e.message : "Ringkasan belum dapat dimuat."}</div>;
  }
  if (!detail) notFound();
  const r = ringkasMenginap(detail);
  const { stay } = detail;

  // Item Pet Hotel yang SUDAH ada di tagihan kunjungan ini (hanya baca; tidak menambah/mengubah).
  const { data: rm } = await supabase.from("medical_records").select("id").eq("visit_id", stay.visit_id);
  const rmIds = (rm ?? []).map((x) => x.id as string);
  const { data: baris, error: barisError } = rmIds.length
    ? await supabase.from("prescription_items").select("id, nama_obat, qty, harga, satuan, jenis").in("medical_record_id", rmIds).ilike("nama_obat", "Pet Hotel%").order("nama_obat")
    : { data: [] as { id: string; nama_obat: string; qty: number; harga: number; satuan: string | null; jenis: string | null }[], error: null };
  const aktif = stay.stay_type === "pet_hotel" && !stay.discharged_at;
  const dipindah = !!detail.eskalasi;

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12, flexWrap: "wrap" }}>
        <BackLink href={`/klinik/pet-hotel/${id}`} className="back-btn"><i className="ti ti-arrow-left" /> {stay.pet_name ?? "Tamu"}</BackLink>
        <div>
          <div style={{ fontSize: 20, fontWeight: 800, color: "var(--sb)", lineHeight: 1.1 }}>RINGKASAN MENGINAP</div>
          <div style={{ fontSize: 11.5, color: "var(--tm)" }}>{stay.pet_name} · pemilik {stay.owner_name ?? "—"} · {stay.branch_name}</div>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10, marginBottom: 14 }} data-testid="ringkasan-angka">
        {[["Hari menginap", r.hari], ["Visit selesai", r.sesiSelesai], ["Slot terlewat", r.slotTerlewat], ["Slot dilewati", r.sesiDilewati], ["Foto", r.foto], ["Video", r.video],
          ["Kepatuhan feeding", r.kepatuhanPct === null ? "—" : `${r.kepatuhanPct}%`]].map(([l, v]) => (
          <div key={String(l)} className="card" style={{ padding: 12 }}><div style={{ fontSize: 10, color: "var(--tm)", fontWeight: 700 }}>{String(l).toUpperCase()}</div><div style={{ fontSize: 22, fontWeight: 800 }}>{v}</div></div>
        ))}
      </div>

      <section className="card" style={{ padding: 14, marginBottom: 14 }}>
        <b style={{ fontSize: 13, color: "var(--posb)" }}>CATATAN KONDISI TERAKHIR</b>
        <div style={{ fontSize: 12, marginTop: 6 }}>Kondisi terakhir: <b>{r.kondisiTerakhir ? labelKondisi(r.kondisiTerakhir) : "belum ada visit"}</b>. Masuk {tanggalPendekWIB(stay.admitted_at.slice(0, 10))}{stay.discharged_at ? ` · pulang ${new Date(stay.discharged_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}` : " · belum pulang"}.</div>
        {r.catatanKondisi.length === 0 ? <div style={{ fontSize: 12, color: "var(--tm)", marginTop: 6 }}>Belum ada catatan.</div> : (
          <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12 }}>{r.catatanKondisi.map((c, i) => <li key={i}>{c}</li>)}</ul>
        )}
      </section>

      <section className="card" style={{ padding: 14, marginBottom: 14 }} data-testid="serah-tagihan">
        <b style={{ fontSize: 13, color: "var(--posb)" }}>SERAH-TERIMA KE TAGIHAN</b>
        <p style={{ fontSize: 11.5, color: "var(--tm)", margin: "6px 0" }}>
          Penagihan tidak berubah: aplikasi tidak menambah atau mengubah baris tagihan dan tidak menagih otomatis. Paket menginap (per ukuran/hari) dan penanda
          &ldquo;Pet Hotel … (Visit 1)/(Visit 2)&rdquo; tetap dimasukkan kasir/staf seperti biasa lewat Obat Khusus. Panduan jumlah: <b>{r.hari} hari</b> menginap, <b>{r.sesiSelesai} visit</b> tercatat.
        </p>
        {barisError && <div role="alert" className="p2ban" style={{ color: "#b91c1c" }}>Item tagihan belum dapat dibaca; periksa di halaman Tagihan.</div>}
        {!barisError && (baris ?? []).length === 0 && <div style={{ fontSize: 12, color: "var(--tm)" }}>Belum ada item &ldquo;Pet Hotel&rdquo; pada tagihan kunjungan ini.</div>}
        {!barisError && (baris ?? []).length > 0 && (
          <div style={{ overflowX: "auto" }}>
            <table className="tbl" style={{ minWidth: 420 }}>
              <thead><tr><th>Item di tagihan</th><th>Jumlah</th><th>Harga satuan</th></tr></thead>
              <tbody>{(baris ?? []).map((b) => <tr key={b.id as string}><td>{b.nama_obat}</td><td>{b.qty} {b.satuan ?? ""}</td><td>{rp(Number(b.harga))}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
          <Link href={`/klinik/rawat-inap/${id}/obat-khusus`} className="btn-def" style={{ textDecoration: "none" }}><i className="ti ti-pill" /> Obat Khusus (tambah item)</Link>
          <Link href={`/klinik/pembayaran/${stay.visit_id}`} className="btn-def" style={{ textDecoration: "none" }}><i className="ti ti-cash" /> Tagihan / pembayaran</Link>
        </div>
      </section>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <Link href={`/klinik/pet-hotel/${id}/laporan`} className="btn-acc" style={{ textDecoration: "none", background: "var(--posb)" }}><i className="ti ti-printer" /> Laporan Menginap (cetak A4)</Link>
        <Link href={`/klinik/pet-hotel/${id}/galeri`} className="btn-def" style={{ textDecoration: "none" }}><i className="ti ti-photo" /> Galeri &amp; bagikan</Link>
        {aktif && <Link href={`/klinik/rawat-inap/${id}?pulang=1#ubah-kondisi`} className="btn-acc" style={{ textDecoration: "none", background: "#16a34a" }}><i className="ti ti-door-exit" /> Pulangkan (check-out)</Link>}
      </div>
      {aktif && <p style={{ fontSize: 11, color: "var(--tm)" }}>Check-out memakai &ldquo;Ubah kondisi &rarr; Sembuh / Boleh Pulang&rdquo; yang sudah ada di Rawat inap. Cetak Laporan Menginap sebelum atau sesudah check-out.</p>}
      {dipindah && <p style={{ fontSize: 11.5, color: "#92400e" }}>Tamu ini dipindah ke rawat inap sakit; tagihan mengikuti alur rawat inap.</p>}
    </>
  );
}
