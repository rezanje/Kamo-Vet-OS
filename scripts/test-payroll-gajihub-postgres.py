#!/usr/bin/env python3
"""Payroll ala GajiHub: hak akses, kunci slip final, dan penjaga data (migrasi 20261227300000_payroll_gajihub.sql).

Native throwaway PostgreSQL only (full migration chain, data berlabel UJI). Never accepts a database URL, no network.

  python3 -I scripts/test-payroll-gajihub-postgres.py [--pg-bin DIR]
"""
import argparse, importlib.util, sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from native_postgres import NativePostgres  # noqa: E402

spec = importlib.util.spec_from_file_location("cuti", ROOT / "scripts/test-cuti-jatah-postgres.py")
cuti = importlib.util.module_from_spec(spec); spec.loader.exec_module(cuti)
GAGAL = []
U = lambda n: f"d8000000-0000-4000-8000-{n:012d}"
OWNER, FINANCE, ADMIN, STAFF, ONLINE = (U(i) for i in range(1, 6))
E1, E2, CAB = U(11), U(12), U(21)
TETAP, THR = U(31), U(32)
q = cuti.q


class Semua:
    """Seluruh migrasi, dengan toleransi koreksi data hosted yang sama seperti tes cuti."""
    def __init__(self, db): self.db = db
    def sql(self, s):
        if s.startswith("begin;\n-- Kategori pengeluaran rinci"): s = cuti.SEED + s
        if any(t in s for t in cuti.DATA_FIX):
            try: return self.db.sql(s)
            except RuntimeError: return ""
        return self.db.sql(s)


def cek(nama, ok, detail=""):
    print("PASS" if ok else "FAIL", nama, "" if ok else str(detail)[:300], flush=True)
    if not ok: GAGAL.append(nama)


def siapkan(h):
    peran = [(OWNER, "OWNER"), (FINANCE, "FINANCE"), (ADMIN, "ADMIN"), (STAFF, "STAFF"), (ONLINE, "ADMIN_ONLINE")]
    h.sql("insert into auth.users(id,raw_user_meta_data) values " + ",".join(f"({q(u)},'{{\"full_name\":\"UJI {r}\"}}'::jsonb)" for u, r in peran) + ";")
    h.sql("".join(f"update public.profiles set role={q(r)},is_active=true where id={q(u)};" for u, r in peran))
    h.sql(f"insert into public.branches(id,code,name,type,is_active) values ({q(CAB)},'UJI','UJI Cabang','KLINIK',true);")
    h.sql(f"insert into public.employees(id,nama,branch_id,status,profile_id) values ({q(E1)},'UJI Satu',{q(CAB)},'Aktif',{q(STAFF)}),({q(E2)},'UJI Dua',{q(CAB)},'Aktif',null);")
    h.sql(f"insert into public.payslip_templates(id,kode,nama,periode_tipe) values ({q(TETAP)},'uji-tetap','UJI Tetap','tetap'),({q(THR)},'uji-thr','UJI THR','tidak_tetap');")
    h.sql(f"insert into public.payrolls(periode,employee_id,status) values ('2026-06',{q(E1)},'final'),('2026-07',{q(E1)},'draft');")


