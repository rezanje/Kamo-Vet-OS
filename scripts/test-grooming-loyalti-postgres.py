#!/usr/bin/env python3
"""Grooming Loyalti (migrasi *_grooming_loyalti.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-grooming-loyalti-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations [--only M01,M02] | --digest] [--attach]
  (default)   rantai (semua migrasi KECUALI kandidat) + kandidat: suite supabase/tests/grooming_loyalti.sql (>= 120 asersi) harus 0 gagal; pemasangan kedua gagal tertutup.
  --baseline  rantai TANPA kandidat: suite harus GAGAL tanpa satu pun asersi lulus (RED) dan tidak ada objek okr_*.
  --digest    'nothing else changed': md5 fungsi (+ACL), trigger, kolom, constraint, policy, index di luar objek baru identik sebelum/sesudah kandidat;
              baris data lama tidak berubah selain 2 baris katalog aksi Akses Grup.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach    pakai klaster dev yang sudah berjalan (scratch/lg_root.txt, database 'postgres' = rantai tanpa kandidat) alih-alih membangun rantai baru.
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_grooming_loyalti.sql'))[0]
SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
E2E = ROOT / 'supabase/tests/grooming_loyalti_e2e.sql'
FLAGOFF = ROOT / 'supabase/tests/grooming_loyalti_flagoff.sql'
R6 = ROOT / 'supabase/tests/grooming_loyalti_r6.sql'   # putaran 6: BODY saja; dirangkai dengan pembantu e2e (r6_text)
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')

SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008','740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;\n")
DATA_FIX_KEYS = ('koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'sambung_jurnal_pengeluaran', 'saldo_awal_kas_toko_ke_cabang')
PRELUDE = ("alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;"
           "alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;")


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


class Cluster:
    def __init__(self, root, psql, as_user=None):
        self.root, self.psql, self.as_user = root, psql, as_user or []

    def raw(self, sql, dbname='postgres'):
        env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': dbname, 'PGTZ': 'Asia/Jakarta'}
        r = subprocess.run(self.as_user + [self.psql, '-X', '-qAt', '-h', str(self.root), '-U', 'postgres', '-v', 'ON_ERROR_STOP=1'], input=sql, text=True, capture_output=True, env=env)
        return r.returncode, r.stdout, r.stderr

    def clone(self, name, template='postgres'):
        self.raw('drop database if exists %s' % name); rc, o, e = self.raw('create database %s template %s' % (name, template))
        if rc: raise RuntimeError(e)

    def apply(self, name, text):
        rc, out, err = self.raw('begin;\n' + text + '\ncommit;', name)
        if rc: raise RuntimeError((err + out)[-600:])

    def suite(self, name, text=None):
        # Tiap suite berjalan pada KLON SEGAR dari basis data 'name' (yang tidak pernah menjalankan uji): suite lain yang di-rollback meninggalkan baris mati, lalu autoanalyze mencatat statistik
        # 'tabel kosong' sehingga perencana memilih nested loop dan suite berikutnya (sifat acak e2e) menjadi ratusan kali lebih lambat secara acak. Klon segar menghilangkan sumber ketidakpastian itu.
        sub = name + '_s'
        self.clone(sub, name)
        try: rc, out, err = self.raw(text if text is not None else SUITE.read_text(), sub)
        finally: self.raw('drop database if exists %s with (force)' % sub)
        passes = [l.split('\t', 1)[1] for l in out.splitlines() if l.startswith('PASS\t')]
        fails = [l for l in out.splitlines() if l.startswith('FAIL\t')]
        why = ''
        if rc:
            errs = [l for l in err.splitlines() if 'ERROR:' in l]
            why = (errs[0] if errs else (err.strip().splitlines()[-1] if err.strip() else 'error'))[:400]
        return rc == 0 and not fails, passes, fails, why


FAILFAST_OK = ("create function pg_temp.ok(p_name text, p_ok boolean, p_info text default '') returns void language plpgsql as $$ begin "
               "insert into pg_temp.res(name, ok, info) values (p_name, coalesce(p_ok, false), p_info); if not coalesce(p_ok, false) then raise exception 'FAILFAST %', p_name; end if; end $$;")
OK_SQL = "create function pg_temp.ok(p_name text, p_ok boolean, p_info text default '') returns void language sql as $$ insert into pg_temp.res(name, ok, info) values (p_name, coalesce(p_ok, false), p_info) $$;"


def r6_text():
    """Suite putaran 6 = bagian pembantu e2e (sampai 'do $x1$') + body r6 (yang menutup dengan keluaran + rollback)."""
    e2e = E2E.read_text()
    return e2e[:e2e.index('do $x1$')] + R6.read_text()


def failfast(text):
    """Untuk mutasi: asersi pertama yang GAGAL menghentikan suite (kill dibuktikan oleh nama asersi 'FAILFAST <nama>', bukan galat harness)."""
    assert text.count(OK_SQL) == 1
    return text.replace(OK_SQL, FAILFAST_OK)


CAND_OVERRIDE = []
TAG = ['']  # --tag: akhiran nama basis data klon supaya dua runner mutasi dapat berjalan paralel pada klaster yang sama


def nm(x): return x + TAG[0]


def cand_text(): return Path(CAND_OVERRIDE[0]).read_text() if CAND_OVERRIDE else (MIGRATIONS / CAND).read_text()


def build_chain():
    """Bangun rantai (semua migrasi tracked KECUALI kandidat) pada klaster baru; kembalikan (context manager NativePostgres, Cluster)."""
    sys.path.insert(0, str(ROOT / 'scripts'))
    spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
    fixture = importlib.util.module_from_spec(spec); spec.loader.exec_module(fixture)
    from native_postgres import NativePostgres
    data_fix = [f.read_text() for f in MIGRATIONS.glob('*.sql') if any(k in f.name for k in DATA_FIX_KEYS)]

    class Hook:
        def __init__(self, db): self.db = db
        def __getattr__(self, k): return getattr(self.db, k)
        def sql(self, source):
            if source.startswith('begin;\n-- Kategori pengeluaran rinci'): source = SEED + source
            if any(t in source for t in data_fix):
                try: return self.db.sql(source)
                except RuntimeError: return ''
            return self.db.sql(source)

    tracked = subprocess.run(['git', '-C', str(ROOT), 'ls-files', 'supabase/migrations'], capture_output=True, text=True, check=True).stdout.split()
    return fixture, NativePostgres, Hook, tracked


def with_cluster(a, fn):
    if a.attach:
        root = Path((SCRATCH / 'lg_root.txt').read_text().strip())
        return fn(Cluster(root, str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='lgchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(PRELUDE)
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


# ------------------------------------------------------------------------------------------------ modes
MIN_ASSERT = 190
MIN_E2E = 50
MIN_R6 = 45
NEW_TABLES = "('loyalti_grooming_setting','loyalti_grooming_event','loyalti_grooming_audit','loyalti_grooming_voucher','loyalti_grooming_voucher_stempel')"


def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    ok, passes, fails, why = c.suite('cand')
    check('GREEN suite grooming loyalti pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok2, passes2, fails2, why2 = c.suite('cand', E2E.read_text())
    check('GREEN e2e (posting klinik nyata sebagai STAFF): %d lulus, %d gagal' % (len(passes2), len(fails2)), ok2 and len(passes2) >= MIN_E2E, why2 or '; '.join(fails2[:3]))
    ok3, passes3, fails3, why3 = c.suite('cand', r6_text())
    check('GREEN putaran 6 (M1 koreksi/bayar ulang, M2 campuran, m2 batal penerimaan, m3 RLS + RPC pemilik, m5): %d lulus, %d gagal' % (len(passes3), len(fails3)), ok3 and len(passes3) >= MIN_R6, why3 or '; '.join(fails3[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (tidak diam-diam terpasang ulang)', twice)
    txt = cand_text().lower()
    for fn in ('discount_explained_cap', 'assert_manual_discount', 'guard_sale_manual_discount'):
        check('V1: migrasi TIDAK menyentuh %s (tidak ada create/replace/alter/drop atas fungsi itu; tanpa tambalan, tanpa gerbang md5)' % fn,
              not re.search(r'(create\s+(or\s+replace\s+)?function|alter\s+function|drop\s+function)\s+[a-z_.]*\b' + fn + r'\b', txt) and 'lg_jangkar' not in txt)
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_audit)||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select enabled::text from public.promo_release_flags where flag='loyalti_grooming')", 'cand')
    check('pemasangan meninggalkan tabel data KOSONG, 1 baris pengaturan, flag MATI (suite di-rollback)', out.strip() == '0 0 1 false', out)
    for name, ok, detail in precond_core(c, cand_text()): check(name, ok, detail)


def precond_core(c, text):
    """Pagar flag: pada rantai yang flag-nya sudah bertambah (migrasi lain menambah 'zz_flag_lain'), pemasangan HARUS gagal tertutup (LG_PRECONDITION_FLAG) dan tidak meninggalkan apa pun;
    pada rantai biasa pemasangan berhasil. Mengembalikan daftar (nama, ok, detail)."""
    out_l = []
    c.clone(nm('pc'))
    c.raw("alter table public.promo_release_flags drop constraint promo_release_flags_flag_check; alter table public.promo_release_flags add constraint promo_release_flags_flag_check check (flag in ('syarat_hasil', 'below_hpp', 'promo_picker', 'zz_flag_lain'));", nm('pc'))
    try: c.apply(nm('pc'), text); msg = ''
    except RuntimeError as ex: msg = str(ex)
    sisa = c.raw("select (select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'loyalti\\_%' escape '\\')||' '||(select pg_get_constraintdef(oid) from pg_constraint where conname='promo_release_flags_flag_check')", nm('pc'))[1].strip()
    out_l.append(('PRECOND flag lain sudah ada di CHECK flag: pemasangan ditolak LG_PRECONDITION_FLAG, tidak ada tabel loyalti, CHECK flag lain tidak berubah', 'LG_PRECONDITION_FLAG' in msg and sisa.startswith('0 ') and 'zz_flag_lain' in sisa, (msg + ' | ' + sisa)[-300:]))
    c.raw('drop database if exists %s with (force)' % nm('pc'))
    return out_l


def run_baseline(c, a):
    c.clone('base')
    ok, passes, fails, why = c.suite('base')
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d)' % len(passes), (not ok) and len(passes) == 0, why)
    rc, out, err = c.raw("select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'loyalti\\_%' escape '\\'", 'base')
    check('BASELINE: tidak ada tabel loyalti_* pada rantai tanpa kandidat', out.strip() == '0', out)


DIGEST = r"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' and p.proname not like 'loyalti\_grooming%' and p.proname not like 'guard\_loyalti%' and p.proname not like 'lg\_%'),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal and tg.tgrelid::regclass::text not like '%loyalti\_grooming%' and tg.tgrelid::regclass::text not like '%lg\_izin%' and tg.tgname not like 'lg\_%'),
c as (select table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema='public' and table_name not like 'loyalti\_grooming%'),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text not like '%loyalti\_grooming%' and conname <> 'promo_release_flags_flag_check' and conname not like 'lg\_%'),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy where polrelid::regclass::text not like '%loyalti\_grooming%' and polname not like 'lg\_lyl\_baca%'),
ix as (select schemaname||'.'||indexname k, md5(indexdef) h from pg_indexes where schemaname='public' and tablename not like 'loyalti\_grooming%'),
a as (select 'F'||k k,h from f union all select 'T'||k,h from t union all select 'C'||k,h from c union all select 'K'||k,h from k union all select 'P'||k,h from po union all select 'I'||k,h from ix)
select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;
"""
ROWS = ("select (select count(*) from public.journal_entries)||' '||(select count(*) from public.expenses)||' '||(select count(*) from public.customers)||' '||(select count(*) from public.profiles)"
        "||' '||(select count(*) from public.invoices)||' '||(select count(*) from public.sales)||' '||(select count(*) from public.promos)"
        "||' '||(select md5(string_agg(flag||enabled::text, ',' order by flag)) from public.promo_release_flags where flag<>'loyalti_grooming')")


