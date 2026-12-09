#!/usr/bin/env python3
"""Pipeline Follow-up Pelanggan Tahap 1 (migrasi *_followup_pipeline.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-followup-pipeline-postgres.py --pg-bin DIR [--json out.json] [--baseline | --digest | --rollback | --perf | --mutations [--only M01,M02]] [--attach DIR]
  (default)   rantai (semua migrasi KECUALI kandidat dan yang lebih baru) + kandidat: suite supabase/tests/followup_pipeline.sql harus 0 gagal; pemasangan kedua dan tanpa prasyarat gagal tertutup; pemeriksaan teks migrasi.
  --baseline  rantai TANPA kandidat: suite harus GAGAL (RED) dan tidak ada objek pipeline.
  --digest    'tidak ada yang lain berubah': md5 fungsi (+ACL), trigger, kolom, constraint, policy, index, ACL/RLS tabel LAMA identik sebelum/sesudah kandidat (objek baru dikecualikan); baris data tidak berubah.
  --rollback  ROLLBACK.sql mengembalikan digest ke keadaan sebelum kandidat (nol objek pipeline tersisa) dan kandidat dapat dipasang ulang.
  --perf      skala hosted (16.300 pelanggan, 17.800 nota petshop, 2.600 nota klinik): waktu + tidak menulis tabel lama.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach    pakai klaster dev yang sudah berjalan (DIR = folder soket; database 'postgres' = rantai tanpa kandidat).
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_followup_pipeline.sql'))[0]
SUITE = ROOT / 'supabase/tests/followup_pipeline.sql'
PERF = ROOT / 'supabase/tests/followup_pipeline_perf.sql'
BASE_SUITE = ROOT / 'supabase/tests/grooming_loyalti.sql'
ROLLBACK = ROOT / 'docs/evidence/2026-12-09-followup-pipeline/ROLLBACK.sql'
RESULTS = []
SCRATCH = Path('/opt/data/cache/scratch')
NEWOBJ = r"(p.proname like 'followup\_%' or p.proname like 'fu\_%')"


def check(name, ok, detail=''):
    RESULTS.append(dict(case=name, status='PASS' if ok else 'FAIL', detail=str(detail)[:700]))
    print(RESULTS[-1]['status'], name, str(detail)[:300], flush=True)
    return ok


_spec = importlib.util.spec_from_file_location('lgrun', ROOT / 'scripts/test-grooming-loyalti-postgres.py')
lg = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(lg)
Cluster = lg.Cluster


def cand_text(): return (MIGRATIONS / CAND).read_text()


# Supabase hosted memberi hak bawaan di skema public (dibaca dari pg_default_acl hosted, 9 Des 2026): tabel arwdDxtm, fungsi EXECUTE, sequence rwU ke anon/authenticated/service_role.
# Klaster uji tidak punya itu; di sini ditiru (ditambah fungsi di clinic_private sebagai asumsi terburuk) supaya REVOKE eksplisit migrasi benar-benar diuji.
DEFPRIV = ("alter default privileges in schema public grant all on tables to anon, authenticated, service_role;\n"
           "alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;\n"
           "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;\n"
           "alter default privileges in schema clinic_private grant execute on functions to anon, authenticated, service_role;\n")
def cand_dp(): return DEFPRIV + cand_text()


def prelude():
    base = BASE_SUITE.read_text()
    return base[:base.index('-- ═════════════ 1. Sebelum aktif')]


def with_cluster(a, fn):
    if a.attach:
        return fn(Cluster(Path(a.attach), str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = lg.build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='fupchain.', dir=str(SCRATCH)))
            (tmp / 'supabase/migrations').mkdir(parents=True)
            (tmp / 'supabase/tests/fixtures').mkdir(parents=True)
            (tmp / 'supabase/tests/fixtures/hosted_auth_uid.sql').write_text((ROOT / 'supabase/tests/fixtures/hosted_auth_uid.sql').read_text())
            for f in tracked:
                if f.endswith('.sql') and not f.endswith('99999999999999_none.sql') and Path(f).name < CAND:
                    (tmp / 'supabase/migrations' / Path(f).name).symlink_to(ROOT / f)
            fixture.ROOT = tmp
            fixture.DisposablePostgres.bootstrap(Hook(db))
            db.sql(lg.PRELUDE)
            fcntl.flock(lock, fcntl.LOCK_UN)
            return fn(Cluster(db.root, db.psql, db.as_user))
    finally:
        try: fcntl.flock(lock, fcntl.LOCK_UN)
        except Exception: pass


def run_suite(c, db, text=None, body=None):
    """Suite pada KLON SEGAR; kembalikan (rc, lulus[], gagal[], galat)."""
    sub = db + '_s'
    c.clone(sub, db)
    try: rc, out, err = c.raw(prelude() + (body if body is not None else SUITE.read_text()), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    lines = out.splitlines()
    return rc, [l.split('\t', 1)[1] for l in lines if l.startswith('PASS\t')], [l for l in lines if l.startswith('FAIL\t')], (([l for l in err.splitlines() if 'ERROR:' in l] or err.strip().splitlines() or [''])[0][:400] if rc else '')


MIN_ASSERT = 175
TABLES = ['followup_setting', 'followup_aturan', 'followup_segmen', 'followup_cabang', 'followup_petugas', 'followup_izin', 'followup_izin_log', 'followup_kasus', 'followup_kontak', 'followup_template', 'followup_template_riwayat', 'followup_audit']


def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    rc, passes, fails, why = run_suite(c, 'cand')
    check('GREEN suite Pipeline Follow-up pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    c.clone('cand_dp'); c.apply('cand_dp', cand_dp())
    rc, passes, fails, why = run_suite(c, 'cand_dp')
    check('GREEN suite dengan HAK BAWAAN ala Supabase hosted (tabel/fungsi/sequence baru otomatis terbuka ke anon/authenticated/service_role): %d lulus, %d gagal' % (len(passes), len(fails)), rc == 0 and not fails and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (FU_PRECONDITION: sudah terpasang)', twice)
    c.clone('nopre'); c.raw('drop function clinic_private.lg_segmen_kartu(date) cascade', 'nopre')
    try: c.apply('nopre', cand_text()); msg = ''
    except RuntimeError as ex: msg = str(ex)
    left = c.raw("select count(*) from pg_class where relname like 'followup\\_%'", 'nopre')[1].strip()
    check('tanpa prasyarat (lg_segmen_kartu hilang): pemasangan ditolak FU_PRECONDITION dan tidak meninggalkan tabel pipeline', 'FU_PRECONDITION' in msg and left == '0', (msg + ' | ' + left)[-300:])
    txt = cand_text()
    low = txt.lower()
    creates = re.findall(r'^\s*create\s+(?:unique\s+)?(table|index|trigger|function)\s+(?:public\.)?([a-z_.]+)', low, re.M)
    bad = [x for x in creates if x[0] in ('table', 'function') and not re.match(r'(public\.|clinic_private\.)?(followup_|fu_)', x[1])]
    check('migrasi hanya membuat objek bernama followup_*/fu_* (tabel+fungsi): %d objek' % len(creates), not bad and len(creates) > 60, bad[:3])
    alters = re.findall(r'^\s*alter\s+table\s+(?:public\.)?([a-z_]+)', low, re.M)
    check('alter table hanya pada tabel followup_* (tidak mengubah tabel lama)', all(x.startswith('followup_') for x in alters) and len(alters) >= 12, alters[:20])
    check('migrasi tidak memuat drop/insert/update/delete pada tabel lama', not re.search(r'^\s*(drop\s+(table|function|trigger|policy)|delete\s+from|truncate)\b', low, re.M)
          and not [m for m in re.findall(r'^\s*(?:insert\s+into|update)\s+(?:public\.)?([a-z_]+)', low, re.M) if not m.startswith('followup_')], re.findall(r'^\s*(?:insert\s+into|update)\s+(?:public\.)?([a-z_]+)', low, re.M)[:10])
    check('migrasi tidak menyebut WA Engine / pengirim: whatsapp_message_log, wa_engine_settings, kirimWA, fonnte tidak dipakai', not re.search(r'whatsapp_message_log|wa_engine_settings|kirimwa|fonnte|openwa', re.sub(r'--[^\n]*', '', low)))
    rc, out, err = c.raw("select count(*) from public.followup_kasus", 'cand')
    check('pemasangan tidak membuat data kasus; flag aktif MATI; api_wa MATI', out.strip() == '0' and c.raw('select aktif::text || api_wa_aktif::text from public.followup_setting', 'cand')[1].strip() == 'falsefalse', out)
    check('benih cabang pilot: tidak ada cabang pilot pada klaster uji (kode cabang uji berbeda), 17 segmen, 16 naskah', c.raw('select (select count(*) from public.followup_segmen) || \'/\' || (select count(*) from public.followup_template)', 'cand')[1].strip() == '17/16')
    # pemasangan pada data hosted-like: cabang pilot benar-benar ikut benih bila kodenya ada
    c.clone('seedtest'); c.raw("insert into public.branches(id, code, name, type, is_active) values (gen_random_uuid(), 'CMGG', 'Kamo Petshop Cimanggu', 'PETSHOP', true), (gen_random_uuid(), 'VET_CIAW', 'Kamo Pets Clinic Ciawi', 'KLINIK', true)", 'seedtest')
    c.apply('seedtest', cand_text())
    check('benih cabang pilot: CMGG -> Cimanggu, VET_CIAW -> Ciawi bila cabangnya ada', c.raw("select string_agg(situs, ',' order by situs) from public.followup_cabang", 'seedtest')[1].strip() == 'Cimanggu,Ciawi'.replace('Cimanggu,Ciawi', 'Ciawi,Cimanggu'))


def run_baseline(c, a):
    c.clone('base')
    rc, passes, fails, why = run_suite(c, 'base')
    n = c.raw("select count(*) from pg_class where relname like 'followup\\_%'", 'base')[1].strip()
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d; galat: %s)' % (len(passes), why[:90]), rc != 0 and len(passes) == 0, why)
    check('BASELINE: tidak ada tabel pipeline pada rantai tanpa kandidat', n == '0', n)


def digest_sql(excl):
    """Digest skema. excl=True: objek pipeline (followup_*/fu_*) dikecualikan; False: ikut dihitung (untuk bukti rollback)."""
    nf = ("and not (%s)" % NEWOBJ) if excl else ''
    nt = "and tg.tgrelid::regclass::text !~ '(^|[.])followup_'" if excl else ''
    nc = "and table_name not like 'followup\\_%'" if excl else ''
    nk = "and conrelid::regclass::text !~ '(^|[.])followup_'" if excl else ''
    npo = "where polrelid::regclass::text !~ '(^|[.])followup_'" if excl else ''
    ni = "and tablename not like 'followup\\_%'" if excl else ''
    nr = "and c.relname not like 'followup\\_%'" if excl else ''
    return f"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' {nf}),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal {nt}),
c as (select table_schema||'.'||table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema in ('public','clinic_private') {nc}),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace in ('public'::regnamespace, 'clinic_private'::regnamespace) {nk}),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy {npo}),
ix as (select schemaname||'.'||indexname k, md5(indexdef) h from pg_indexes where schemaname in ('public','clinic_private') {ni}),
rl as (select c.oid::regclass::text k, md5(coalesce(c.relacl::text,'')||c.relrowsecurity::text||c.relforcerowsecurity::text) h from pg_class c where c.relnamespace in ('public'::regnamespace, 'clinic_private'::regnamespace) and c.relkind in ('r','v','m','S') {nr}),
a as (select 'F'||k k,h from f union all select 'T'||k,h from t union all select 'C'||k,h from c union all select 'K'||k,h from k union all select 'P'||k,h from po union all select 'I'||k,h from ix union all select 'R'||k,h from rl)
select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;
"""