def uji(h):
    isi = {
        "payroll_config": "(kunci,nilai) values ('thr','{\"a\":1}')",
        "employee_payroll_profiles": f"(employee_id,ptkp,bank_rekening) values ({q(E1)},'K/1','000')",
        "payroll_salary_changes": f"(employee_id,berlaku,gaji_lama) values ({q(E1)},'2026-07-10',1000)",
        "payroll_overrides": f"(periode,employee_id,kunci,nominal) values ('2026-07',{q(E1)},'lembur',5)",
        "payroll_manual_lines": f"(periode,employee_id,tipe,nama,nominal) values ('2026-07',{q(E1)},'tunjangan','UJI',5)",
        "payroll_runs": f"(id,template_id,nama,awal,akhir,periode) values ({q(U(41))},{q(THR)},'UJI THR','2026-07-01','2026-07-31','2026-07')",
        "payroll_run_slips": f"(id,run_id,employee_id,total) values ({q(U(42))},{q(U(41))},{q(E1)},100)",
        "payroll_attachments": f"(run_slip_id,path,nama,ukuran) values ({q(U(42))},'uji/a.pdf','a.pdf',10)",
    }
    for t, nilai in isi.items():
        for u, r in ((FINANCE, "FINANCE"), (ADMIN, "ADMIN"), (STAFF, "STAFF"), (ONLINE, "ADMIN_ONLINE")):
            cek(f"{t}: {r} tidak bisa menulis", h.err(f"insert into public.{t}{nilai};", u))
        cek(f"{t}: OWNER bisa menulis", not (e := h.err(f"insert into public.{t}{nilai};", OWNER)), e)
        baca = {r: h.val(f"select count(*) from public.{t}", u) for u, r in ((OWNER, "OWNER"), (FINANCE, "FINANCE"), (ADMIN, "ADMIN"), (STAFF, "STAFF"), (ONLINE, "ADMIN_ONLINE"))}
        cek(f"{t}: hanya OWNER & FINANCE membaca (karyawan pun tidak lihat barisnya sendiri di sini)", baca == dict(OWNER="1", FINANCE="1", ADMIN="0", STAFF="0", ADMIN_ONLINE="0"), baca)
        e = None
        try: h.val(f"select count(*) from public.{t}", OWNER, role="anon")
        except RuntimeError as x: e = str(x)
        cek(f"{t}: tanpa login ditolak", bool(e))

    h.val("update public.payroll_config set nilai='{\"a\":2}' where kunci='thr'", OWNER)
    cek("riwayat pengaturan mencatat nilai lama & baru", h.val("select (nilai_lama->>'a')||(nilai_baru->>'a') from public.payroll_config_history where nilai_lama is not null", OWNER) == "12")
    cek("riwayat pengaturan tidak bisa dihapus OWNER", h.err("delete from public.payroll_config_history;", OWNER))

    for t, v in (("payroll_overrides", "(periode,employee_id,kunci,nominal) values ('2026-06',{e},'lembur',5)"), ("payroll_manual_lines", "(periode,employee_id,tipe,nama,nominal) values ('2026-06',{e},'tunjangan','UJI',5)")):
        e = h.err(f"insert into public.{t}{v.format(e=q(E1))};", OWNER); cek(f"{t}: slip bulanan final terkunci", e and "PAYROLL_FINAL" in e, e)
        e = h.err(f"update public.{t} set periode='2026-06';", OWNER); cek(f"{t}: tidak bisa dipindah ke periode final", e and "PAYROLL_FINAL" in e, e)
    e = h.err(f"insert into public.employee_payslip_templates(employee_id,template_id) values ({q(E1)},{q(THR)});", OWNER)
    cek("slip tidak tetap tidak bisa jadi slip bulanan karyawan", e and "PAYROLL_SLIP_TIDAK_TETAP" in e, e)
    cek("slip tetap bisa dipasang", not (e := h.err(f"insert into public.employee_payslip_templates(employee_id,template_id) values ({q(E1)},{q(TETAP)});", OWNER)), e)
    e = h.err(f"update public.payslip_templates set periode_tipe='tidak_tetap' where id={q(TETAP)};", OWNER)
    cek("slip yang dipakai karyawan tidak bisa diubah jadi tidak tetap", e and "PAYROLL_SLIP_DIPAKAI" in e, e)
    cek("satu slip per karyawan per run", h.err(f"insert into public.payroll_run_slips(run_id,employee_id) values ({q(U(41))},{q(E1)});", OWNER))
    cek("run periode kembar ditolak", h.err(f"insert into public.payroll_runs(template_id,nama,awal,akhir,periode) values ({q(THR)},'UJI','2026-07-01','2026-07-31','2026-07');", OWNER))
    cek("akhir sebelum awal ditolak", h.err(f"insert into public.payroll_runs(template_id,nama,awal,akhir,periode) values ({q(THR)},'UJI','2026-08-02','2026-08-01','2026-08');", OWNER))
    cek("template yang dipakai run tidak bisa dihapus", h.err(f"delete from public.payslip_templates where id={q(THR)};", OWNER))

    h.val(f"update public.payroll_runs set status='final' where id={q(U(41))}", OWNER)
    for nama, s in (("ubah isi", f"update public.payroll_run_slips set total=1 where id={q(U(42))};"), ("hapus isi", f"delete from public.payroll_run_slips where id={q(U(42))};"),
                    ("tambah isi", f"insert into public.payroll_run_slips(run_id,employee_id) values ({q(U(41))},{q(E2)});"), ("buka kunci", f"update public.payroll_runs set status='draft' where id={q(U(41))};"), ("hapus slip", f"delete from public.payroll_runs where id={q(U(41))};")):
        e = h.err(s, OWNER); cek(f"slip tidak tetap final: {nama} ditolak", e and "PAYROLL_FINAL" in e, e)

    h.sql("alter table storage.objects enable row level security; grant select,insert,delete on storage.objects to authenticated;")
    ins = "insert into storage.objects(bucket_id,name) values('payroll-lampiran','uji/{}.pdf');"
    cek("lampiran: OWNER bisa unggah", not (e := h.err(ins.format("o"), OWNER)), e)
    for u, r in ((FINANCE, "FINANCE"), (ADMIN, "ADMIN"), (STAFF, "STAFF")): cek(f"lampiran: {r} tidak bisa unggah", h.err(ins.format(r), u))
    cek("lampiran: hanya OWNER & FINANCE bisa buka", [h.val("select count(*) from storage.objects where bucket_id='payroll-lampiran'", u) for u in (OWNER, FINANCE, ADMIN, STAFF)] == ["1", "1", "0", "0"])
    cek("bucket lampiran privat", h.sql("select public from storage.buckets where id='payroll-lampiran'") == "f")
    jejak = h.sql("select string_agg(distinct row_entity,',' order by row_entity) from public.activity_log where row_entity like 'payroll\\_%' or row_entity='employee_payroll_profiles'")
    cek("semua perubahan masuk Log Aktivitas", jejak == "employee_payroll_profiles,payroll_attachments,payroll_manual_lines,payroll_overrides,payroll_run_slips,payroll_runs,payroll_salary_changes", jejak)
    cek("Log Aktivitas payroll tanpa nominal & hanya untuk OWNER", h.sql("select count(*) from public.activity_log where row_entity in ('payroll_overrides','employee_payroll_profiles','payroll_run_slips') and (before_state<>'{}' or after_state<>'{}' or 'ADMIN'=any(reader_roles))") == "0")