def run_digest(c, a):
    c.clone('old'); c.clone('new')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    ro = c.raw(DIGEST, 'old'); rn = c.raw(DIGEST, 'new')
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    if o == '0 ERR' or n == '0 ERR': print('DIGEST SQL error:', (ro[2] or rn[2])[:400], flush=True)
    check('DIGEST fungsi, trigger, kolom, constraint, policy, index di luar objek baru (dan di luar 1 constraint flag) identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 1000, '')
    # putaran 6 (m3): satu-satunya perubahan RLS pada tabel lama = 2 kebijakan RESTRICTIVE baru (SELECT) di vouchers dan campaign_codes; tidak ada kebijakan lama yang berubah/hilang.
    q = r"select coalesce(string_agg(polrelid::regclass::text||'.'||polname||':'||polcmd::text||':'||polpermissive::text, ',' order by polname),'') from pg_policy where polname like 'lg\_lyl\_baca%'"
    ro = c.raw(q, 'old'); rn = c.raw(q, 'new')
    check('RLS: kebijakan baru HANYA lg_lyl_baca_vouchers + lg_lyl_baca_campaign_codes (restriktif, SELECT); sebelum migrasi tidak ada: %r | %r' % (ro[1].strip(), rn[1].strip()), ro[1].strip() == '' and rn[1].strip() in ('campaign_codes.lg_lyl_baca_campaign_codes:r:false,vouchers.lg_lyl_baca_vouchers:r:false', 'public.campaign_codes.lg_lyl_baca_campaign_codes:r:false,public.vouchers.lg_lyl_baca_vouchers:r:false'), ro[2] + rn[2])
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data lama tidak berubah (jurnal, pengeluaran, pelanggan, profil, invoice, struk, promo, flag lain): %s | %s' % (ro[1].strip()[:60], rn[1].strip()[:60]), ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2])
    # V1: TIDAK ADA fungsi lama yang berubah (discount_explained_cap, assert_manual_discount, guard_sale_manual_discount ikut dalam digest di atas) dan md5 jangkar sama dengan hosted.
    for sig, md5 in (('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)', None), ('clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)', None), ('public.guard_sale_manual_discount()', None)):
        ro = c.raw("select md5(pg_get_functiondef('%s'::regprocedure)||coalesce(proacl::text,'')) from pg_proc where oid='%s'::regprocedure" % (sig, sig), 'old'); rn = c.raw("select md5(pg_get_functiondef('%s'::regprocedure)||coalesce(proacl::text,'')) from pg_proc where oid='%s'::regprocedure" % (sig, sig), 'new')
        check('%s: definisi + ACL IDENTIK sebelum/sesudah migrasi (tidak ditambal)' % sig.split('(')[0], ro[1].strip() != '' and ro[1].strip() == rn[1].strip(), ro[1].strip() + ' | ' + rn[1].strip())
    rc, out, err = c.raw("select (select count(*) from public.promo_release_flags where flag='loyalti_grooming')||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select count(*) from public.loyalti_grooming_event)", 'new')
    check('satu-satunya baris data baru: 1 flag (MATI) + 1 pengaturan; buku besar kosong', out.strip() == '1 1 0', out)
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_voucher)||' '||(select count(*) from public.vouchers where code like 'LYLV-%')||' '||(select count(*) from public.campaign_codes where code like 'LYL-%')", 'new')
    check('tidak ada voucher/kode loyalti yang tertulis oleh migrasi (tanpa backfill)', out.strip() == '0 0 0', out)