DIGEST = digest_sql(True)
ROWS = ("select (select count(*) from public.journal_entries)||' '||(select count(*) from public.customers)||' '||(select count(*) from public.profiles)||' '||(select count(*) from public.invoices)||' '||(select count(*) from public.sales)"
        "||' '||(select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_voucher)||' '||(select count(*) from public.loyalti_grooming_audit)||' '||(select md5(string_agg(flag||enabled::text, ',' order by flag)) from public.promo_release_flags)"
        "||' '||(select md5(row(s.*)::text) from public.loyalti_grooming_setting s)||' '||(select count(*) from public.whatsapp_message_log)||' '||coalesce((select md5(string_agg(row(w.*)::text, ',')) from public.wa_engine_settings w), '-')")


def run_digest(c, a):
    c.clone('old'); c.clone('new')
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    ro = c.raw(DIGEST, 'old'); rn = c.raw(DIGEST, 'new')
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    if o == '0 ERR' or n == '0 ERR': print('DIGEST SQL error:', (ro[2] or rn[2])[:400], flush=True)
    check('DIGEST fungsi (+ACL), trigger, kolom, constraint, policy, index, ACL/RLS tabel LAMA di luar objek pipeline identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 5000, '')
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data (jurnal, pelanggan, profil, invoice, struk, loyalti, flag, setelan loyalti, WA log/engine) tidak berubah: %s' % ro[1].strip()[:80], ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2] or rn[2])
    q = "select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where %s and n.nspname in ('public','clinic_private')" % NEWOBJ
    qo, qn = c.raw(q, 'old')[1].strip(), c.raw(q, 'new')[1].strip()
    check('fungsi baru: sebelum %s, sesudah %s (53 fungsi pipeline)' % (qo, qn), qo == '0' and qn == '53', qn)
    qt = "select count(*) from pg_class where relname like 'followup\\_%' and relkind = 'r'"
    check('tabel baru: sebelum 0, sesudah 12', c.raw(qt, 'old')[1].strip() == '0' and c.raw(qt, 'new')[1].strip() == '12')
    for sig in ('clinic_private.lg_segmen_kartu(date)', 'clinic_private.lg_segmen_virtual()', 'public.loyalti_grooming_segmen(text,uuid,text,boolean,text,text,integer,integer,boolean)', 'clinic_private.lg_kartu(uuid,date)', 'public.marketing_normalisasi_hp(text)',
                'public.marketing_followup_allowed()', 'public.user_can_access_branch(uuid)', 'public.has_role_capability(text)', 'admin_online_private.deny_admin_online()', 'public.promo_release_enabled(text)'):
        qq = "select md5(pg_get_functiondef('%s'::regprocedure)||coalesce(proacl::text,'')) from pg_proc where oid='%s'::regprocedure" % (sig, sig)
        r1, r2 = c.raw(qq, 'old')[1].strip(), c.raw(qq, 'new')[1].strip()
        check('%s: definisi + ACL IDENTIK sebelum/sesudah (dipakai, tidak disentuh)' % sig.split('(')[0], r1 != '' and r1 == r2, r1 + ' | ' + r2)
    fl = "select md5(string_agg(row(f.*)::text, ',' order by f.flag)) from public.promo_release_flags f"
    check('promo_release_flags (termasuk CHECK flag) tidak disentuh: flag pipeline memakai tabel sendiri', c.raw(fl, 'old')[1] == c.raw(fl, 'new')[1])


def run_rollback(c, a):
    c.clone('rb')
    c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', 'rb')
    dg = digest_sql(False)
    r0 = c.raw(dg, 'rb')[1].strip()
    c.apply('rb', cand_text())
    r1 = c.raw(dg, 'rb')[1].strip()
    c.apply('rb', ROLLBACK.read_text().replace('begin;\n', '', 1).rsplit('commit;', 1)[0])
    r2 = c.raw(dg, 'rb')[1].strip()
    n = c.raw("select (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where %s and n.nspname in ('public','clinic_private')) || '/' || (select count(*) from pg_class where relname like 'followup\\_%%')" % NEWOBJ, 'rb')[1].strip()
    check('ROLLBACK: digest sebelum kandidat == digest sesudah rollback (%s == %s); kandidat mengubahnya (%s)' % (r0, r2, r1), r0 == r2 and r0 != r1 and r0 != '', '')
    check('ROLLBACK: 0 fungsi dan 0 tabel pipeline tersisa', n == '0/0', n)
    try: c.apply('rb', cand_text()); again = True
    except RuntimeError: again = False
    check('ROLLBACK: kandidat dapat dipasang ulang setelah rollback', again)
    c.clone('rb2'); c.apply('rb2', cand_text())
    c.raw("insert into public.followup_template(kode, segmen, judul, teks) values ('X', 'x', 'x', 'Halo Kak {nama} STOP ' || repeat('x', 30))", 'rb2')
    try: c.apply('rb2', ROLLBACK.read_text().replace('begin;\n', '', 1).rsplit('commit;', 1)[0]); ok = True
    except RuntimeError: ok = False
    check('ROLLBACK: berjalan juga bila tabel berisi data (data pipeline ikut terhapus; objek lama tak terpengaruh)', ok and c.raw("select count(*) from pg_class where relname like 'followup\\_%'", 'rb2')[1].strip() == '0')


def run_perf(c, a):
    c.clone('perf'); c.apply('perf', cand_text())
    sub = 'perf_s'; c.clone(sub, 'perf')
    try: rc, out, err = c.raw(prelude() + PERF.read_text(), sub)
    finally: c.raw('drop database if exists %s with (force)' % sub)
    for l in out.splitlines():
        if l.startswith('PERF\t'): print(l, flush=True); RESULTS.append(dict(case=l.replace('\t', ' '), status='INFO', detail=''))
    fails = [l for l in out.splitlines() if l.startswith('FAIL\t')]
    npass = sum(1 for l in out.splitlines() if l.startswith('PASS\t'))
    check('PERF suite skala hosted: %d lulus, %d gagal' % (npass, len(fails)), rc == 0 and not fails and npass >= 12, (err or '; '.join(fails))[-300:])


# ------------------------------------------------------------------------------------------------ mutations
# (nama, lama, baru, jumlah kemunculan). Mutan yang membuang token pemeriksaan-pasang mati saat PASANG (dihitung terbunuh). Token dipertahankan dalam komentar bila perlu.
def _m(name, old, new, cnt=1): return (name, old, new, cnt)


M = [
    _m('M01 petugas tanpa roster (siapa pun berperan STAFF jadi petugas)', "if v_role in ('ADMIN', 'STAFF', 'DOCTOR') and v_petugas then return 'petugas'; end if;", "if v_role in ('ADMIN', 'STAFF', 'DOCTOR') then return 'petugas'; end if;"),
    _m('M02 Admin Umum tidak dikenali', "if v_role = 'ADMIN_UMUM' then return 'admin_umum'; end if;", "-- admin umum dihapus"),
    _m('M03 nomor penuh tanpa syarat penugasan', "or exists (select 1 from public.followup_kasus k where k.id = p_kasus and k.ditugaskan_ke = auth.uid() and not k.is_kontrol", "or exists (select 1 from public.followup_kasus k where k.id = p_kasus and true and not k.is_kontrol"),
    _m('M04 nomor penuh juga untuk Admin pusat', "select clinic_private.fu_level() in ('owner', 'admin_umum')\n      or exists", "select clinic_private.fu_level() in ('owner', 'admin_umum', 'admin_pusat')\n      or exists"),
    _m('M05 topeng nomor memakai 4 digit awal', "select '••••' || right(regexp_replace(coalesce(p_hp, ''), '\\D', '', 'g'), 4) $$;", "select '••••' || left(regexp_replace(coalesce(p_hp, ''), '\\D', '', 'g'), 4) $$;"),
    _m('M06 STOP tidak diperiksa saat kontak', "  if v_izin = 'stop' then\n    return jsonb_build_object('boleh', false, 'kode', 'FU_STOP'", "  if false and v_izin = 'stop' then\n    return jsonb_build_object('boleh', false, 'kode', 'FU_STOP'"),
    _m('M07 jeda 7 hari: < menjadi <=', "if v_last is not null and p_waktu - v_last < make_interval(days => s.jeda_hari) then", "if v_last is not null and p_waktu - v_last <= make_interval(days => s.jeda_hari) then"),
    _m('M08 batas 3 per 30 hari: >= menjadi >', "if v_n >= s.maks_per_30_hari then", "if v_n > s.maks_per_30_hari then"),
    _m('M09 jendela 30 hari inklusif', "c.waktu > p_waktu - interval '30 days' and c.waktu <= p_waktu;", "c.waktu >= p_waktu - interval '30 days' and c.waktu <= p_waktu;"),
    _m('M10 jam selesai inklusif (19:00 lolos)', "if v_jam < s.jam_mulai or v_jam >= s.jam_selesai then", "if v_jam < s.jam_mulai or v_jam > s.jam_selesai then"),
    _m('M11 jalur manual diblokir di luar jam (bukan peringatan)', "      if p_saluran = 'api_wa' then\n        return jsonb_build_object('boleh', false, 'kode', 'FU_JAM'", "      if true then\n        return jsonb_build_object('boleh', false, 'kode', 'FU_JAM'"),
    _m('M12 api_wa diizinkan walau pengirim belum aktif', "if p_saluran = 'api_wa' and not s.api_wa_aktif then", "if false and p_saluran = 'api_wa' and not s.api_wa_aktif then"),
    _m('M13 kontrol dapat dihubungi', "  if k.is_kontrol then\n    return jsonb_build_object('boleh', false, 'kode', 'FU_KONTROL'", "  if false and k.is_kontrol then\n    return jsonb_build_object('boleh', false, 'kode', 'FU_KONTROL'"),
    _m('M14 kasus tutup tetap dapat dihubungi', "  if k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') then\n    return jsonb_build_object('boleh', false, 'kode', 'FU_KASUS_TUTUP'", "  if false and k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji') then\n    return jsonb_build_object('boleh', false, 'kode', 'FU_KASUS_TUTUP'"),
    _m('M15 izin wajib diabaikan', "if s.izin_wajib and coalesce(v_izin, 'belum_ada') <> 'izin' then", "if false and s.izin_wajib and coalesce(v_izin, 'belum_ada') <> 'izin' then"),
    _m('M16 komplain terbuka tidak dikecualikan', "     and not exists (select 1 from public.customer_complaints cc where cc.customer_id = p_cust and cc.status not in ('Selesai', 'Ditolak'))\n", "     and true\n"),
    _m('M17 pelanggan tersembunyi ikut', "where c.id = p_cust and c.hidden_at is null and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid", "where c.id = p_cust and c.id <> '99516b73-4075-4a08-8a10-2c404fe71cac'::uuid"),
    _m('M18 nama tes ikut', "and lower(btrim(c.name)) <> all (array['test', 'tes', 'testing', 'dummy', 'coba', 'uji', 'test test', 'tes tes'])\n                    and public.marketing_normalisasi_hp(c.phone) is not null)", "and public.marketing_normalisasi_hp(c.phone) is not null)"),
    _m('M19 nomor tidak sah ikut', "and public.marketing_normalisasi_hp(c.phone) is not null)\n     and not exists (select 1 from public.customer_complaints", ")\n     and not exists (select 1 from public.customer_complaints"),
    _m('M20 pelanggan STOP ikut antrean', "     and not exists (select 1 from public.followup_izin z where z.customer_id = p_cust and z.status = 'stop') $$;", "     and true $$;"),
    _m('M21 prioritas terbalik', "order by k.customer_id, s.prioritas, k.jatuh_tempo\n$fn$;", "order by k.customer_id, s.prioritas desc, k.jatuh_tempo\n$fn$;"),
    _m('M22 persen kontrol 0 diabaikan', "(g.kontrol_boleh and fc.kontrol and s.kontrol_persen > 0 and", "(g.kontrol_boleh and fc.kontrol and"),
    _m('M23 kontrol untuk semua segmen', "(g.kontrol_boleh and fc.kontrol and s.kontrol_persen > 0 and", "(fc.kontrol and s.kontrol_persen > 0 and"),
    _m('M24 kontrol per cabang diabaikan', "(g.kontrol_boleh and fc.kontrol and s.kontrol_persen > 0 and", "(g.kontrol_boleh and s.kontrol_persen > 0 and"),
    _m('M25 seed kontrol diabaikan', "hashtextextended(c.customer_id::text || s.kontrol_seed, 0)", "hashtextextended(c.customer_id::text, 0)"),
    _m('M26 masa tunda diabaikan saat membuat kasus', "                          and (x.tunda_sampai > v_hari\n                               or (x.status in", "                          and (false\n                               or (x.status in"),
    _m('M27 penggantian prioritas: kasus setara ikut diganti (duplikat tiap jalan)', "and not (x.status = 'Terdeteksi' and x.ditugaskan_ke is null and x.jumlah_kontak = 0 and xg.prioritas > k.prioritas))))", "and not (x.status = 'Terdeteksi' and x.ditugaskan_ke is null and x.jumlah_kontak = 0 and xg.prioritas >= k.prioritas))))"),
    _m('M28 penugasan tanpa cek akses cabang penerima', "or (p_user is not null and not clinic_private.fu_user_cabang(p_user, k.cabang_id))\n       or (p_user is null", "or (false)\n       or (p_user is null"),
    _m('M29 kasus kontrol bisa ditugaskan', "    if k.is_kontrol or k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji')", "    if false or k.status not in ('Terdeteksi', 'Ditugaskan', 'Dihubungi', 'Tertarik/Janji')"),
    _m('M30 ambil tanpa cek cabang', "  if not found or k.is_kontrol or not public.user_can_access_branch(k.cabang_id) then raise exception 'FU_AKSES_CABANG", "  if not found or k.is_kontrol then raise exception 'FU_AKSES_CABANG"),
    _m('M31 petugas melihat kontrol (filter daftar)', "when 'tanpa' then not k.is_kontrol when 'saja'", "when 'tanpa' then true when 'saja'"),
    _m('M32 petugas dapat memilih kontrol', "v_kontrol := case when v_manajer then p_kontrol else 'tanpa' end;", "v_kontrol := p_kontrol;"),
    _m('M33 daftar tanpa isolasi cabang', "where (v_manajer or public.user_can_access_branch(b.id)) and exists", "where true and exists"),
    _m('M34 kartu selalu memuat nomor penuh', "'nomor_penuh', case when v_penuh then c.phone end,", "'nomor_penuh', c.phone,"),
    _m('M35 pembukaan kartu tidak diaudit', "  perform clinic_private.fu_audit('buka_kartu', k.id, k.customer_id, k.cabang_id, jsonb_build_object('nomor_penuh', v_penuh, 'segmen', k.segmen));", "  -- audit buka_kartu dihapus"),
    _m('M36 ekspor Admin Umum memperoleh nomor penuh', "v_penuh := v_level = 'owner';", "v_penuh := v_level in ('owner', 'admin_umum');"),
    _m('M37 ekspor tidak diaudit', "  perform clinic_private.fu_audit('ekspor', null, null, p_cabang,", "  perform null; -- audit ekspor dihapus ("),
    _m('M38 pencatatan tanpa cek penugasan', "  if not found or not clinic_private.fu_boleh_kerja(p_kasus) then\n    raise exception 'FU_AKSES_CABANG: hanya petugas yang ditugaskan di cabangnya", "  if not found then\n    raise exception 'FU_AKSES_CABANG: hanya petugas yang ditugaskan di cabangnya"),
    _m('M39 STOP tidak menulis izin', "if p_hasil = 'stop' then perform clinic_private.fu_set_izin(k.customer_id, 'stop', case when p_saluran = 'telepon' then 'telepon' else 'wa_balasan' end, p_catatan); end if;", "if p_hasil = 'stop' then null; end if;"),
    _m('M40 tiga kali tidak dibalas: >= menjadi >', "if v_tdb >= s.maks_tidak_dibalas then", "if v_tdb > s.maks_tidak_dibalas then"),
    _m('M41 tunda Tidak berminat 9 hari', "v_status := 'Ditolak'; v_alasan := p_hasil; v_tunda := v_hari + s.tunda_tolak_hari;", "v_status := 'Ditolak'; v_alasan := p_hasil; v_tunda := v_hari + 9;"),
    _m('M42 kunci permintaan tidak idempoten', "  select * into v_prior from public.followup_kontak where request_key = p_request_key;\n  if found then", "  select * into v_prior from public.followup_kontak where request_key = p_request_key;\n  if false then"),
    _m('M43 tanggal janji lampau diterima', "(p_janji is null or p_janji < v_hari)", "(p_janji is null)"),
    _m('M44 balasan tanpa kontak diterima', "    if p_jenis = 'balasan' and k.jumlah_kontak < 1 then", "    if false and p_jenis = 'balasan' and k.jumlah_kontak < 1 then"),
    _m('M46 jendela Datang 60 hari', "clinic_private.fu_dok_setelah(p_cust, p_anchor, p_anchor + make_interval(days => p_jendela)) f", "clinic_private.fu_dok_setelah(p_cust, p_anchor, p_anchor + interval '60 days') f"),
    _m('M47 struk batal dihitung Datang', "where s.customer_id = p_cust and s.voided_at is null and s.payments_finalized_at is not null and s.payments_finalized_at > p_dari", "where s.customer_id = p_cust and s.payments_finalized_at is not null and s.payments_finalized_at > p_dari"),
    _m('M48 struk belum final dihitung Datang', "and s.payments_finalized_at is not null and s.payments_finalized_at > p_dari", "and s.payments_finalized_at > p_dari"),
    _m('M49 invoice belum lunas dihitung Datang', "and i.voided_at is null and i.paid_status = 'Lunas' and coalesce(i.paid_at, i.created_at) > p_dari", "and i.voided_at is null and coalesce(i.paid_at, i.created_at) > p_dari"),
    _m('M50 dokumen sebelum kontak dihitung Datang', "and s.payments_finalized_at > p_dari and s.payments_finalized_at <= p_sampai", "and s.payments_finalized_at <= p_sampai"),
    _m('M51 Ulang: hari yang sama dihitung', "where (x.waktu at time zone 'Asia/Jakarta')::date > (f.waktu at time zone 'Asia/Jakarta')::date)", "where (x.waktu at time zone 'Asia/Jakarta')::date >= (f.waktu at time zone 'Asia/Jakarta')::date)"),
    _m('M52 ringkasan: kasus belum matang dihitung (kontrol)', "count(*) filter (where kk.is_kontrol and kk.matang_dibuat) as kontrol_matang", "count(*) filter (where kk.is_kontrol) as kontrol_matang"),
    _m('M53 naskah: Admin Umum tidak boleh menyunting', "  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);\n  select * into t from public.followup_template where kode = p_kode for update;", "  perform clinic_private.fu_gerbang(array['owner']);\n  select * into t from public.followup_template where kode = p_kode for update;"),
    _m('M54 naskah: Admin pusat boleh menyunting', "  perform clinic_private.fu_gerbang(array['owner', 'admin_umum']);\n  select * into t from public.followup_template where kode = p_kode for update;", "  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  select * into t from public.followup_template where kode = p_kode for update;"),
    _m('M55 naskah tanpa wajib STOP', "if p_teks !~* 'STOP' then raise exception", "if false and p_teks !~* 'STOP' then raise exception"),
    _m('M56 naskah dengan variabel asing diterima', "if not (v_tok = any (v_ok)) then raise exception 'FU_NASKAH: variabel % tidak dikenal. Boleh: %'", "if false and not (v_tok = any (v_ok)) then raise exception 'FU_NASKAH: variabel % tidak dikenal. Boleh: %'"),
    _m('M57 riwayat naskah tidak ditulis', "  insert into public.followup_template_riwayat(kode, versi, teks, aktif, oleh) select kode, versi, teks, aktif, auth.uid() from public.followup_template where kode = p_kode;", "  -- riwayat tidak ditulis"),
    _m('M58 {promo} selalu terisi', "v := replace(v, '{promo}', coalesce(v_promo, ''));", "v := replace(v, '{promo}', coalesce(v_promo, 'DISKON 50 PERSEN'));"),
    _m('M59 spasi ganda tidak dirapikan', "return btrim(regexp_replace(v, ' {2,}', ' ', 'g'));", "return btrim(v);"),
    _m('M60 template halaman lama tanpa gerbang hak', "if auth.uid() is null or not public.marketing_followup_allowed() then", "if auth.uid() is null then"),
    _m('M61 flag rilis diabaikan', "  if not coalesce((select aktif from public.followup_setting where id = 1), false) then\n    raise exception 'FU_NONAKTIF", "  if false and not coalesce((select aktif from public.followup_setting where id = 1), false) then\n    raise exception 'FU_NONAKTIF"),
    _m('M62 gerbang peran dibuang', "if auth.uid() is null or v_level is null or not (v_level = any (p_butuh)) then", "if auth.uid() is null or v_level is null then"),
    _m('M63 cabang pilot tidak diperiksa saat membuat kasus', "if p_cabang is null or not exists (select 1 from public.followup_cabang fc where fc.cabang_id = p_cabang and fc.aktif) then", "if p_cabang is null then"),
    _m('M64 trigger truncate jejak kontak dibuang', "create trigger followup_kontak_tr before truncate on public.followup_kontak for each statement execute function public.fu_guard_jejak();", "-- trigger truncate dibuang"),
    _m('M65 trigger ubah/hapus jejak kontak dibuang', "create trigger followup_kontak_tetap before update or delete on public.followup_kontak for each row execute function public.fu_guard_jejak();", "-- trigger dibuang"),
    _m('M66 kasus bisa dihapus', "if tg_op = 'DELETE' then raise exception using errcode = '42501', message = 'FU_KASUS_TETAP: kasus follow-up tidak bisa dihapus", "if false and tg_op = 'DELETE' then raise exception using errcode = '42501', message = 'FU_KASUS_TETAP: kasus follow-up tidak bisa dihapus"),
    _m('M67 indeks satu kasus terbuka dibuang', "create unique index followup_kasus_satu_terbuka on", "create index followup_kasus_satu_terbuka on"),
    _m('M68 batas C4 14 hari menjadi 15', "('c4_min_hari', 14,", "('c4_min_hari', 15,"),
    _m('M69 batas C1 21 hari menjadi 22', "('c1_min_hari', 21,", "('c1_min_hari', 22,"),
    _m('M70 C4: pembeli hasil impor ikut', "(ps.n = 1 and c.imported_at is null and not exists", "(ps.n = 1 and not exists"),
    _m('M71 C4: pasien klinik ikut', "(ps.n = 1 and c.imported_at is null and not exists (select 1 from kl where kl.customer_id = c.id) and", "(ps.n = 1 and c.imported_at is null and true and"),
    _m('M72 V1: jadwal lama sekali ikut', "and f.tanggal between p_hari - v_lewat and p_hari + 30", "and f.tanggal <= p_hari + 30"),
    _m('M73 V1: jadwal Selesai ikut', "where f.jenis = 'Vaksin' and f.status = 'Menunggu'", "where f.jenis = 'Vaksin' and f.status in ('Menunggu', 'Selesai')"),
    _m('M74 V1 dan V1b: batas 14 hari eksklusif', "case when x.tanggal <= p_hari + 14 then 'V1' else 'V1b' end", "case when x.tanggal < p_hari + 14 then 'V1' else 'V1b' end"),
    _m('M75 G6: minimal nota > bukan >=', "when b.aktif and not b.pernah and b.n_ps >= v_g6 then 'G6'", "when b.aktif and not b.pernah and b.n_ps > v_g6 then 'G6'"),
    _m('M76 flag aktif bawaan HIDUP (install)', "aktif boolean not null default false,                       -- flag rilis", "aktif boolean not null default true,                       -- flag rilis"),
    _m('M77 api_wa_aktif bawaan HIDUP (install)', "api_wa_aktif boolean not null default false,", "api_wa_aktif boolean not null default true,"),
    _m('M78 tabel kasus diberi SELECT untuk authenticated (install)', "revoke all on function public.fu_guard_jejak(), public.fu_guard_izin(), public.fu_guard_kasus() from public, anon, authenticated, service_role;", "revoke all on function public.fu_guard_jejak(), public.fu_guard_izin(), public.fu_guard_kasus() from public, anon, authenticated, service_role;\ngrant select on public.followup_kasus to authenticated;"),
    _m('M79 fungsi internal diberi EXECUTE (install)', "clinic_private.fu_tutup_karena_stop(uuid, uuid), clinic_private.fu_set_izin(uuid, text, text, text) from public, anon, authenticated, service_role;", "clinic_private.fu_tutup_karena_stop(uuid, uuid), clinic_private.fu_set_izin(uuid, text, text, text) from public, anon, service_role;"),
    _m('M80 penolakan api_wa dihapus dari teks (install)', "'FU_API_BELUM_AKTIF', 'pesan', 'Pengiriman WhatsApp belum aktif", "'FU_API_X', 'pesan', 'Pengiriman WhatsApp belum aktif"),
    _m('M81 fungsi publik VOLATILE padahal baca (install)', "returns jsonb language plpgsql stable security definer set search_path = '' as $fn$\nbegin\n  perform admin_online_private.deny_admin_online();\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  return jsonb_build_object(\n    'setelan'", "returns jsonb language plpgsql volatile security definer set search_path = '' as $fn$\nbegin\n  perform admin_online_private.deny_admin_online();\n  perform clinic_private.fu_gerbang(array['owner', 'admin_umum', 'admin_pusat']);\n  return jsonb_build_object(\n    'setelan'"),
    _m('M82 naskah tanpa baris STOP (install)', "Balas STOP bila tidak ingin menerima pesan.', null),\n ('G5'", "Silakan balas bila berminat.', null),\n ('G5'"),
]
# Mutan EKUIVALEN (perilaku tidak berubah, terbukti secara logika; tidak dihitung sebagai 'selamat'):
EKUIVALEN = {
    'M22': 'kondisi `kontrol_persen > 0` berlebih: ((hash % 100) + 100) % 100 selalu >= 0, jadi `< kontrol_persen` sudah salah bila kontrol_persen = 0',
    'M48': 'baris dengan payments_finalized_at NULL tidak pernah lolos `payments_finalized_at > p_dari` (NULL > x = NULL = salah); `is not null` berlebih',
}


def run_mutations(c, a):
    only = set((a.only or '').split(',')) - {''}
    c.clone('tpl_m')
    res, survived = [], []
    text0 = cand_text()
    check('kontrol: kandidat asli lulus suite penuh pada klon (0 gagal)', (lambda r: r[0] == 0 and not r[2] and len(r[1]) >= MIN_ASSERT)((lambda: (c.clone('mut_ctl', 'tpl_m'), c.apply('mut_ctl', DEFPRIV + text0), run_suite(c, 'mut_ctl'))[2])()), '')
    mlist = list(M) + [('M83 STOP bisa dicabut: fungsi DAN trigger dibuang', "  if v_lama = 'stop' then raise exception 'FU_STOP_PERMANEN", "  if false and v_lama = 'stop' then raise exception 'FU_STOP_PERMANEN", 1)]
    for name, old, new, cnt in mlist:
        if only and name.split()[0] not in only: continue
        n = text0.count(old)
        if n != cnt: check('%s: jangkar muncul %d kali (diharapkan %d)' % (name, n, cnt), False, old[:80]); continue
        mutated = text0.replace(old, new)
        if name.startswith('M83'):
            if True:
                a2 = "if tg_op = 'UPDATE' and old.status = 'stop' and new.status is distinct from 'stop' then"
                assert mutated.count(a2) == 1
                mutated = mutated.replace(a2, "if false and tg_op = 'UPDATE' and old.status = 'stop' and new.status is distinct from 'stop' then")
        db = 'mut_' + name.split()[0].lower()
        c.clone(db, 'tpl_m')
        try: c.apply(db, DEFPRIV + mutated); how = None
        except RuntimeError as ex: how = ('install', str(ex)[-160:])
        if how:
            res.append((name, 'install')); check('%s: dibunuh saat PASANG (pemeriksaan pemasangan)' % name, True, how[1]); c.raw('drop database if exists %s with (force)' % db); continue
        rc, passes, fails, why = run_suite(c, db)
        c.raw('drop database if exists %s with (force)' % db)
        if fails: res.append((name, 'asersi')); check('%s: dibunuh oleh %d asersi (%s)' % (name, len(fails), fails[0].split('\t')[1][:40]), True, '')
        elif rc != 0: res.append((name, 'galat')); check('%s: suite BERHENTI dengan galat (perilaku fungsi rusak): %s' % (name, why[:120]), True, why)
        elif name.split()[0] in EKUIVALEN: res.append((name, 'ekuivalen')); check('%s: EKUIVALEN (perilaku identik; %s)' % (name, EKUIVALEN[name.split()[0]][:90]), True, '')
        else: survived.append(name); res.append((name, 'SELAMAT')); check('%s: SELAMAT (tidak ada asersi yang gagal)' % name, False, '')
    return res, survived


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--digest', action='store_true'); ap.add_argument('--rollback', action='store_true'); ap.add_argument('--perf', action='store_true')
    ap.add_argument('--mutations', action='store_true'); ap.add_argument('--only'); ap.add_argument('--attach')
    a = ap.parse_args()
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
        elif a.rollback: run_rollback(c, a)
        elif a.perf: run_perf(c, a)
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