def uji_bayar(h):
    """bayar_slip_gaji (20261228210000): bertahap, atomik, tidak bisa dobel."""
    import json
    P, K1, K2, R1 = "2026-09", U(51), U(52), U(53)
    h.sql(f"insert into public.payrolls(periode,employee_id,status,total,cicilan_kasbon,reimburse) values ('{P}',{q(E1)},'draft',900,100,50),('{P}',{q(E2)},'draft',500,0,0);")
    h.sql(f"insert into public.cash_advances(id,employee_id,jumlah,tenor_bulan,status) values ({q(K1)},{q(E1)},100,1,'Disetujui'),({q(K2)},{q(E2)},100,1,'Disetujui');")
    h.sql(f"insert into public.reimbursements(id,employee_id,kategori,jumlah,status) values ({q(R1)},{q(E1)},'UJI',50,'Disetujui');")
    def bayar(emp, total, ref, cicil=0, reim=0, kasbon=(), ids=(), kredit=None):
        slip = [dict(employee_id=emp, total=total, cicilan_kasbon=cicil, reimburse=reim, pph21=0, bpjs_karyawan=0, dibayar_tunai=0)]
        lines = [dict(code="710001", debit=total + cicil, credit=0), dict(code="182001", debit=0, credit=cicil), dict(code="120002", debit=0, credit=total if kredit is None else kredit)]
        arr = "array[" + ",".join(q(i) for i in ids) + "]::uuid[]"
        return f"select public.bayar_slip_gaji('{P}',{q(ref)},'2026-09-30','UJI',{q(json.dumps(slip))}::jsonb,{q(json.dumps([dict(id=i, jumlah=n) for i, n in kasbon]))}::jsonb,{arr},{q(json.dumps(lines))}::jsonb);"
    satu = dict(cicil=100, reim=50, kasbon=[(K1, 100)], ids=[R1])
    utuh = lambda: h.sql(f"select (select count(*) from public.payrolls where periode='{P}' and status='final')||'/'||(select count(*) from public.journal_entries where source='payroll' and source_ref like '{P}%')||'/'||(select count(*) from public.cash_advance_installments)||'/'||(select status from public.reimbursements where id={q(R1)})")
    for u, r in ((ADMIN, "ADMIN"), (STAFF, "STAFF"), (ONLINE, "ADMIN_ONLINE")): cek(f"bayar gaji: {r} ditolak", h.err(bayar(E1, 900, P + ":a", **satu), u))
    for nama, s in (("total berubah", bayar(E1, 901, P + ":a", **satu)), ("kasbon tidak dikirim", bayar(E1, 900, P + ":a", cicil=100, reim=50, ids=[R1])), ("kasbon milik orang lain", bayar(E1, 900, P + ":a", cicil=100, reim=50, kasbon=[(K2, 100)], ids=[R1])),
                    ("reimburse tidak dikirim", bayar(E1, 900, P + ":a", cicil=100, reim=50, kasbon=[(K1, 100)])), ("jurnal tidak seimbang", bayar(E1, 900, P + ":a", kredit=899, **satu)), ("ref periode lain", bayar(E1, 900, "2026-10:a", **satu))):
        e = h.err(s, OWNER); cek(f"bayar gaji: {nama} ditolak tanpa sisa tulisan", e and "PAYROLL_" in e and utuh() == "0/0/0/Disetujui", (e, utuh()))
    e = h.err(bayar(E1, 900, P + ":a", **satu), OWNER)
    cek("bayar gaji: satu karyawan dibayar, yang lain tetap draft", not e and utuh() == "1/1/1/Dibayar" and h.sql(f"select status||coalesce(jurnal_ref,'-') from public.payrolls where periode='{P}' and employee_id={q(E2)}") == "draft-", (e, utuh()))
    cek("bayar gaji: kasbon lunas, jurnal seimbang", h.sql(f"select (select status from public.cash_advances where id={q(K1)})||sum(l.debit)||'='||sum(l.credit) from public.journal_lines l join public.journal_entries e on e.id=l.entry_id where e.source_ref='{P}:a'") == "Lunas1000=1000")
    e = h.err(bayar(E1, 900, P + ":b", **satu), OWNER); cek("bayar gaji: tidak bisa dua kali", e and "PAYROLL_FINAL" in e, e)
    e = h.err(f"update public.payrolls set status='draft' where periode='{P}' and employee_id={q(E1)};", OWNER); cek("slip bulanan final tidak bisa jadi draft lagi", e and "PAYROLL_FINAL" in e, e)
    e = h.err(bayar(E2, 501, P + ":c"), FINANCE); cek("bayar gaji: FINANCE tidak bisa membayar angka lain", e and "PAYROLL_BERUBAH" in e and utuh() == "1/1/1/Dibayar", (e, utuh()))
    e = h.err(bayar(E2, 500, P + ":c"), FINANCE); cek("bayar gaji: FINANCE bisa membayar sisanya", not e and utuh() == "2/2/1/Dibayar", (e, utuh()))
    cek("bayar gaji: pembayarnya tercatat", h.sql(f"select disahkan_by from public.payrolls where periode='{P}' and employee_id={q(E2)}") == FINANCE)