# ------------------------------------------------------------------------------------------------ mutations
# (nama, lama, baru, jumlah kemunculan). Jangkar harus muncul PERSIS sejumlah itu. Mutan yang membuang token pemeriksaan-pasang mati saat PASANG ('install').
M = [
# V1 (kode voucher): mutan lama yang jangkarnya masih ada (kolam, sah, pengaturan, laporan, jejak) + mutan baru V01-V70 untuk setiap penjaga baru.
    ('M13 sah: retur yang dibatalkan tetap mengurangi', 'where r.source_line_id = e.baris_id and sr.voided_at is null', 'where r.source_line_id = e.baris_id', 1),
    ('M14 sah: pembatalan impor diabaikan', 'select e.batal_at is null and case e.sumber', 'select true and case e.sumber', 1),
    ('M15 events: tanggal mulai program diabaikan', "(e.sumber = 'impor' or e.tanggal >= (select s.tanggal_mulai", '(true or e.tanggal >= (select s.tanggal_mulai', 1),
    ('M41 rencana: akses cabang dibuang', 'if p_branch is null or not public.user_can_access_branch(p_branch) then', 'if false and (p_branch is null or not public.user_can_access_branch(p_branch)) then', 1),
    ('M42 catat: akses cabang dibuang', 'if v_branch is null or not public.user_can_access_branch(v_branch) then', 'if false and (v_branch is null or not public.user_can_access_branch(v_branch)) then', 1),
    ('M43 simpan: peran dibuang', "if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  if p_request_key", "if false then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  if p_request_key", 1),
    ('M44 baca_setting: peran dibuang', "if auth.uid() is null or not public.is_promo_manager() then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  v_flag", "if false then raise exception 'LG_AKSES: pengaturan grooming loyalti hanya untuk Owner, Admin, Admin Umum' using errcode = '42501'; end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  v_flag", 1),
    ('M45 simpan: ambang tidak divalidasi', 'if v_amb is null or v_amb not between 2 and 100 then', 'if false then', 1),
    ('M46 simpan: item bukan Jasa lolos', 'if v_n <> cardinality(array(select distinct x from unnest(v_hit || v_gr) x)) then', 'if false then', 1),
    ('M47 simpan: item gratis di luar item dihitung lolos', 'if exists (select 1 from unnest(v_gr) g where not (g = any (v_hit))) then', 'if false then', 1),
    ('M48 simpan: tidak idempoten', "if found then return jsonb_build_object('ulang', true, 'setting', v_prev); end if;", 'null;', 1),
    ('M49 simpan: tanggal mulai masa depan lolos', 'if v_mulai is null or v_mulai > clinic_private.lg_hari_ini() + 1 then', 'if false then', 1),
    ('M50 simpan: promo tidak diperiksa', 'if v_n <> cardinality(v_pk) then', 'if false then', 1),
    ('M51 laporan: peran tidak dibatasi', "if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: laporan", "if auth.uid() is null or v_role is null then raise exception 'LG_AKSES: laporan", 1),
    ('M54 jejak: event boleh dihapus', "if tg_op = 'DELETE' then\n    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';\n  end if;", "if false then\n    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';\n  end if;", 1),
    ('M55 jejak: isi event boleh diubah', "if (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from", "if false and (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from", 1),
    ('M56 jejak: audit boleh diubah', "raise exception 'LG_JEJAK: riwayat pengaturan grooming loyalti tidak dapat diubah atau dihapus.' using errcode = '42501';", 'return new;', 1),
    ('M57 pasang: flag bawaan HIDUP (install)', "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', false);", "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', true);", 1),
    ('M60 pasang: anon boleh simpan (install)', 'public.loyalti_grooming_kode_pemilik(uuid, text) from public, anon, service_role;', 'public.loyalti_grooming_kode_pemilik(uuid, text) from public, service_role;', 1),
    ('M77 status: riwayat penuh untuk semua peran', "v_penuh := clinic_private.lg_peran() in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') and clinic_private.lg_semua_cabang();", 'v_penuh := true;', 1),
    ('M78 status: baris tanpa cabang (impor) tampil untuk kasir', 'where v_penuh or (x.branch_id is not null and public.user_can_access_branch(x.branch_id))', 'where v_penuh or (x.branch_id is null or public.user_can_access_branch(x.branch_id))', 1),
    ('M80 laporan: VOLATILE (boleh menulis)', "language plpgsql stable security definer set search_path = '' as $$\ndeclare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;", "language plpgsql volatile security definer set search_path = '' as $$\ndeclare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;", 1),
    ('M81 sinkron massal: peran tidak dibatasi', "if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: sinkron", "if auth.uid() is null or v_role is null then raise exception 'LG_AKSES: sinkron", 1),
    ('M82 sinkron massal: batas per panggilan tidak divalidasi', 'if p_maks is null or p_maks < 1 or p_maks > 500 then', 'if false then', 1),
    ('M83 simpan: nilai minimum tidak divalidasi', 'if v_min is null or v_min < 0 or v_min > 100000000 then', 'if false then', 1),
    ('M86 sinkron massal: tanpa batas jumlah pemilik', 'order by 1 limit p_maks loop', 'order by 1 loop', 1),
    ('M87 semua cabang: peran apa pun dianggap akses semua cabang', "select coalesce((select p.role = 'OWNER' or coalesce(c.all_branches,", "select coalesce((select true or p.role = 'OWNER' or coalesce(c.all_branches,", 1),
    ('M98 promo master: hanya promo is_active SEKARANG dikenali (B-1)', 'where pi.item_id = p_item and (p_only is null or p.id = any (p_only))', 'where pi.item_id = p_item and p.is_active and (p_only is null or p.id = any (p_only))', 1),
    ('M99 status: riwayat penuh tanpa syarat akses semua cabang (m-4)', ' and clinic_private.lg_semua_cabang();\n  perform clinic_private.lg_sinkron(p_customer);', ';\n  perform clinic_private.lg_sinkron(p_customer);', 1),
    ('M100 events: FK ke customers dipasang lagi (M-4 deadlock)', '  customer_id uuid not null,\n  sumber text', '  customer_id uuid not null references public.customers(id),\n  sumber text', 1),
    ('M101 simpan: minimum wajib saat aktif dibuang (M-3)', 'if v_aktif and round(v_min, 2) <= 0 then', 'if false then', 1),
    ('M106 proses: sinkron tanpa kunci pemilik (M-4; dibunuh oleh uji balapan)', "  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));\n  for d in", '  for d in', 1),
    ('M107 lg_aktif: minimum > 0 tidak disyaratkan (M-3 berlapis)', "select public.promo_release_enabled('loyalti_grooming') and coalesce((select s.aktif and s.nilai_min_stempel > 0 from public.loyalti_grooming_setting s where s.id = 1), false) $$;", "select public.promo_release_enabled('loyalti_grooming') and coalesce((select s.aktif from public.loyalti_grooming_setting s where s.id = 1), false) $$;", 1),
    ('M06 kartu: gratis lebih dulu dari stempel pada waktu sama', "order by x.waktu, (x.jenis <> 'stempel'), x.created_at, x.id loop", "order by x.waktu, (x.jenis = 'stempel'), x.created_at, x.id loop", 1),
    ('M07 sah: invoice batal tetap dihitung', "i.voided_at is null and i.paid_status = 'Lunas'\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items", "i.paid_status = 'Lunas'\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items", 1),
    ('M08 sah: invoice tidak lunas dihitung', "i.voided_at is null and i.paid_status = 'Lunas'\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items", "i.voided_at is null\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items", 1),
    ('M09 sah: refund baris klinik diabaikan (stempel)', "and (e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id)))", 'and true)', 1),
    ('M10 sah: struk petshop batal dihitung', "s.voided_at is null and s.payments_finalized_at is not null\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items", "s.payments_finalized_at is not null\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items", 1),
    ('M11 sah: struk petshop belum final dihitung', "s.voided_at is null and s.payments_finalized_at is not null\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items", "s.voided_at is null\n          and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items", 1),
    ('M12 sah: retur petshop diabaikan (stempel)', "and (e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id\n                          where r.source_line_id = e.baris_id and sr.voided_at is null)))", 'and true)', 1),
    ('M91 sah: refund baris klinik membatalkan event GRATIS (M-2)', "(e.jenis <> 'stempel' or not exists (select 1 from public.clinic_refund_items", '(false or not exists (select 1 from public.clinic_refund_items', 1),
    ('M92 sah: retur petshop membatalkan event GRATIS (M-2)', "(e.jenis <> 'stempel' or not exists (select 1 from public.sales_return_items", '(false or not exists (select 1 from public.sales_return_items', 1),
    ('M23b normalisasi: promo_id petshop dalam daftar kecuali diabaikan', 'v_kec := (p_pid is not null and p_pid = any (st.promo_kecuali))', 'v_kec := (false and p_pid = any (st.promo_kecuali))', 1),
    ('M28 sinkron: CS KAMO PUSAT disinkron', r"""if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  -- URUTAN KUNCI""", r"""if p_customer is null or not clinic_private.lg_aktif() then return 0; end if;
  select * into st from public.loyalti_grooming_setting where id = 1;
  -- URUTAN KUNCI""", 1),
    ('M72 normalisasi: pengecualian promo dari master dibuang', 'or (v_idv = 0 and v_prom > 0.005 and cardinality(st.promo_kecuali) > 0 and clinic_private.lg_promo_cap(p_branch, p_item, p_qty, p_harga, p_tgl, st.promo_kecuali) >= v_prom - 0.005);', 'or false;', 1),
    ('M73 normalisasi: pengecualian master memakai SEMUA promo (bukan daftar)', 'p_qty, p_harga, p_tgl, st.promo_kecuali) >= v_prom - 0.005);', 'p_qty, p_harga, p_tgl) >= v_prom - 0.005);', 1),
    ('N06 komit: trigger petshop (update) tidak pernah cocok', "old.payments_finalized_at is null) execute function clinic_private.lg_komit('petshop');", "old.payments_finalized_at is not null) execute function clinic_private.lg_komit('petshop');", 1),
    ('N07 komit: trigger klinik (update paid_status) tidak pernah cocok', "old.paid_status is distinct from new.paid_status) execute function clinic_private.lg_komit('klinik');", "old.paid_status = new.paid_status) execute function clinic_private.lg_komit('klinik');", 1),
    ('N08 komit: trigger klinik (insert langsung lunas) tidak pernah cocok', "when (new.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');", "when (new.paid_status = 'Lunas-tidak' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');", 1),
    ('N09 komit: trigger petshop (insert langsung final) tidak pernah cocok', "when (new.payments_finalized_at is not null and new.voided_at is null) execute function clinic_private.lg_komit('petshop');", "when (new.payments_finalized_at is null and new.voided_at is null) execute function clinic_private.lg_komit('petshop');", 1),
    ('N10 pemilik: pemindahan pemilik kunjungan tercatat tidak ditolak', "    raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini", "    return new; raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini", 1),
    ('N11 pemilik: pemilik LAMA tidak disinkron sebelum pemeriksaan', '  if clinic_private.lg_aktif() then perform clinic_private.lg_sinkron(old.customer_id); end if;\n  if exists (select 1 from public.loyalti_grooming_event e join', '  if exists (select 1 from public.loyalti_grooming_event e join', 1),
    ('N12 proses: waktu event tidak monoton (memakai waktu dokumen apa adanya)', "v_w := greatest(p_waktu, coalesce((select max(e.waktu) from public.loyalti_grooming_event e where e.customer_id = p_customer), '-infinity'::timestamptz));", 'v_w := p_waktu;', 1),
    ('N13 sinkron: urutan petshop memakai waktu BUAT (created_at) bukan waktu bayar', "    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.payments_finalized_at\n      from public.sales s", "    select 'petshop'::text, s.id, s.branch_id, s.pet_id, s.created_at\n      from public.sales s", 1),
    ('N22 simpan: tanggal mulai eksplisit tidak diwajibkan saat aktivasi', "if v_aktif and not st.aktif and not (p_data ? 'tanggal_mulai') then", 'if false then', 1),
    ('N24 pasang: trigger kendala bukan ditunda (install)', 'create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially deferred', 'create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially immediate', 1),
    ('V01 tebus: pemilik voucher tidak diperiksa', "if v_lv.customer_id is distinct from p_customer then raise exception 'LG_VOUCHER_BUKAN_MILIK", "if false then raise exception 'LG_VOUCHER_BUKAN_MILIK", 1),
    ('V02 tebus: voucher batal tetap bisa ditebus', "if v_lv.status <> 'aktif' then raise exception", 'if false then raise exception', 1),
    ('V03 tebus: batas akhir masa berlaku diabaikan', 'if v_tgl < v_lv.berlaku_dari or v_tgl > v_lv.berlaku_sampai then', 'if v_tgl < v_lv.berlaku_dari then', 1),
    ('V04 tebus: batas awal masa berlaku diabaikan', 'if v_tgl < v_lv.berlaku_dari or v_tgl > v_lv.berlaku_sampai then', 'if v_tgl > v_lv.berlaku_sampai then', 1),
    ('V05 tebus: stempel pendukung gugur tidak diperiksa', "where s.voucher_id = v_lv.id and not clinic_private.lg_sah(e)) then\n    raise exception 'LG_VOUCHER_STEMPEL_GUGUR", "where s.voucher_id = v_lv.id and not clinic_private.lg_sah(e) and false) then\n    raise exception 'LG_VOUCHER_STEMPEL_GUGUR", 1),
    ('V06 tebus: tebus ganda (satu kali pakai) tidak diperiksa', "t.dokumen_id is distinct from p_dok and clinic_private.lg_sah(t)) then\n    raise exception 'LG_VOUCHER_SUDAH_DIPAKAI", "t.dokumen_id is distinct from p_dok and clinic_private.lg_sah(t) and false) then\n    raise exception 'LG_VOUCHER_SUDAH_DIPAKAI", 1),
    ('V07 tebus: program mati tidak menolak', "if not clinic_private.lg_aktif() then raise exception 'LG_VOUCHER_PROGRAM_MATI: program grooming loyalti sedang tidak aktif; kode voucher loyalti tidak dapat dipakai.' using errcode = 'P0001'; end if;\n  select * into v_lv", "if false then raise exception 'LG_VOUCHER_PROGRAM_MATI: program grooming loyalti sedang tidak aktif; kode voucher loyalti tidak dapat dipakai.' using errcode = 'P0001'; end if;\n  select * into v_lv", 1),
    ('V08 tebus: voucher dinonaktifkan tidak menolak', "if not v.is_active then raise exception 'LG_VOUCHER_NONAKTIF", "if false then raise exception 'LG_VOUCHER_NONAKTIF", 1),
    ('V09 tebus: nilai voucher berbeda dari terbitan tidak ditolak', 'or v.nilai <> v_lv.nilai or v.customer_id', 'or v.customer_id', 1),
    ('V10 tebus: ikatan pemilik pada baris vouchers tidak diperiksa', 'or v.customer_id is distinct from v_lv.customer_id or v.max_potongan', 'or v.max_potongan', 1),
    ('V11 tebus: plafon max_potongan / min_belanja lolos', 'or v.max_potongan is not null or coalesce(v.min_belanja, 0) <> 0 then', 'then', 1),
    ('V12 jumlah: batas bawah (potongan kurang) dibuang', 'if v_h < p_dv - v_n - 1 then', 'if false then', 1),
    ('V13 jumlah: batas atas peran tanpa izin dibuang', 'if v_h > v_cap - p_lv.nilai + p_dv + v_n + 1 then', 'if false then', 1),
    ('V14 jumlah: batas atas memakai nilai voucher penuh (bukan potongan sebenarnya)', 'if v_h > v_cap - p_lv.nilai + p_dv + v_n + 1 then', 'if v_h > v_cap + v_n + 1 then', 1),
    ('V15 jumlah: batas atas juga berlaku untuk peran berizin diskon manual', 'if auth.uid() is not null and not public.manual_discount_allowed() then\n    v_cap', 'if auth.uid() is not null then\n    v_cap', 1),
    ('V16 penggolong: gratis jatuh pada baris layak TERMAHAL', 'order by u.unet, u.bord, u.uunit limit 1)', 'order by u.unet desc, u.bord, u.uunit limit 1)', 1),
    ('V17 penggolong: item di luar daftar gratis ikut layak', 'where p_tebus and u.bq >= 1 and u.bitem = any (st.item_gratis) and u.bharga > 0', 'where p_tebus and u.bq >= 1 and u.bharga > 0', 1),
    ('V18 penggolong: baris harga bersih 0 layak', 'and u.bharga > 0 and u.unet > 0.005', 'and u.bharga > 0', 1),
    ('V19 penggolong: nilai gratis tidak dibatasi nilai voucher', 'round(least(p_nilai, u.unet), 2)', 'round(u.unet, 2)', 1),
    ('V20 penggolong: nilai gratis = nilai voucher penuh', 'round(least(p_nilai, u.unet), 2)', 'round(p_nilai, 2)', 1),
    ('V21 proses: pemeriksaan tebus ketat dilepas (komit)', '    if p_ketat then\n      perform clinic_private.lg_tebus_cek(v_lv, p_customer, p_waktu, p_dok);\n      v_tebus := true;', '    if p_ketat then\n      v_tebus := true;', 1),
    ('V22 proses: pemeriksaan jumlah ketat dilepas (komit)', '    elsif p_ketat then\n      perform clinic_private.lg_tebus_nilai_cek(v_lv, p_sumber, p_dok, p_customer, p_branch, v_dv);', '    elsif p_ketat then\n      null;', 1),
    ('V23 proses: dokumen tanpa baris layak lolos (tanpa galat)', "if v_tebus and p_ketat then raise exception 'LG_VOUCHER_TANPA_BARIS: dokumen ini tidak memuat baris grooming yang layak untuk voucher loyalti %.', v_lv.kode using errcode = 'P0001'; end if;\n    return 0;", 'return 0;', 1),
    ('V24 dokumen: dua voucher loyalti pada satu dokumen lolos', "if v_n > 1 then raise exception 'LG_VOUCHER_GANDA", "if false then raise exception 'LG_VOUCHER_GANDA", 1),
    ('V25 terbit: voucher terbit pada N stempel (bukan N-1)', 'v_need := st.ambang - 1;', 'v_need := st.ambang;', 1),
    ('V26 terbit: kode kampanye tanpa batas pemakaian', "values (v_kode, v_vid, 1, true, 'Voucher loyalti grooming (otomatis)')", "values (v_kode, v_vid, null, true, 'Voucher loyalti grooming (otomatis)')", 1),
    ('V27 terbit: voucher tidak terikat pemilik', "values (v_raw, 'nominal', v_nilai, true, v_hari, v_sampai, null, 0, true, p_customer)", "values (v_raw, 'nominal', v_nilai, true, v_hari, v_sampai, null, 0, true, null)", 1),
    ('V28 terbit: masa berlaku jauh melebihi jendela kartu', 'v_sampai := greatest(v_hari, case when st.voucher_hari is null then v_anchor + st.kedaluwarsa_hari else v_hari + st.voucher_hari end);', 'v_sampai := v_hari + 3650;', 1),
    ('V29 terbit: pengaturan masa berlaku voucher diabaikan', 'case when st.voucher_hari is null then v_anchor + st.kedaluwarsa_hari else v_hari + st.voucher_hari end', 'v_anchor + st.kedaluwarsa_hari', 1),
    ('V30 terbit: stempel terikat ikut dihitung bebas (voucher ganda untuk stempel sama)', 'filter (where not k.terikat)', 'filter (where true)', 1),
    ('V31 terbit: CS KAMO PUSAT dapat voucher', 'if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  v_need', 'if p_customer is null or not clinic_private.lg_aktif() then return 0; end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  v_need', 1),
    ('V32 terbit: nilai voucher bukan batas atas harga item gratis (nol)', 'if v_nilai <= 0 then return 0; end if;', 'if false then v_nilai := 1; end if;', 1),
    ('V33 kolam: kedaluwarsa kartu memakai >=', 'if cardinality(tgl) > 0 and e.tanggal > tgl[1] + st.kedaluwarsa_hari then ids', 'if cardinality(tgl) > 0 and e.tanggal >= tgl[1] + st.kedaluwarsa_hari then ids', 1),
    ('V34 kolam: kedaluwarsa akhir memakai >=', 'if cardinality(tgl) > 0 and p_on > tgl[1] + st.kedaluwarsa_hari then ids', 'if cardinality(tgl) > 0 and p_on >= tgl[1] + st.kedaluwarsa_hari then ids', 1),
    ('V35 kolam: kartu hangus di loop dibuang', "if cardinality(tgl) > 0 and e.tanggal > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;", 'null;', 1),
    ('V36 kolam: kartu hangus akhir dibuang', "if cardinality(tgl) > 0 and p_on > tgl[1] + st.kedaluwarsa_hari then ids := '{}'; tgl := '{}'; end if;", 'null;', 1),
    ('V37 kolam: tebus tidak mengeluarkan stempel terikat', 'where not exists (select 1 from public.loyalti_grooming_voucher_stempel s where s.voucher_id = e.voucher_id and s.event_id = a.i);', 'where true;', 1),
    ('V38 kolam: tebus impor lama memakai N stempel', 'k := st.ambang - 1;\n      if cardinality(ids) <= k', 'k := st.ambang;\n      if cardinality(ids) <= k', 1),
    ('V39 rekonsiliasi: stempel gugur tidak membatalkan voucher', 'and (exists (select 1 from public.loyalti_grooming_voucher_stempel s join public.loyalti_grooming_event e on e.id = s.event_id where s.voucher_id = lv.id and not clinic_private.lg_sah(e))\n            or (lv.berlaku_sampai', 'and (false\n            or (lv.berlaku_sampai', 1),
    ('V40 rekonsiliasi: voucher dinonaktifkan sengaja tidak dibatalkan', 'or (lv.berlaku_sampai >= clinic_private.lg_hari_ini() and not exists (select 1 from public.vouchers v where v.id = lv.voucher_id and v.is_active)))', 'or false)', 1),
    ('V41 rekonsiliasi: ikatan stempel tidak dilepas', 'update public.loyalti_grooming_voucher_stempel set aktif = false where voucher_id = r.id and aktif;', 'null;', 1),
    ('V42 rekonsiliasi: kode kampanye tidak dinonaktifkan', 'update public.campaign_codes set is_active = false where id = r.campaign_code_id and is_active;', 'null;', 1),
    ('V43 batalkan: peran tidak dibatasi', "if auth.uid() is null or clinic_private.lg_peran() not in ('OWNER', 'ADMIN') then raise exception 'LG_AKSES: membatalkan voucher loyalti", "if auth.uid() is null then raise exception 'LG_AKSES: membatalkan voucher loyalti", 1),
    ('V44 batalkan: voucher yang sudah ditebus dapat dibatalkan', "t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) then\n    raise exception 'LG_VOUCHER_SUDAH_DIPAKAI", "t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t) and false) then\n    raise exception 'LG_VOUCHER_SUDAH_DIPAKAI", 1),
    ('V45 batalkan: kode kampanye tidak dinonaktifkan', 'update public.campaign_codes set is_active = false where id = lv.campaign_code_id and is_active;', 'null;', 1),
    ('V46 batalkan: alasan tidak diwajibkan', "if p_alasan is null or length(btrim(p_alasan)) < 5 or length(p_alasan) > 300 then raise exception 'LG_ALASAN", "if false then raise exception 'LG_ALASAN", 1),
    ('V47 batalkan: tidak idempoten', "if found then return jsonb_build_object('ulang', true, 'voucher', v_prev); end if;\n  select x.* into lv from public.loyalti_grooming_voucher x where x.kode = v_kode;", 'null;\n  select x.* into lv from public.loyalti_grooming_voucher x where x.kode = v_kode;', 1),
    ('V48 komit: pemilik tagihan tidak dicocokkan dengan pemilik voucher', "    if v_cust is distinct from v_lv.customer_id then\n      raise exception 'LG_VOUCHER_BUKAN_MILIK", "    if false then\n      raise exception 'LG_VOUCHER_BUKAN_MILIK", 1),
    ('V49 komit: program mati tidak menolak kode', "    if not clinic_private.lg_aktif() then\n      raise exception 'LG_VOUCHER_PROGRAM_MATI", "    if false then\n      raise exception 'LG_VOUCHER_PROGRAM_MATI", 1),
    ('V50 komit: dokumen berkode diproses tidak ketat', '    perform clinic_private.lg_sinkron(v_cust, new.id);\n    return null;\n  end if;\n  if not clinic_private.lg_aktif() then return null; end if;', '    perform clinic_private.lg_sinkron(v_cust);\n    return null;\n  end if;\n  if not clinic_private.lg_aktif() then return null; end if;', 1),
    ('V51 komit: tagihan tanpa kode lewat saat flag mati tetap menulis', 'if new.voucher_code is null and new.campaign_code is null and not clinic_private.lg_aktif() then return null; end if;\n    select v.customer_id into v_cust', 'select v.customer_id into v_cust', 1),
    ('V52 kode: pemasangan belakangan pada dokumen ada diizinkan', "  if tg_op = 'UPDATE' then\n    raise exception 'LG_VOUCHER_TIDAK_DIPASANG", "  if false then\n    raise exception 'LG_VOUCHER_TIDAK_DIPASANG", 1),
    ('V53 harus lunas: tagihan klinik belum lunas (DP) dengan kode diizinkan saat komit', "  v_lv := clinic_private.lg_voucher_dok('klinik', new.id);\n  if v_lv.id is not null then\n    raise exception 'LG_VOUCHER_HARUS_LUNAS", "  v_lv := clinic_private.lg_voucher_dok('klinik', new.id);\n  if false then\n    raise exception 'LG_VOUCHER_HARUS_LUNAS", 1),
    ('V54 pemilik: pemilik kunjungan tercatat dapat dipindah', "    raise exception 'LG_PEMILIK_TERKUNCI: pemilik kunjungan ini tidak dapat diganti karena tagihannya sudah tercatat di kartu loyalti grooming; batalkan (void) tagihan dulu.' using errcode = '42501';\n  end if;\n  return new;", '    return new;\n  end if;\n  return new;', 1),
    ('V55 baris voucher: izin transaksi terbuka untuk semua', "if exists (select 1 from clinic_private.lg_izin z where z.xid = pg_current_xact_id()::text) then return case when tg_op = 'DELETE' then old else new end; end if;", "if true then return case when tg_op = 'DELETE' then old else new end; end if;", 1),
    ('V56 baris voucher: mengaktifkan kembali diizinkan', "and (to_jsonb(new) ->> 'is_active')::boolean is not true then return new; end if;", 'then return new; end if;', 1),
    ('V57 baris voucher: alias kode kampanye ke voucher loyalti diizinkan', "            or exists (select 1 from public.loyalti_grooming_voucher x where x.voucher_id = (v_row ->> 'voucher_id')::uuid);", '            or false;', 1),
    ('V58 baris voucher: perubahan selain is_active/updated_at diizinkan', "v_old := to_jsonb(old) - 'is_active' - 'updated_at';", "v_old := to_jsonb(old) - 'is_active' - 'updated_at' - 'nilai' - 'customer_id' - 'valid_until' - 'max_uses' - 'code';", 1),
    ('V59 void/refund stempel penopang: peran apa pun lolos', "if auth.uid() is null or clinic_private.lg_peran() in ('OWNER', 'ADMIN') then return new; end if;\n  if tg_argv[1] = 'dok'", "if true then return new; end if;\n  if tg_argv[1] = 'dok'", 1),
    ('V60 void/refund stempel penopang: hanya stempel terikat voucher ditebus diperiksa (cek tebus dibuang)', "and exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))) into v_ada;", 'and true) into v_ada;', 1),
    ('V61 jejak voucher: isi voucher boleh diubah', "if (to_jsonb(new) - 'status' - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from (to_jsonb(old) - 'status' - 'batal_at' - 'batal_oleh' - 'batal_alasan')\n     or (old.status = 'batal' and new.status <> 'batal') then", 'if false then', 1),
    ('V62 jejak voucher: voucher batal boleh dihidupkan', "\n     or (old.status = 'batal' and new.status <> 'batal') then", ' then', 1),
    ('V63 jejak voucher: voucher boleh dihapus', "  if tg_op = 'DELETE' then\n    raise exception 'LG_JEJAK: voucher loyalti tidak dapat dihapus; batalkan.' using errcode = '42501';\n  end if;", '', 1),
    ('V64 jejak ikatan stempel: ikatan boleh dihidupkan lagi', 'or (old.aktif = false and new.aktif) then', 'then', 1),
    ('V65 potongan RPC: akses cabang dibuang', "if p_branch is null or not public.user_can_access_branch(p_branch) then raise exception 'LG_AKSES: tidak boleh membuka cabang ini' using errcode = '42501'; end if;\n  if jsonb_typeof", "if false then raise exception 'LG_AKSES: tidak boleh membuka cabang ini' using errcode = '42501'; end if;\n  if jsonb_typeof", 1),
    ('V66 potongan RPC: tidak memakai penggolong tunggal untuk gratis (selalu nilai voucher)', "'potongan', coalesce(v_dv, 0),", "'potongan', lv.nilai,", 1),
    ('V67 status: voucher kedaluwarsa tetap tampil', "and lv.status = 'aktif' and lv.berlaku_sampai >= clinic_private.lg_hari_ini()", "and lv.status = 'aktif'", 1),
    ('V68 status: voucher yang sudah ditebus tetap tampil (SEMUA penyaring tebus + dibawa-dokumen dilepas)', "where lv.customer_id = p_customer and lv.status = 'aktif' and lv.berlaku_sampai >= clinic_private.lg_hari_ini()\n     and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))\n     and not clinic_private.lg_dibawa_dok(lv);", "where lv.customer_id = p_customer and lv.status = 'aktif' and lv.berlaku_sampai >= clinic_private.lg_hari_ini();", 1),
    ('V68b status: penyaring tebus-sah dilepas (lapis kedua lg_dibawa_dok masih menutup: setara, dibuktikan oleh V68)', "and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))\n     and not clinic_private.lg_dibawa_dok(lv);", "and not clinic_private.lg_dibawa_dok(lv);", 1),
    ('V69 pasang: flag bawaan HIDUP (install)', "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', false);", "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', true);", 1),
    ('V70 pasang: trigger komit klinik bukan ditunda (install)', 'create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially deferred', 'create constraint trigger lg_komit_klinik_ins after insert on public.invoices deferrable initially immediate', 1),
    ('V71 urutan kunci: rekonsiliasi MENUNGGU baris kode di bawah kunci pemilik (tanpa skip locked; dibunuh uji balapan RACE-E)', "perform 1 from public.campaign_codes cc where cc.id = r.campaign_code_id for update skip locked;\n    if not found then continue; end if;", "perform 1 from public.campaign_codes cc where cc.id = r.campaign_code_id for update;", 1),
    ('V73 urutan kunci: sinkron tidak mengunci baris pelanggan lebih dulu (dibunuh uji balapan RACE-F)', "  perform 1 from public.customers cu where cu.id = p_customer for key share;\n", "", 1),
    ('V72 urutan kunci: pembatalan memegang kunci pemilik LEBIH DULU lalu menunggu baris kode (dibunuh uji balapan RACE-H4)', [("  perform 1 from public.campaign_codes cc where cc.id = lv.campaign_code_id for update;   -- urutan kunci (m1): HANYA baris kode voucher ini, sebelum kunci pemilik; tidak menunggu baris kode lain (lihat lg_sinkron)\n  perform pg_advisory_xact_lock(hashtextextended('lg:' || lv.customer_id::text, 0));\n", "  perform pg_advisory_xact_lock(hashtextextended('lg:' || lv.customer_id::text, 0));\n  perform 1 from public.campaign_codes cc where cc.id = lv.campaign_code_id for update;\n", 1)], None, 0),
    ('V74 GABUNGAN: tanpa pra-kunci baris pelanggan DAN FK customers dipasang lagi pada buku besar (dua pelindung berlapis dilepas bersama; dibunuh balapan RACE-F)', [("  perform 1 from public.customers cu where cu.id = p_customer for key share;\n", "", 1), ("  customer_id uuid not null,\n  sumber text", "  customer_id uuid not null references public.customers(id),\n  sumber text", 1)], None, 0),
    ('V75 GABUNGAN: tanpa kunci pemilik (advisory) DAN tanpa pra-kunci baris pelanggan (dibunuh balapan RACE-F/G)', [("  perform 1 from public.customers cu where cu.id = p_customer for key share;\n", "", 1), ("  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));\n  for d in", "  for d in", 1)], None, 0),
    ('V77 pasang: pagar daftar flag dibuang (flag migrasi lain terhapus diam-diam)', "  if (select pg_get_constraintdef(k.oid) from pg_constraint k where k.conrelid = 'public.promo_release_flags'::regclass and k.conname = 'promo_release_flags_flag_check')\n       is distinct from", "  if false and (select pg_get_constraintdef(k.oid) from pg_constraint k where k.conrelid = 'public.promo_release_flags'::regclass and k.conname = 'promo_release_flags_flag_check')\n       is distinct from", 1),
    # ── putaran 6 (review ke-5) ──
    ('V80 M1: pemeriksaan tebus ketat tidak diulang bila tebus lama kebetulan sah lagi (hanya jalur malas)', "if v_lv.id is not null and (p_ketat or not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = p_dok and t.jenis = 'tebus' and clinic_private.lg_sah(t))) then", "if v_lv.id is not null and (not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = p_dok and t.jenis = 'tebus' and clinic_private.lg_sah(t))) then", 1),
    ('V81 M1: tebus yatim (tidak sah) tetap menghalangi pemeriksaan di jalur malas', "or not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = p_dok and t.jenis = 'tebus' and clinic_private.lg_sah(t))) then", "or not exists (select 1 from public.loyalti_grooming_event t where t.dokumen_id = p_dok and t.jenis = 'tebus'))  then", 1),
    ('V82 M1: tebus yatim tidak ditandai batal sebelum menulis ulang', "where ey.dokumen_id = p_dok and ey.jenis = 'tebus' and ey.batal_at is null and not clinic_private.lg_sah(ey);", "where false and ey.dokumen_id = p_dok and ey.jenis = 'tebus' and ey.batal_at is null and not clinic_private.lg_sah(ey);", 1),
    ('V83 M1: SEMUA tebus dokumen (juga yang sah) ditandai batal sebelum menulis ulang', "where ey.dokumen_id = p_dok and ey.jenis = 'tebus' and ey.batal_at is null and not clinic_private.lg_sah(ey);", "where ey.dokumen_id = p_dok and ey.jenis = 'tebus' and ey.batal_at is null;", 1),
    ('V84 M1: status tidak menyembunyikan voucher yang kodenya dibawa dokumen aktif (hantu) [lapis tebus-sah ikut dilepas]', "     and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))\n     and not clinic_private.lg_dibawa_dok(lv);", "     and not exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t));", 1),
    ('V85 M1: pencarian kode tidak menandai voucher yang dibawa dokumen aktif sebagai terpakai', "and clinic_private.lg_sah(t)) or clinic_private.lg_dibawa_dok(lv);\n  return jsonb_build_object('loyalti', true,", "and clinic_private.lg_sah(t));\n  return jsonb_build_object('loyalti', true,", 1),
    ('V86 M2: kode loyalti pada tagihan belum lunas lolos saat komit (pemeriksaan harus-lunas tanpa galat)', "  v_lv := clinic_private.lg_voucher_dok('klinik', new.id);\n  if v_lv.id is not null then\n    raise exception 'LG_VOUCHER_HARUS_LUNAS", "  v_lv := clinic_private.lg_voucher_dok('klinik', new.id);\n  if v_lv.id is not null and false then\n    raise exception 'LG_VOUCHER_HARUS_LUNAS", 1),
    ('V87 M2: pemicu harus-lunas tidak pernah cocok', "when (new.paid_status is distinct from 'Lunas' and (new.voucher_code is not null or new.campaign_code is not null)) execute function clinic_private.lg_harus_lunas();", "when (new.paid_status is distinct from 'Lunas-tidak' and false) execute function clinic_private.lg_harus_lunas();", 1),
    ('V88 M2: harus-lunas menghitung nota void tanpa pengecualian (nota yang batal di transaksi sama ditolak)', "if not found or v_void is not null or v_st = 'Lunas' then return null; end if;", "if not found or v_st = 'Lunas' then return null; end if;", 1),
    ('V89 M1: pemicu koreksi nota Lunas+correction_pending tidak pernah cocok', "when (old.correction_pending and not new.correction_pending and new.paid_status = 'Lunas' and old.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');", "when (false and old.correction_pending and not new.correction_pending and new.paid_status = 'Lunas' and old.paid_status = 'Lunas' and new.voided_at is null) execute function clinic_private.lg_komit('klinik');", 1),
    ('V90 m2: pemicu batal penerimaan (Lunas -> bukan Lunas) tidak pernah cocok', "when (old.paid_status = 'Lunas' and new.paid_status is distinct from 'Lunas') execute function clinic_private.lg_batal_penjaga('klinik', 'dok');", "when (false and old.paid_status = 'Lunas' and new.paid_status is distinct from 'Lunas') execute function clinic_private.lg_batal_penjaga('klinik', 'dok');", 1),
    ('V91 m3: RLS vouchers: baris LYL terbaca semua pengguna', "create policy lg_lyl_baca_vouchers on public.vouchers as restrictive for select to authenticated\n  using (code not like 'LYLV-%' or", "create policy lg_lyl_baca_vouchers on public.vouchers as restrictive for select to authenticated\n  using (true or code not like 'LYLV-%' or", 1),
    ('V92 m3: RLS campaign_codes: baris LYL terbaca semua pengguna', "create policy lg_lyl_baca_campaign_codes on public.campaign_codes as restrictive for select to authenticated\n  using (code not like 'LYL-%' or", "create policy lg_lyl_baca_campaign_codes on public.campaign_codes as restrictive for select to authenticated\n  using (true or code not like 'LYL-%' or", 1),
    ('V93 m3: RLS vouchers: Finance dan Admin Umum tidak dikecualikan (hanya Owner/Admin)', "p.role::text in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE')));\ncreate policy lg_lyl_baca_campaign_codes", "p.role::text in ('OWNER', 'ADMIN')));\ncreate policy lg_lyl_baca_campaign_codes", 1),
    ('V94 m3: RLS: pengguna tidak aktif ikut dikecualikan', "create policy lg_lyl_baca_campaign_codes on public.campaign_codes as restrictive for select to authenticated\n  using (code not like 'LYL-%' or exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_active and", "create policy lg_lyl_baca_campaign_codes on public.campaign_codes as restrictive for select to authenticated\n  using (code not like 'LYL-%' or exists (select 1 from public.profiles p where p.id = auth.uid() and", 1),
    ('V95 m3: RPC kode pemilik tidak membatasi pada pelanggan yang dipilih', "   where lv.customer_id = p_customer\n     and ((v_kode = '' and lv.status = 'aktif'", "   where true\n     and ((v_kode = '' and lv.status = 'aktif'", 1),
    ('V96 m3: RPC kode pemilik: daftar layar memuat voucher batal/nonaktif', "((v_kode = '' and lv.status = 'aktif' and v.is_active and cc.is_active) or", "((v_kode = '' and true) or", 1),
    ('V97 m3: RPC kode pemilik: pencarian satu kode hanya menemukan yang aktif', "(v_kode <> '' and (upper(cc.code) = v_kode or upper(btrim(v.code)) = v_kode))", "(v_kode <> '' and lv.status = 'aktif' and (upper(cc.code) = v_kode or upper(btrim(v.code)) = v_kode))", 1),
    ('V98 m3: RPC kode pemilik: tanpa pemeriksaan login', "  perform admin_online_private.deny_admin_online();\n  if auth.uid() is null or clinic_private.lg_peran() is null then raise exception 'LG_AKSES: perlu login akun aktif' using errcode = '42501'; end if;\n  if p_customer is null then return '[]'::jsonb; end if;", "  perform admin_online_private.deny_admin_online();\n  if p_customer is null then return '[]'::jsonb; end if;", 1),
    ('V99 m1: rekonsiliasi tidak lagi melewati baris kode yang dipegang transaksi lain tetapi tetap membatalkan', "    if not found then continue; end if;\n    perform clinic_private.lg_izin_pasang();", "    perform clinic_private.lg_izin_pasang();", 1),
    ('V76 proses: dokumen berkode ganda meracuni sinkron malas (galat dilempar pada jalur tidak ketat)', "    if p_ketat then raise; end if;\n    v_lv := null;", "    raise;\n    v_lv := null;", 1),
]