def uji_finance(h):
    """20261230090000: FINANCE membayar tanpa hak tulis, menu HRIS-nya hanya Slip Gaji."""
    R, J = U(61), U(62)
    h.sql(f"insert into public.payrolls(periode,employee_id,status,total) values ('2026-08',{q(E1)},'draft',700); insert into public.payroll_runs(id,template_id,nama,awal,akhir,periode) values ({q(R)},(select id from public.payslip_templates where periode_tipe='tidak_tetap' limit 1),'THR UJI','2026-09-01','2026-09-30','2026-09'); insert into public.payroll_run_slips(run_id,employee_id,total) values ({q(R)},{q(E1)},300);")
    tetap = lambda: h.sql(f"select (select total||status from public.payrolls where periode='2026-08')||'/'||(select status from public.payroll_runs where id={q(R)})||'/'||(select sum(total) from public.payroll_run_slips where run_id={q(R)})||'/'||(select count(*) from public.payroll_overrides where periode='2026-08')")
    for nama, s in (("total slip", "update public.payrolls set total=9 where periode='2026-08';"), ("status slip", "update public.payrolls set status='final' where periode='2026-08';"), ("hapus slip", "delete from public.payrolls where periode='2026-08';"),
                    ("isian slip", f"insert into public.payroll_overrides(periode,employee_id,kunci,nominal) values ('2026-08',{q(E1)},'gaji_pokok',9);"), ("nominal THR", f"update public.payroll_run_slips set total=9 where run_id={q(R)};"),
                    ("status THR", f"update public.payroll_runs set status='final' where id={q(R)};"), ("gaji pokok", f"insert into public.employee_base_salaries(employee_id,gaji_pokok) values ({q(E1)},9) on conflict (employee_id) do update set gaji_pokok=9;"),
                    ("rekening", f"insert into public.employee_payroll_profiles(employee_id,bank_rekening) values ({q(E1)},'9') on conflict (employee_id) do update set bank_rekening='9';")):
        gaji = lambda: h.sql("select coalesce(string_agg(gaji_pokok::text,',' order by employee_id),'-') from public.employee_base_salaries") + h.sql("select coalesce(string_agg(bank_rekening,',' order by employee_id),'-') from public.employee_payroll_profiles")
        a = (tetap(), gaji()); h.err(s, FINANCE); cek(f"FINANCE tidak bisa mengubah {nama}", (tetap(), gaji()) == a, (tetap(), a))
    kunci = f"select public.kunci_slip_khusus({q(R)});"
    for u, r in ((ADMIN, "ADMIN"), (STAFF, "STAFF"), (ONLINE, "ADMIN_ONLINE")): cek(f"bayar THR: {r} ditolak", h.err(kunci, u))
    e = h.err(kunci, FINANCE); cek("bayar THR: tanpa jurnal ditolak", e and "PAYROLL_JURNAL" in e, e)
    jurnal = lambda n: h.sql(f"delete from public.journal_lines where entry_id={q(J)}; delete from public.journal_entries where id={q(J)}; insert into public.journal_entries(id,no_jurnal,tanggal,deskripsi,source,source_ref) values ({q(J)},'JRN-UJI-61','2026-09-30','UJI','payroll','run:{R}'); insert into public.journal_lines(entry_id,account_id,debit,credit) select {q(J)},id,case when code='710002' then {n} else 0 end,case when code='710002' then 0 else {n} end from public.coa_accounts where code in ('710002','120002');")
    jurnal(299); e = h.err(kunci, FINANCE); cek("bayar THR: jurnal beda nilai ditolak", e and "PAYROLL_JURNAL" in e, e)
    jurnal(300); e = h.err(kunci, FINANCE); cek("bayar THR: FINANCE bisa mengunci", not e and h.sql(f"select status||disahkan_by from public.payroll_runs where id={q(R)}") == "final" + FINANCE, e)
    e = h.err(kunci, OWNER); cek("bayar THR: tidak bisa dua kali", e and "PAYROLL_FINAL" in e, e)
    cek("menu FINANCE: bawaan tetap + HRIS", h.sql("select string_agg(module_id::text,',' order by module_id::text collate \"C\") from public.role_modules where role='FINANCE'") == "aset-tetap,buku-besar,dashboard,hris,kas-bank,laporan,pajak")
    cek("menu FINANCE: HRIS hanya Slip Gaji", h.sql("select module_id||allowed::text from role_settings_private.submenu_policies where role='FINANCE'") == "hris{hris.penggajian}")
    cek("penjaga Akses Grup menyala lagi", h.err("insert into public.role_modules(role,module_id) values ('FINANCE','pos');", FINANCE) and h.sql("select count(*) from pg_trigger where tgname in ('role_settings_atomic_guard','submenu_policy_guard') and tgenabled<>'O'") == "0")