# Mutan setara (tidak mengubah hasil yang dapat diamati): dicatat dengan alasan, bukan disembunyikan.
# putaran 3: satu mutan setara. M25 (syarat 'net > 0.005' di lg_rencana_core dibuang): lg_rencana_core keluar dengan aktif=false bila lg_aktif() salah, dan lg_aktif() mensyaratkan nilai_min_stempel > 0;
# filter berikutnya mensyaratkan nilai per-unit >= nilai_min_stempel (> 0), sehingga baris net 0 sudah tertutup (S20c membuktikan jaring pengaman; S50b menguji baris net 0). Tidak ada keadaan yang dapat dicapai yang membedakannya.
# Mutan lain yang dulu 'setara' (M26, M39, M69, M70, M76, M85) kini dibunuh atau dihapus bersama kodenya (M39 oleh S51, M85 oleh uji balapan, lainnya kodenya dibuang).
EQUIVALENT = {
    # Pelindung BERLAPIS (defence in depth): melepas SATU lapis tidak mengubah apa pun yang dapat diamati; uji balapan baru gagal bila DUA lapis dilepas bersama (V74, V75: DIBUNUH).
    # putaran 6 (m5): M100/M106 TIDAK lagi dianggap setara: suite putaran 6 membedakannya (R501 kunci pemilik terlihat di pg_locks; R503 tidak ada FK ke customers). Dibunuh, bukan dikecualikan.
    # Pelindung BERLAPIS yang tersisa: V74/V75 (dua lapis dilepas bersama) dibunuh oleh uji balapan.
    # putaran 6: V68b melepas SATU dari dua penyaring 'voucher yang sudah ditebus tidak tampil bebas' di status. Penyaring tebus-sah dan penyaring lg_dibawa_dok (kode masih dibawa dokumen tidak void) saling menutup: tebus sah mensyaratkan
    # dokumen Lunas, tidak void, dan masih membawa kode itu (lg_sah), jadi setiap voucher dengan tebus sah JUGA lolos lg_dibawa_dok; tidak ada keadaan terjangkau yang membedakan. V68 (KEDUA penyaring dilepas) DIBUNUH (R103/R108), V84 (lg_dibawa_dok dilepas saja) DIBUNUH.
    'V68b': 'berlapis: tebus-sah dan lg_dibawa_dok saling menutup; V68 (keduanya dilepas) dan V84 (hanya lg_dibawa_dok dilepas) DIBUNUH',
    # Bukti mekanis V51: `--flagoff --cand-file` (migrasi bermutasi): 85 kasus x 4 keadaan keluaran IDENTIK dengan rantai tanpa kandidat (f-v51-flagoff.log). Pintasan itu hanya menghemat kerja:
    # bila flag mati, lg_proses_dok/lg_aktif() sendiri tidak menulis apa pun.
    'V51': 'jalan pintas flag-mati pada pemicu komit hanya optimasi; tanpa itu pun tidak ada penulisan (flagoff 85x4 identik dengan mutan)',
}
INSTALL_ONLY = set()  # mutan yang mati saat PASANG tidak lewat jalur crash (how sudah 'gagal terpasang')
PRECOND_MUTANTS = {'V77'}   # dibunuh oleh precond_core (pemasangan pada rantai dengan flag lain)
RACE_MUTANTS = {'V71', 'V72', 'V73', 'V74', 'V75', 'V99'}  # hanya uji balapan (python, dua sesi) yang dapat membunuhnya


def run_mutations(c, a):
    only = set(a.only.split(',')) if a.only else None
    base = cand_text(); c.clone(nm('mtpl')); c.clone(nm('ctrl')); c.apply(nm('ctrl'), base)
    ok, passes, fails, why = c.suite(nm('ctrl'))
    check('KONTROL (tanpa mutasi) 0 gagal, %d lulus' % len(passes), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok, p2, fails, why = c.suite(nm('ctrl'), E2E.read_text())
    check('KONTROL e2e 0 gagal, %d lulus' % len(p2), ok and len(p2) >= MIN_E2E, why or '; '.join(fails[:3]))
    ok, p3, fails, why = c.suite(nm('ctrl'), r6_text())
    check('KONTROL putaran 6 0 gagal, %d lulus' % len(p3), ok and len(p3) >= MIN_R6, why or '; '.join(fails[:3]))
    rc_ = race_core(c, base)
    check('KONTROL balapan (tanpa mutasi): %d dari %d lulus' % (sum(1 for x in rc_ if x[1]), len(rc_)), all(x[1] for x in rc_), '; '.join(x[0] for x in rc_ if not x[1]))
    killed, survived, detail, crash = 0, [], [], []
    for name, old, new, count in M:
        if only and name.split()[0] not in only: continue
        if isinstance(old, list):   # mutan GABUNGAN: beberapa penggantian sekaligus (dua pelindung berlapis harus dilepas bersama agar ada yang terlihat)
            bad = [o for o, n_, k in old if base.count(o) != k]
            if bad:
                check('%s: jangkar gabungan tidak cocok (%d)' % (name, len(bad)), False); survived.append(name); continue
            text = base
            for o, n_, k in old: text = text.replace(o, n_)
        else:
            if base.count(old) != count:
                check('%s: jangkar muncul %d kali (seharusnya %d)' % (name, base.count(old), count), False); survived.append(name); continue
            text = base.replace(old, new)
        if name.split()[0] in PRECOND_MUTANTS:
            bad = [(n, d) for n, ok, d in precond_core(c, text) if not ok]
            if bad: killed += 1; detail.append((name, 'pagar flag: ' + bad[0][0][:60])); print('KILLED', name, '| pagar flag:', bad[0][0][:80], flush=True)
            else: survived.append(name); print('SURVIVED', name, flush=True)
            continue
        if name.split()[0] in RACE_MUTANTS:
            bad = [(n, d) for n, ok, d in race_core(c, text) if not ok]
            if bad: killed += 1; detail.append((name, 'balapan: ' + bad[0][0][:60])); print('KILLED', name, '| balapan:', bad[0][0][:80], flush=True)
            else: survived.append(name); print('SURVIVED', name, flush=True)
            continue
        c.clone(nm('mv'))
        how = None
        try:
            c.apply(nm('mv'), text)
        except RuntimeError as e:
            how = 'gagal terpasang (pemeriksaan pasang): ' + str(e)[:90].replace('\n', ' ')
        if how is None:
            ok, passes, fails, why = c.suite(nm('mv'), failfast(SUITE.read_text()))
            if not ok: how = 'suite: %s' % why[:110].replace('\n', ' ')
            else:
                ok, passes, fails, why = c.suite(nm('mv'), failfast(E2E.read_text()))
                if not ok: how = 'e2e: %s' % why[:110].replace('\n', ' ')
                else:
                    ok, passes, fails, why = c.suite(nm('mv'), failfast(r6_text()))
                    if not ok: how = 'r6: %s' % why[:110].replace('\n', ' ')
            if how and 'FAILFAST' not in how:
                if re.search(r'violates (check|unique|not-null|foreign key) constraint|ERR:2[0-9]{4}:|LG_[A-Z_]+', how):
                    how = 'DIBUNUH OLEH GALAT PRODUK (batasan DB / penjaga terlihat pemanggil, bukan galat harness): ' + how   # mutan membuat produk melempar galat di jalur uji
                else:
                    crash.append(name); how = 'CRASH (bukan bukti, galat harness): ' + how
                    print('CRASH', name, '|', how, flush=True)
        if how:
            killed += 1; detail.append((name, how)); print('KILLED', name, '|', how, flush=True)
        else:
            survived.append(name); print('SURVIVED', name, flush=True)
    nyata = [n for n in survived if n.split()[0] not in EQUIVALENT]
    for n in survived:
        if n.split()[0] in EQUIVALENT: print('SETARA', n, '|', EQUIVALENT[n.split()[0]], flush=True)
    inst = [n for n in crash if n.split()[0] in INSTALL_ONLY]
    nyata_crash = [n for n in crash if n.split()[0] not in INSTALL_ONLY]
    check('MUTAN: %d dibunuh dari %d, selamat nyata: %s, setara (dibuktikan): %s, kill hanya karena galat harness (bukan bukti): %s' % (killed, killed + len(survived), nyata, [n.split()[0] for n in survived if n.split()[0] in EQUIVALENT], nyata_crash), not nyata and not nyata_crash and killed >= 25, '')
    return detail, survived


def _popen(c, db, sql):
    env = {**os.environ, 'PSQLRC': '/dev/null', 'PGDATABASE': db, 'PGTZ': 'Asia/Jakarta'}
    return subprocess.Popen(c.as_user + [c.psql, '-X', '-qAt', '-h', str(c.root), '-U', 'postgres'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)


def _two(c, db, first, second, gap=1.0):
    p1 = _popen(c, db, first); p1.stdin.write(first); p1.stdin.close(); time.sleep(gap)
    p2 = _popen(c, db, second); p2.stdin.write(second); p2.stdin.close()
    o1 = p1.communicate()[0] if p1.stdout else ''; o2 = p2.communicate()[0] if p2.stdout else ''
    return o1, o2


# ------------------------------------------------------------------------------------------------ race (V1: kode voucher)
# Setiap skenario memakai DUA sesi psql nyata pada klon yang berisi data terkomit. Sesi pertama menahan transaksi (pg_sleep) SEBELUM commit; trigger kendala ditunda berjalan saat commit.
RACE_EXTRA = r"""
create table public.rv_race(k text primary key, v uuid);
do $S$
declare c int; d uuid;
begin
  foreach c in array array[701, 702, 703, 704] loop perform pg_temp.cust(c); end loop;
  perform pg_temp.g5k(701, 5);      -- A: dua kasir menebus kode yang sama
  perform pg_temp.g5k(702, 4);      -- B: dua dokumen stempel bersamaan melewati stempel ke-5
  perform pg_temp.g5k(703, 5);      -- C: tebus vs void dokumen stempel penopang
  perform pg_temp.g5k(704, 5);      -- D: tebus vs pembatalan voucher oleh Owner
  perform pg_temp.cust(705); perform pg_temp.g5k(705, 5);   -- E: tebus vs sinkron yang membatalkan voucher (stempel penopang sudah di-void, belum disinkron)
  -- F/G: lima dokumen klinik LUNAS yang belum tercatat di buku besar (pemicu komit dimatikan sementara) + satu struk petshop siap difinalkan
  alter table public.invoices disable trigger lg_komit_klinik_ins;
  perform pg_temp.cust(706); perform pg_temp.g5k(706, 5);
  alter table public.invoices enable trigger lg_komit_klinik_ins;
  perform pg_temp.cust(707); alter table public.invoices disable trigger lg_komit_klinik_ins; perform pg_temp.g5k(707, 5); alter table public.invoices enable trigger lg_komit_klinik_ins;
  perform pg_temp.cust(708); perform pg_temp.g5k(708, 10);   -- H: pemilik dengan DUA kode aktif (m1: urutan kunci baris kode)
  perform pg_temp.as_('fc100000-0000-4000-8000-000000000002');
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(706), 'race-p706', 60000, 0, 0, 0, 60000, 'Tunai', 60000, 0, 0, 0, 'fc100000-0000-4000-8000-000000000002'::uuid, 'fc600000-0000-4000-8000-000000000003', jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', 60000)), 'k:race-p706', repeat('a', 64)) returning id into d;
  insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount) values (d, 'fc400000-0000-4000-8000-000000000001', 'baris', 1, 60000, 'jasa', 1, 0, 0);
  insert into public.rv_race values ('sale706', d);
  insert into sales(branch_id, customer_id, no_struk, subtotal, discount, diskon_kategori, manual_discount, total, metode_bayar, bayar, kembali, poin_earned, poin_digunakan, cashier_id, shift_id, payment_plan, checkout_key, checkout_fingerprint)
    values ('fc200000-0000-4000-8000-000000000002', pg_temp.cid(707), 'race-p707', 60000, 0, 0, 0, 60000, 'Tunai', 60000, 0, 0, 0, 'fc100000-0000-4000-8000-000000000002'::uuid, 'fc600000-0000-4000-8000-000000000003', jsonb_build_array(jsonb_build_object('method', 'Tunai', 'amount', 60000)), 'k:race-p707', repeat('9', 64)) returning id into d;
  insert into sale_items(sale_id, item_id, nama, qty, harga, satuan, faktor, hpp, promo_discount) values (d, 'fc400000-0000-4000-8000-000000000001', 'baris', 1, 60000, 'jasa', 1, 0, 0);
  insert into public.rv_race values ('sale707', d);
  update public.invoices set voided_at = now() where id = (select e.dokumen_id from public.loyalti_grooming_event e where e.customer_id = pg_temp.cid(705) and e.jenis = 'stempel' order by e.waktu limit 1);
end $S$;
"""
CLAIMS_STAFF = ("select set_config('request.jwt.claim.sub','fc100000-0000-4000-8000-000000000002',true), set_config('request.jwt.claims','{\"sub\":\"fc100000-0000-4000-8000-000000000002\",\"role\":\"authenticated\"}',true), set_config('request.jwt.claim.role','authenticated',true);")
CLAIMS_OWNER = CLAIMS_STAFF.replace('000000000002', '000000000001')
CLAIMS = CLAIMS_STAFF


def _post_doc(c_idx, k, key, code=None, raw=None, paid_disc=None):
    disc = 60000 if code else 0
    return ("select clinic_post_invoice('fd570000-0000-4000-8000-%012d'::uuid, '%s', jsonb_build_object('tanggal', current_date::text, 'subtotal', 60000, 'discount', %d, 'tax', 0, 'total', %d, 'dp_amount', 0, 'dp_date', null, 'paid_status', 'Lunas', 'metode_bayar', 'Tunai', 'shift_id', 'fc600000-0000-4000-8000-000000000002', 'voucher_code', %s, 'campaign_code', %s, 'salesperson_id', null),"
            " jsonb_build_array(jsonb_build_object('description','G1','qty',1,'price',60000,'kind','jasa','item_id','fc400000-0000-4000-8000-000000000001','unit','jasa','discount_percent',0)))::text;"
            % (c_idx * 100 + k, key, disc, 60000 - disc, ("'%s'" % raw) if raw else 'null', ("'%s'" % code) if code else 'null'))


def race_core(c, text):
    """Kembalikan daftar (nama, ok, detail) untuk teks migrasi 'text' (kandidat atau mutan)."""
    out_l = []
    e2e = E2E.read_text()
    prefix = e2e[:e2e.index('do $x1$')].replace('begin;\n', '', 1)
    c.clone(nm('rtpl'))
    try: c.apply(nm('rtpl'), text)
    except RuntimeError as ex: return [('RACE persiapan (gagal terpasang)', False, str(ex)[:200])]
    rc, out, err = c.raw(prefix + RACE_EXTRA, nm('rtpl'))
    out_l.append(('RACE persiapan data (klaster, kandidat, fixture committed)', rc == 0, (err or out)[-300:]))
    if rc: return out_l
    def kode(cust):
        return c.raw("select lv.kode || ' ' || v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id where lv.customer_id = 'fd550000-0000-4000-8000-%012d' and lv.status = 'aktif' order by lv.diterbitkan_at limit 1" % cust, nm('rtpl'))[1].strip().split()
    k701, r701 = kode(701); k703, r703 = kode(703); k704, r704 = kode(704)
    out_l.append(('RACE fixture: voucher terbit untuk pemilik 701/703/704 (5 stempel nyata)', all([k701, k703, k704]), ''))
    nodead = lambda *o: 'deadlock' not in ' '.join(o).lower()
    # (A) dua kasir menebus kode YANG SAMA bersamaan (dua kunjungan berbeda): tepat satu lolos, tanpa deadlock
    A1 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(701, 6, 'race-a1', k701, r701) + "\nselect 'A hold', pg_sleep(3);\ncommit;\n"
    A2 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(701, 7, 'race-a2', k701, r701) + "\ncommit;\n"
    c.clone(nm('rs1'), nm('rtpl')); o1, o2 = _two(c, nm('rs1'), A1, A2, 1.0)
    n = c.raw("select count(*) from public.loyalti_grooming_event where customer_id = 'fd550000-0000-4000-8000-000000000701' and jenis = 'tebus'", nm('rs1'))[1].strip()
    nd = c.raw("select count(*) from public.invoices where campaign_code = '%s'" % k701, nm('rs1'))[1].strip()
    out_l.append(('RACE-A dua kasir menebus kode yang sama bersamaan: tepat 1 tebus (%s) dan 1 invoice berkode (%s), tanpa deadlock' % (n, nd), n == '1' and nd == '1' and nodead(o1, o2), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (B) dua dokumen stempel bersamaan melewati stempel ke-5: tepat satu voucher (6 stempel -> floor(6/5) = 1), tanpa deadlock
    B1 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(702, 5, 'race-b1') + "\nselect 'B hold', pg_sleep(3);\ncommit;\n"
    B2 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(702, 6, 'race-b2') + "\ncommit;\n"
    c.clone(nm('rs2'), nm('rtpl')); o1, o2 = _two(c, nm('rs2'), B1, B2, 1.0)
    nv = c.raw("select count(*) from public.loyalti_grooming_voucher where customer_id = 'fd550000-0000-4000-8000-000000000702'", nm('rs2'))[1].strip()
    out_l.append(('RACE-B dua dokumen stempel bersamaan melewati stempel ke-5: tepat 1 voucher (%s), tanpa deadlock' % nv, nv == '1' and nodead(o1, o2) and 'ERROR' not in (o1 + o2), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (C) tebus vs void (oleh Owner) dokumen stempel penopang: tanpa deadlock; tidak pernah 'ditebus DAN batal'
    sup = c.raw("select dokumen_id from public.loyalti_grooming_event where customer_id = 'fd550000-0000-4000-8000-000000000703' and jenis = 'stempel' order by waktu limit 1", nm('rtpl'))[1].strip()
    C1 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(703, 6, 'race-c1', k703, r703) + "\nselect 'C hold', pg_sleep(3);\ncommit;\n"
    C2 = "begin;\n" + CLAIMS_OWNER + "\nupdate public.invoices set voided_at = now() where id = '%s';\ncommit;\n" % sup
    c.clone(nm('rs3'), nm('rtpl')); o1, o2 = _two(c, nm('rs3'), C1, C2, 1.0)
    c.raw("select clinic_private.lg_sinkron('fd550000-0000-4000-8000-000000000703')", nm('rs3'))
    bad = c.raw("select count(*) from public.loyalti_grooming_voucher lv where lv.customer_id = 'fd550000-0000-4000-8000-000000000703' and lv.status = 'batal' and exists (select 1 from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t))", nm('rs3'))[1].strip()
    out_l.append(('RACE-C tebus vs void stempel penopang bersamaan: tanpa deadlock, tidak pernah ditebus-DAN-batal (%s)' % bad, bad == '0' and nodead(o1, o2), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (D) tebus vs pembatalan voucher oleh Owner bersamaan: tepat satu menang
    D1 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(704, 6, 'race-d1', k704, r704) + "\nselect 'D hold', pg_sleep(3);\ncommit;\n"
    D2 = "begin;\n" + CLAIMS_OWNER + "\nselect public.loyalti_grooming_batalkan('%s', 'uji balapan pembatalan', 'race-batal-0001')::text;\ncommit;\n" % k704
    c.clone(nm('rs4'), nm('rtpl')); o1, o2 = _two(c, nm('rs4'), D1, D2, 1.0)
    st = c.raw("select lv.status || '/' || (select count(*) from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) from public.loyalti_grooming_voucher lv where lv.kode = '%s'" % k704, nm('rs4'))[1].strip()
    out_l.append(('RACE-D tebus vs pembatalan voucher bersamaan: tepat satu menang (status/tebus = %s), tanpa deadlock' % st, st in ('batal/0', 'aktif/1') and nodead(o1, o2), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (E) tebus (memegang baris kode, menunggu commit) vs sinkron lewat status yang harus membatalkan voucher itu karena stempel penopang sudah di-void: tanpa deadlock
    k705, r705 = kode(705)
    E1 = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(705, 6, 'race-e1', k705, r705) + "\nselect 'E hold', pg_sleep(3);\ncommit;\n"
    E2 = "begin;\n" + CLAIMS_STAFF + "\nselect 'E status', public.loyalti_grooming_status('fd550000-0000-4000-8000-000000000705')->>'stempel';\ncommit;\n"
    c.clone(nm('rs5'), nm('rtpl')); o1, o2 = _two(c, nm('rs5'), E1, E2, 1.0)
    st = c.raw("select lv.status || '/' || (select count(*) from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) from public.loyalti_grooming_voucher lv where lv.kode = '%s'" % k705, nm('rs5'))[1].strip()
    out_l.append(('RACE-E tebus vs sinkron yang membatalkan voucher (stempel penopang gugur): tanpa deadlock, tidak pernah ditebus (status/tebus = %s)' % st, nodead(o1, o2) and st.endswith('/0'), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (F) petshop memegang baris pelanggan (seperti finalize_pos_sale) lalu komit (kunci pemilik diminta saat komit) vs sinkron lewat status yang menulis event: TANPA deadlock, tanpa galat, tepat 1 voucher
    sale6 = c.raw("select v from public.rv_race where k='sale706'", nm('rtpl'))[1].strip(); sale7 = c.raw("select v from public.rv_race where k='sale707'", nm('rtpl'))[1].strip()
    def _fin(sale, cust_idx, hold):
        return ("begin;\n" + CLAIMS_STAFF + "\nselect 'P customers lock', points from public.customers where id = 'fd550000-0000-4000-8000-%012d' for update;\nselect 'P hold', pg_sleep(%s);\nset local role authenticated;\nselect 'P finalize', (public.finalize_pos_sale('%s'))::text;\ncommit;\n" % (cust_idx, hold, sale))
    SF = "begin;\n" + CLAIMS_STAFF + "\nselect 'S status', public.loyalti_grooming_status('fd550000-0000-4000-8000-000000000706')->>'stempel';\ncommit;\n"
    c.clone(nm('rs6'), nm('rtpl')); o1, o2 = _two(c, nm('rs6'), _fin(sale6, 706, 3), SF, 1.0)
    nv = c.raw("select count(*) from public.loyalti_grooming_voucher where customer_id = 'fd550000-0000-4000-8000-000000000706'", nm('rs6'))[1].strip()
    out_l.append(('RACE-F petshop (kunci pelanggan, lalu komit) vs sinkron status bersamaan: TANPA deadlock, tanpa galat, tepat 1 voucher (%s)' % nv, nodead(o1, o2) and 'ERROR' not in (o1 + o2) and 'P finalize' in o1 and nv == '1', (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (G) urutan terbalik: sinkron status memegang kunci pemilik (menunggu sebelum komit), petshop menyusul
    SG = "begin;\n" + CLAIMS_STAFF + "\nselect 'S status', public.loyalti_grooming_status('fd550000-0000-4000-8000-000000000707')->>'stempel';\nselect 'S hold', pg_sleep(3);\ncommit;\n"
    c.clone(nm('rs7'), nm('rtpl')); o1, o2 = _two(c, nm('rs7'), SG, _fin(sale7, 707, 0), 1.0)
    nv = c.raw("select count(*) from public.loyalti_grooming_voucher where customer_id = 'fd550000-0000-4000-8000-000000000707'", nm('rs7'))[1].strip()
    out_l.append(('RACE-G sinkron status (kunci pemilik) lalu petshop menyusul bersamaan: TANPA deadlock, tanpa galat, tepat 1 voucher (%s)' % nv, nodead(o1, o2) and 'ERROR' not in (o1 + o2) and 'P finalize' in o2 and nv == '1', (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    # (H) putaran 6, m1: pemilik dengan DUA kode aktif. Sesi A menebus salah satu kode (memegang baris kodenya lewat mesin kode lama, menunggu commit); sesi B menyentuh pemilik yang sama.
    # Dulu: sinkron mengunci SEMUA baris kode pemilik urut id lalu kunci pemilik, sedangkan jalur komit sudah memegang SATU baris kode dan baru meminta yang lebih rendah -> deadlock 40P01.
    rows = c.raw("select cc.code || ' ' || v.code from public.loyalti_grooming_voucher lv join public.vouchers v on v.id = lv.voucher_id join public.campaign_codes cc on cc.id = lv.campaign_code_id where lv.customer_id = 'fd550000-0000-4000-8000-000000000708' and lv.status = 'aktif' order by cc.id", nm('rtpl'))[1].split('\n')
    kodes = [r.split() for r in rows if r.strip()]
    out_l.append(('RACE fixture H: pemilik 708 punya dua kode aktif', len(kodes) == 2, str(rows)))
    if len(kodes) == 2:
        (k_low, r_low), (k_high, r_high) = kodes
        ST708 = "begin;\n" + CLAIMS_STAFF + "\nselect 'H status', public.loyalti_grooming_status('fd550000-0000-4000-8000-000000000708')->>'stempel';\ncommit;\n"
        for tag, (kx, rx) in (('H1 kode ber-id TINGGI', (k_high, r_high)), ('H2 kode ber-id RENDAH', (k_low, r_low))):
            A = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(708, 11, 'race-' + tag[:2].lower(), kx, rx) + "\nselect 'H hold', pg_sleep(3);\ncommit;\n"
            c.clone(nm('rh'), nm('rtpl')); o1, o2 = _two(c, nm('rh'), A, ST708, 1.0)
            n = c.raw("select count(*) from public.loyalti_grooming_event where customer_id = 'fd550000-0000-4000-8000-000000000708' and jenis = 'tebus' and batal_at is null", nm('rh'))[1].strip()
            out_l.append(('RACE-%s: tebus (menahan baris kode) vs status/sinkron pemilik yang sama bersamaan: TANPA deadlock, tanpa galat, tepat 1 tebus (%s)' % (tag, n), nodead(o1, o2) and 'ERROR' not in (o1 + o2) and n == '1', (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
        # H3: tebus kode A vs Owner membatalkan kode LAIN milik pemilik yang sama
        A = "begin;\n" + CLAIMS_STAFF + "\n" + _post_doc(708, 11, 'race-h3', k_high, r_high) + "\nselect 'H hold', pg_sleep(3);\ncommit;\n"
        B = "begin;\n" + CLAIMS_OWNER + "\nselect public.loyalti_grooming_batalkan('%s', 'uji balapan kode lain', 'race-h3-batal-01')::text;\ncommit;\n" % k_low
        c.clone(nm('rh'), nm('rtpl')); o1, o2 = _two(c, nm('rh'), A, B, 1.0)
        st = c.raw("select string_agg(cc.code || ':' || lv.status, ',' order by cc.code) || '/' || (select count(*) from public.loyalti_grooming_event t where t.customer_id = lv.customer_id and t.jenis = 'tebus' and t.batal_at is null) from public.loyalti_grooming_voucher lv join public.campaign_codes cc on cc.id = lv.campaign_code_id where lv.customer_id = 'fd550000-0000-4000-8000-000000000708' group by lv.customer_id", nm('rh'))[1].strip()
        out_l.append(('RACE-H3 tebus kode A vs Owner membatalkan kode B (milik pemilik sama) bersamaan: TANPA deadlock; A ditebus, B batal (%s)' % st, nodead(o1, o2) and 'ERROR' not in (o1 + o2) and (k_low + ':batal') in st and (k_high + ':aktif') in st and st.endswith('/1'), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
        # H4: tebus kode A vs Owner membatalkan kode A yang sama: tepat satu menang (A menang karena memegang baris kode), B ditolak SUDAH_DIPAKAI, tanpa deadlock
        B = "begin;\n" + CLAIMS_OWNER + "\nselect public.loyalti_grooming_batalkan('%s', 'uji balapan kode sama', 'race-h4-batal-01')::text;\ncommit;\n" % k_high
        c.clone(nm('rh'), nm('rtpl')); o1, o2 = _two(c, nm('rh'), A.replace('race-h3', 'race-h4'), B, 1.0)
        st = c.raw("select lv.status || '/' || (select count(*) from public.loyalti_grooming_event t where t.voucher_id = lv.id and t.jenis = 'tebus' and clinic_private.lg_sah(t)) from public.loyalti_grooming_voucher lv join public.campaign_codes cc on cc.id = lv.campaign_code_id where cc.code = '%s'" % k_high, nm('rh'))[1].strip()
        out_l.append(('RACE-H4 tebus kode A vs Owner membatalkan kode A yang sama bersamaan: tanpa deadlock; satu menang (status/tebus = %s)' % st, nodead(o1, o2) and st in ('aktif/1', 'batal/0'), (o1 + ' || ' + o2)[-300:].replace('\n', ' ')))
    return out_l


def run_race(c, a):
    for name, ok, detail in race_core(c, cand_text()): check(name, ok, detail)


# ------------------------------------------------------------------------------------------------ RED terhadap desain lama (putaran 4): suite e2e V1 harus GAGAL pada migrasi r4
OLD_HEAD = '02b0da62a8ca71f946e7fa2d2cc3a8cec14801fe'   # kepala PR putaran 4 (gratis otomatis lewat tiga fungsi penjaga yang ditambal)


def run_red4(c, a):
    """RED: pada migrasi putaran 4 (tanpa kode voucher) suite unit V1 TIDAK lulus (tidak ada tabel/fungsi voucher) dan e2e V1 gagal."""
    old = subprocess.run(['git', '-C', str(ROOT), 'show', '%s:supabase/migrations/%s' % (OLD_HEAD, CAND)], capture_output=True, text=True, check=True).stdout
    c.clone(nm('red')); c.apply(nm('red'), old)
    ok, passes, fails, why = c.suite(nm('red'))
    check('RED(r4) suite unit V1 pada migrasi putaran 4: GAGAL (lulus %d)' % len(passes), not ok, why[:200])
    ok, passes, fails, why = c.suite(nm('red'), E2E.read_text())
    check('RED(r4) e2e V1 pada migrasi putaran 4: GAGAL (lulus %d, gagal %d)' % (len(passes), len(fails)), not ok, why[:200] or '; '.join(fails[:2]))


OLD_HEAD5 = 'e50941bda1a3d0a872b29f342edff2455f818ef4'   # kepala PR putaran 5 (sebelum perbaikan temuan review ke-5)


def run_red5(c, a):
    """RED: suite putaran 6 (reproduksi serangan review ke-5: M1, M2, m2, m3) pada migrasi putaran 5 harus MEMUAT kegagalan nyata (bukan galat harness); pada migrasi sekarang 0 gagal (GREEN)."""
    old = subprocess.run(['git', '-C', str(ROOT), 'show', '%s:supabase/migrations/%s' % (OLD_HEAD5, CAND)], capture_output=True, text=True, check=True).stdout
    c.clone(nm('red5')); c.apply(nm('red5'), old)
    ok, passes, fails, why = c.suite(nm('red5'), r6_text())
    nama = [f.split('\t')[1][:4] for f in fails]
    check('RED(r5) suite putaran 6 pada migrasi putaran 5: GAGAL pada %d asersi (%s); lulus %d; galat harness: %r' % (len(fails), ' '.join(nama), len(passes), why[:120]), (not ok) and len(fails) >= 20 and not why, why[:200])
    for must in ('R104', 'R111', 'R114', 'R201', 'R302', 'R401'):
        check('RED(r5) %s gagal pada migrasi putaran 5 (reproduksi serangan reviewer)' % must, must in nama, ' '.join(nama))


def run_flagoff(c, a):
    """Flag/sakelar MATI = perilaku lama persis: matriks posting (K*, E*, ... pada klinik/diskon) dijalankan pada rantai TANPA kandidat (basis) dan pada kandidat dalam 4 keadaan
    (bawaan; flag hidup + sakelar mati; flag + sakelar hidup tetapi daftar kosong; flag mati + sakelar hidup + daftar penuh). Keluaran (setelah menormalkan uuid/stempel waktu) harus IDENTIK dengan basis."""
    norm = lambda t: re.sub(r'[0-9a-f]{8}-[0-9a-f-]{27}', '', re.sub(r'psql:[^ ]*:[0-9]+: ', '', t))
    c.clone('fo_base')
    rc, base, err = c.raw(FLAGOFF.read_text(), 'fo_base')
    base = norm(base); ncase = len([l for l in base.splitlines() if l.startswith(('PASS', 'FAIL'))])
    check('FLAGOFF matriks basis (tanpa kandidat) berjalan: %d kasus' % ncase, rc == 0 and ncase >= 15, (err or '')[-200:])
    variants = {
        'bawaan (flag mati, sakelar mati)': '',
        'flag hidup, sakelar mati': "update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming';",
        'flag + sakelar hidup, daftar item kosong': "update public.promo_release_flags set enabled = true where flag = 'loyalti_grooming'; update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1000;",
        'flag mati, sakelar hidup, daftar item penuh': "update public.loyalti_grooming_setting set aktif = true, nilai_min_stempel = 1000, item_hitung = (select array_agg(id) from public.items), item_gratis = (select array_agg(id) from public.items);",
    }
    for nama, pre in variants.items():
        c.clone('fo_v'); c.apply('fo_v', cand_text())
        if pre: c.raw(pre, 'fo_v')
        rc, out, err = c.raw(FLAGOFF.read_text(), 'fo_v')
        o = norm(out); same = o == base
        diff = '' if same else '; '.join(x for x, y in zip(o.splitlines(), base.splitlines()) if x != y)[:240]
        check('FLAGOFF kandidat [%s]: keluaran %d kasus IDENTIK dengan basis' % (nama, ncase), rc == 0 and same, diff or (err or '')[-200:])


def run_serve(a):
    """Dev: bangun rantai TANPA kandidat sekali, tahan kunci berat hanya saat membangun, biarkan klaster hidup sampai berkas stop muncul."""
    fixture, NativePostgres, Hook, tracked = build_chain()
    stop = SCRATCH / 'lg_stop'; stop.unlink(missing_ok=True)
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    with NativePostgres(a.pg_bin) as db:
        tmp = Path(tempfile.mkdtemp(prefix='lgchain.', dir=str(SCRATCH)))
        (tmp / 'supabase/migrations').mkdir(parents=True)
        for f in tracked:
            if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name != CAND:
                (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
        fixture.ROOT = tmp
        fixture.DisposablePostgres.bootstrap(Hook(db))
        db.sql(PRELUDE)
        fcntl.flock(lock, fcntl.LOCK_UN)
        (SCRATCH / 'lg_root.txt').write_text(str(db.root))
        print('READY', db.root, flush=True)
        while not stop.exists(): time.sleep(2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--mutations', action='store_true')
    ap.add_argument('--digest', action='store_true'); ap.add_argument('--race', action='store_true'); ap.add_argument('--attacks', action='store_true'); ap.add_argument('--red4', action='store_true'); ap.add_argument('--red5', action='store_true'); ap.add_argument('--flagoff', action='store_true'); ap.add_argument('--cand-file'); ap.add_argument('--tag', default=''); ap.add_argument('--only'); ap.add_argument('--attach', action='store_true'); ap.add_argument('--serve', action='store_true')
    a = ap.parse_args()
    if a.cand_file: CAND_OVERRIDE.append(a.cand_file)
    TAG[0] = a.tag
    if a.serve: return run_serve(a)
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
        elif a.race: run_race(c, a)
        elif a.red4: run_red4(c, a)
        elif a.red5: run_red5(c, a)
        elif a.flagoff: run_flagoff(c, a)
        elif a.mutations:
            d, s = run_mutations(c, a); extra['mutants'] = d; extra['survived'] = s
        else: run_green(c, a)
    with_cluster(a, go)
    fail = [r for r in RESULTS if r['status'] == 'FAIL']
    print('TOTAL', len(RESULTS), 'FAIL', len(fail), flush=True)
    if a.json: Path(a.json).write_text(json.dumps({'results': RESULTS, **extra}, indent=1, ensure_ascii=False))
    sys.exit(1 if fail else 0)


if __name__ == '__main__':
    main()