def uji_kasbon(h):
    """20261231600000: kasbon karyawan (182011) dipisah dari selisih closing (182001)."""
    isi = (ROOT / "supabase/migrations/20261231600000_pisah_kasbon_karyawan.sql").read_text()
    akun = "select string_agg(a.code||'='||a.name||'<'||p.code,',' order by a.code) from public.coa_accounts a join public.coa_accounts p on p.id=a.parent_id where a.code in ('182001','182003','182011')"
    jadi = "182001=Kasbon Selisih Closing<182000,182003=Pinjaman Karyawan<182000,182011=Kasbon Karyawan<182000"
    cek("kasbon: nama & akun baru terpasang", h.sql(akun) == jadi, h.sql(akun))
    awal = "delete from public.coa_accounts where code='182011'; update public.coa_accounts set name='Cashbon Karyawan' where code='182001';"
    def coba(siap):
        try: return h.sql("begin;" + awal + siap + isi + akun + ";rollback;")
        except RuntimeError as x: return str(x)
    baru = "insert into public.coa_accounts(code,name,type,normal_balance,parent_id,is_header) select '{}','{}','ASET','D',id,false from public.coa_accounts where code='182000';"
    cek("kasbon: dari kondisi Production sekarang", jadi in coba(""), coba(""))
    ganti = "update public.coa_accounts set name='Kasbon Closing' where code='182001';"
    cek("kasbon: nama buatan pengguna tidak ditimpa", jadi.replace("Selisih Closing", "Closing") in coba(ganti), coba(ganti))
    cek("kasbon: 182011 yang sudah dibuat pengguna dipakai", jadi in coba(baru.format("182011", "Kasbon Karyawan")))
    cek("kasbon: akun kembar dengan kode lain ditolak", "sudah ada dengan kode lain" in coba(baru.format("182012", "Kasbon Karyawan")))
    cek("kasbon: 182011 untuk akun lain ditolak", "sudah dipakai untuk akun lain" in coba(baru.format("182011", "Deposit Sewa")))
    K = U(71)
    e = h.err(f"insert into public.cash_advances(id,employee_id,jumlah,status,akun_piutang) values ({q(K)},{q(E1)},100,'Disetujui','182003');", OWNER); cek("kasbon: akun selain dua itu ditolak", e and "akun_piutang" in e, e)
    e = h.err(f"insert into public.cash_advances(id,employee_id,jumlah,status,akun_piutang) values ({q(K)},{q(E1)},100,'Disetujui','182011');", OWNER); cek("kasbon: akun asal tersimpan", not e, e)
    cek("kasbon: FINANCE bisa membaca akun asal saat membayar", h.val(f"select akun_piutang from public.cash_advances where id={q(K)}", FINANCE) == "182011")


def main():
    p = argparse.ArgumentParser(); p.add_argument("--pg-bin", default="/usr/lib/postgresql/16/bin"); a = p.parse_args()
    with NativePostgres(a.pg_bin) as db:
        cuti.fixture.DisposablePostgres.bootstrap(Semua(db))
        h = cuti.H(db); siapkan(h); uji(h); uji_bayar(h); uji_finance(h); uji_kasbon(h)
    print(f"{'GAGAL: ' + ', '.join(GAGAL) if GAGAL else 'SEMUA LULUS'}")
    sys.exit(1 if GAGAL else 0)


main()
