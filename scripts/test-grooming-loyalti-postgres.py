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
        rc, out, err = self.raw(text if text is not None else SUITE.read_text(), name)
        passes = [l.split('\t', 1)[1] for l in out.splitlines() if l.startswith('PASS\t')]
        fails = [l for l in out.splitlines() if l.startswith('FAIL\t')]
        why = ''
        if rc:
            errs = [l for l in err.splitlines() if l.startswith('ERROR')]
            why = (errs[0] if errs else (err.strip().splitlines()[-1] if err.strip() else 'error'))[:400]
        return rc == 0 and not fails, passes, fails, why


def cand_text(): return (MIGRATIONS / CAND).read_text()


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
MIN_ASSERT = 150
MIN_E2E = 15
NEW_TABLES = "('loyalti_grooming_setting','loyalti_grooming_event','loyalti_grooming_audit')"


def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    ok, passes, fails, why = c.suite('cand')
    check('GREEN suite grooming loyalti pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok2, passes2, fails2, why2 = c.suite('cand', E2E.read_text())
    check('GREEN e2e (posting klinik nyata sebagai STAFF): %d lulus, %d gagal' % (len(passes2), len(fails2)), ok2 and len(passes2) >= MIN_E2E, why2 or '; '.join(fails2[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (tidak diam-diam terpasang ulang)', twice)
    for sig in ('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)', 'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)', 'public.guard_sale_manual_discount()'):
        c.clone('drift')
        c.raw("do $d$ declare d text; begin select pg_get_functiondef('%s'::regprocedure) into d; execute replace(d, 'declare ', 'declare  '); end $d$;" % sig, 'drift')
        try: c.apply('drift', cand_text()); why = 'terpasang (SALAH)'
        except RuntimeError as e: why = str(e)
        check('DRIFT: %s berubah di hosted -> migrasi GAGAL tertutup (LG_JANGKAR, md5)' % sig.split('(')[0], 'LG_JANGKAR' in why and 'md5' in why, why[:200])
    rc, out, err = c.raw("select (select count(*) from public.loyalti_grooming_event)||' '||(select count(*) from public.loyalti_grooming_audit)||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select enabled::text from public.promo_release_flags where flag='loyalti_grooming')", 'cand')
    check('pemasangan meninggalkan tabel data KOSONG, 1 baris pengaturan, flag MATI (suite di-rollback)', out.strip() == '0 0 1 false', out)


def run_baseline(c, a):
    c.clone('base')
    ok, passes, fails, why = c.suite('base')
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d)' % len(passes), (not ok) and len(passes) == 0, why)
    rc, out, err = c.raw("select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'loyalti\\_%' escape '\\'", 'base')
    check('BASELINE: tidak ada tabel loyalti_* pada rantai tanpa kandidat', out.strip() == '0', out)


DIGEST = r"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' and p.proname not like 'loyalti\_grooming%' and p.proname not like 'guard\_loyalti%' and p.proname not like 'lg\_%'
         and p.proname not in ('discount_explained_cap', 'assert_manual_discount', 'guard_sale_manual_discount')),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal and tg.tgrelid::regclass::text not like '%loyalti\_grooming%'),
c as (select table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema='public' and table_name not like 'loyalti\_grooming%'),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text not like '%loyalti\_grooming%' and conname <> 'promo_release_flags_flag_check'),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy where polrelid::regclass::text not like '%loyalti\_grooming%'),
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
    check('DIGEST fungsi, trigger, kolom, constraint, policy, index di luar objek baru (dan di luar discount_explained_cap + 1 constraint flag) identik (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 1000, '')
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data lama tidak berubah (jurnal, pengeluaran, pelanggan, profil, invoice, struk, promo, flag lain): %s | %s' % (ro[1].strip()[:60], rn[1].strip()[:60]), ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2])
    # discount_explained_cap: satu-satunya fungsi lama yang berubah, dan selisihnya HANYA dua baris tambalan
    rc, od, e1 = c.raw("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)", 'old')
    rc, nd, e2 = c.raw("select pg_get_functiondef('clinic_private.discount_explained_cap(uuid,uuid,text,text,numeric,numeric,jsonb,text)'::regprocedure)", 'new')
    ol = od.splitlines(); nl = [(' STABLE SECURITY DEFINER' if l == ' SECURITY DEFINER' else l) for l in nd.splitlines() if 'LOYALTI_GROOMING' not in l and 'lg_cap' not in l]
    check('discount_explained_cap: setelah membuang 2 baris tambalan loyalti dan mengembalikan STABLE, definisi IDENTIK dengan sebelum (%d vs %d baris)' % (len(ol), len(nl)), ol == nl and len(nd.splitlines()) == len(od.splitlines()) + 2, '')
    ADD = {'clinic_private.assert_manual_discount(uuid,uuid,jsonb,jsonb)': (""",'lg_booked',case when x.value->>'promo_discount' ~ '^[0-9]+(\\.[0-9]+)?$' then (x.value->>'promo_discount')::numeric else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */""", """) /* PROMO_PAKET_GRATIS */"""),
           'public.guard_sale_manual_discount()': ("""else null end,\n         'lg_booked',case when l.promo_id is null and l.promo_claim_id is null and not coalesce(l.quantity_pool_claim,false) and coalesce(l.item_discount_value,0)=0 then least(coalesce(l.promo_discount,0),l.qty*l.harga) else 0 end)),'[]'::jsonb),count(*) /* LG_BOOKED */""", """else null end)),'[]'::jsonb),count(*)""")}
    for sig, (ins, orig) in ADD.items():
        rc, od, e1 = c.raw("select pg_get_functiondef('%s'::regprocedure)" % sig, 'old'); rc, nd, e2 = c.raw("select pg_get_functiondef('%s'::regprocedure)" % sig, 'new')
        check('%s: setelah membuang SATU sisipan lg_booked, definisi IDENTIK dengan sebelum (hanya satu jangkar berubah)' % sig.split('(')[0], nd.count(ins) == 1 and nd.replace(ins, orig) == od, 'sisipan %d, identik %s' % (nd.count(ins), nd.replace(ins, orig) == od))
    rc, out, err = c.raw("select (select count(*) from public.promo_release_flags where flag='loyalti_grooming')||' '||(select count(*) from public.loyalti_grooming_setting)||' '||(select count(*) from public.loyalti_grooming_event)", 'new')
    check('satu-satunya baris data baru: 1 flag (MATI) + 1 pengaturan; buku besar kosong', out.strip() == '1 1 0', out)


# ------------------------------------------------------------------------------------------------ mutations
# (nama, lama, baru, jumlah kemunculan). Jangkar harus muncul PERSIS sejumlah itu. Mutan yang membuang token pemeriksaan-pasang mati saat PASANG ('install').
M = [
    ('M01 kartu: kedaluwarsa di loop memakai >=', 'e.tanggal > pool[1] + st.kedaluwarsa_hari', 'e.tanggal >= pool[1] + st.kedaluwarsa_hari', 1),
    ('M02 kartu: kedaluwarsa akhir memakai >=', 'p_on > pool[1] + st.kedaluwarsa_hari', 'p_on >= pool[1] + st.kedaluwarsa_hari', 1),
    ('M03 kartu: gratis memakai N stempel', 'n := st.ambang - 1;', 'n := st.ambang;', 1),
    ('M04 kartu: kartu hangus di loop dibuang', "if cardinality(pool) > 0 and e.tanggal > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;", 'null;', 1),
    ('M05 kartu: kartu hangus akhir dibuang', "if cardinality(pool) > 0 and p_on > pool[1] + st.kedaluwarsa_hari then pool := '{}'; end if;", 'null;', 1),
    ('M06 kartu: gratis lebih dulu dari stempel pada dokumen sama', "order by x.waktu, (x.jenis = 'gratis'), x.id", "order by x.waktu, (x.jenis <> 'gratis'), x.id", 1),
    ('M07 sah: invoice batal tetap dihitung', "i.voided_at is null and i.paid_status = 'Lunas'\n          and not exists (select 1 from public.clinic_refund_items", "i.paid_status = 'Lunas'\n          and not exists (select 1 from public.clinic_refund_items", 1),
    ('M08 sah: invoice tidak lunas dihitung', "i.voided_at is null and i.paid_status = 'Lunas'\n          and not exists (select 1 from public.clinic_refund_items", 'i.voided_at is null\n          and not exists (select 1 from public.clinic_refund_items', 1),
    ('M09 sah: refund baris klinik diabaikan', 'and not exists (select 1 from public.clinic_refund_items ri where ri.invoice_item_id = e.baris_id))', 'and true)', 1),
    ('M10 sah: struk petshop batal dihitung', 's.voided_at is null and s.payments_finalized_at is not null\n          and not exists (select 1 from public.sales_return_items', 's.payments_finalized_at is not null\n          and not exists (select 1 from public.sales_return_items', 1),
    ('M11 sah: struk petshop belum final dihitung', 's.voided_at is null and s.payments_finalized_at is not null\n          and not exists (select 1 from public.sales_return_items', 's.voided_at is null\n          and not exists (select 1 from public.sales_return_items', 1),
    ('M12 sah: retur petshop diabaikan', 'and not exists (select 1 from public.sales_return_items r join public.sales_returns sr on sr.id = r.return_id\n                          where r.source_line_id = e.baris_id and sr.voided_at is null))', 'and true)', 1),
    ('M13 sah: retur yang dibatalkan tetap mengurangi', 'where r.source_line_id = e.baris_id and sr.voided_at is null', 'where r.source_line_id = e.baris_id', 1),
    ('M14 sah: pembatalan impor diabaikan', 'select e.batal_at is null and case e.sumber', 'select true and case e.sumber', 1),
    ('M15 events: tanggal mulai program diabaikan', "(e.sumber = 'impor' or e.tanggal >= (select s.tanggal_mulai", '(true or e.tanggal >= (select s.tanggal_mulai', 1),
    ('M16 events: batas waktu sebelum dokumen dibuang', '(p_sebelum is null or e.waktu <= p_sebelum)', 'true', 1),
    ('M18 core: item gratis tidak disaring', 'where x.item_id = any (st.item_gratis) and x.diskon <= 0.005 and x.price > 0', 'where x.diskon <= 0.005 and x.price > 0', 2),
    ('M19 core: diskon lain tidak menghalangi gratis', 'and x.diskon <= 0.005 and x.price > 0 order by x.price, x.ord limit v_k', 'and x.price > 0 order by x.price, x.ord limit v_k', 1),
    ('M20 core: jatah memakai ambang-1', 'v_f := (v_s + v_m) / st.ambang;', 'v_f := (v_s + v_m) / (st.ambang - 1);', 1),
    ('M21 core: gratis pada baris TERMAHAL', 'order by x.price, x.ord limit v_k', 'order by x.price desc, x.ord limit v_k', 1),
    ('M22 core: periode tidak dihitung diabaikan', "if v_periode then\n    v_l := '[]'::jsonb;", "if false then\n    v_l := '[]'::jsonb;", 1),
    ('M23 core: promo dikecualikan diabaikan', 'where pi.value::uuid = any (st.promo_kecuali));\n  end if;\n  select coalesce(sum(x.qty), 0)', 'where false);\n  end if;\n  select coalesce(sum(x.qty), 0)', 1),
    ('M24 core: item dihitung tidak disaring', "where nullif(t.val ->> 'item_id', '')::uuid = any (st.item_hitung)", 'where true', 1),
    ('M25 core: baris net 0 tetap dihitung', "- coalesce(nullif(t.val ->> 'diskon', '')::numeric, 0) > 0.005\n       and (coalesce(", "- coalesce(nullif(t.val ->> 'diskon', '')::numeric, 0) > -1\n       and (coalesce(", 1),
    ('M26 core: pesanan tertunda tidak mengurangi jatah', 'v_f := greatest(0, v_f - v_pend);', 'null;', 1),
    ('M27 core: CS KAMO PUSAT dihitung', "or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  select k.stempel, k.mulai into v_s, v_mulai", "then return jsonb_build_object('aktif', false); end if;\n  select * into st from public.loyalti_grooming_setting where id = 1;\n  select k.stempel, k.mulai into v_s, v_mulai", 1),
    ('M28 sinkron: CS KAMO PUSAT disinkron', 'if p_customer is null or p_customer = clinic_private.lg_tamp() or not clinic_private.lg_aktif() then return 0; end if;', 'if p_customer is null or not clinic_private.lg_aktif() then return 0; end if;', 1),
    ('M29 status: CS KAMO PUSAT punya kartu', "if not clinic_private.lg_aktif() or p_customer is null or p_customer = clinic_private.lg_tamp() then return jsonb_build_object('aktif', false); end if;\n  -- m2 (review 2)", "if not clinic_private.lg_aktif() or p_customer is null then return jsonb_build_object('aktif', false); end if;\n  -- m2 (review 2)", 1),
    ('M30 proses: klaim tidak ikut mengisi slot (iterasi)', 'g2 := least((v_s0 + v_nst + g) / st.ambang, v_ncl);', 'g2 := least((v_s0 + v_nst) / st.ambang, v_ncl);', 1),
    ('M31 proses: bukti promo lain diabaikan', " and not (l.value ->> 'bukti')::boolean", '', 2),
    ('M32 proses: promo dikecualikan tetap stempel', "when v_periode then 'abaikan' when (l.value ->> 'kecuali')::boolean then 'abaikan'\n", "when v_periode then 'abaikan'\n", 1),
    ('M33 proses: periode tetap stempel', "case when v_periode then 'abaikan' when", "case when false then 'abaikan' when", 1),
    ('M34 proses: baris net>0 tidak jadi stempel', "when (l.value ->> 'net')::numeric > 0.005 then case when (l.value ->> 'net')::numeric / greatest(coalesce((l.value ->> 'qty')::numeric, 1), 1) >= st.nilai_min_stempel then 'stempel' else 'abaikan' end\n                 when (l.value ->> 'item')", "when false then 'stempel'\n                 when (l.value ->> 'item')", 1),
    ('M35 proses: nilai gratis tidak dicatat', "case when t.kelas = 'klaim' and t.rn <= g then t.harga else 0 end", '0', 1),
    ('M36 proses: klaim lebih dari jatah tetap gratis', "when t.kelas = 'klaim' and t.rn <= g then 'gratis'", "when t.kelas = 'klaim' then 'gratis'", 1),
    ('M37 sinkron: invoice tidak lunas disinkron', "where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'\n       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists", "where v.customer_id = p_customer and i.voided_at is null\n       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists", 1),
    ('M38 sinkron: tanggal mulai klinik diabaikan', "where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'\n       and (coalesce(i.paid_at, i.created_at) at time zone 'Asia/Jakarta')::date >= st.tanggal_mulai\n       and exists", "where v.customer_id = p_customer and i.voided_at is null and i.paid_status = 'Lunas'\n       and exists", 1),
    ('M39 cap: batas golongan ikut ditambah', "if p_part<>''category'' and p_customer is not null then", 'if p_customer is not null then', 1),
    ('M40 cap: penjaga tidak menyinkron', "  perform clinic_private.lg_sinkron(p_customer);\n  v_plan := clinic_private.lg_rencana_core", "  v_plan := clinic_private.lg_rencana_core", 1),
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
    ('M52 laporan: event tidak sah ikut dijumlah', "where e.tanggal between p_dari and p_sampai and clinic_private.lg_sah(e)\n       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)\n     group by 1, 2) r;", "where e.tanggal between p_dari and p_sampai\n       and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)\n     group by 1, 2) r;", 1),
    ('M53 laporan: batas cabang dibuang', "and (p_cabang is null or e.branch_id = p_cabang) and (case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)\n     group by 1, 2) r;", "and (p_cabang is null or e.branch_id = p_cabang)\n     group by 1, 2) r;", 1),
    ('M54 jejak: event boleh dihapus', "if tg_op = 'DELETE' then\n    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';\n  end if;", "if false then\n    raise exception 'LG_JEJAK: buku besar grooming loyalti tidak dapat dihapus; batalkan barisnya.' using errcode = '42501';\n  end if;", 1),
    ('M55 jejak: isi event boleh diubah', "if (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from", "if false and (to_jsonb(new) - 'batal_at' - 'batal_oleh' - 'batal_alasan') is distinct from", 1),
    ('M56 jejak: audit boleh diubah', "raise exception 'LG_JEJAK: riwayat pengaturan grooming loyalti tidak dapat diubah atau dihapus.' using errcode = '42501';", 'return new;', 1),
    ('M57 pasang: flag bawaan HIDUP (install)', "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', false);", "insert into public.promo_release_flags(flag, enabled) values ('loyalti_grooming', true);", 1),
    ('M58 pasang: klien boleh baca tabel (install)', 'revoke all on public.loyalti_grooming_setting, public.loyalti_grooming_event, public.loyalti_grooming_audit from public, anon, authenticated, service_role;', 'revoke all on public.loyalti_grooming_setting, public.loyalti_grooming_event, public.loyalti_grooming_audit from public, anon, service_role;', 1),
    ('M59 pasang: fungsi internal terbuka lewat PUBLIC (install)', 'clinic_private.lg_proses_dok(text, uuid, uuid, uuid, uuid, timestamptz), clinic_private.lg_sinkron(uuid) from public, anon, authenticated, service_role;', 'clinic_private.lg_proses_dok(text, uuid, uuid, uuid, uuid, timestamptz), clinic_private.lg_sinkron(uuid) from anon, authenticated, service_role;', 1),
    ('M60 pasang: anon boleh simpan (install)', 'public.loyalti_grooming_info(), public.loyalti_grooming_sinkron_massal(integer) from public, anon, service_role;', 'public.loyalti_grooming_info(), public.loyalti_grooming_sinkron_massal(integer) from public, service_role;', 1),
    ('M61 cap: kredit tanpa syarat gratis PENUH (sebagian ikut dikredit)', "b.booked >= b.nilai - 0.005", "b.booked > 0.005", 1),
    ('M62 cap: kredit tanpa mengurangi yang sudah dibenarkan promo master (hitung ganda)', "least((g.value ->> 'nilai')::numeric, b.nilai) - b.dasar)", "least((g.value ->> 'nilai')::numeric, b.nilai))", 1),
    ('M90 cap: kredit memakai nilai rencana penuh walau baris pecahan (qty 0,5)', "least((g.value ->> 'nilai')::numeric, b.nilai) - b.dasar)", "(g.value ->> 'nilai')::numeric - b.dasar)", 1),
    ('M63 cap: kredit tidak terikat pada BARIS rencana (join sembarang)', "on b.ord::text = g.value ->> 'ref';", "on true;", 1),
    ('M64 klinik: lg_booked selalu 0 (baris gratis sah ditolak)', "then (x.value->>'promo_discount')::numeric else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */", "then (x.value->>'promo_discount')::numeric else 0 end*0) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */", 1),
    ('M65 klinik: lg_booked selalu penuh (diskon header-saja lolos)', r"""case when x.value->>'promo_discount' ~ '^[0-9]+(\.[0-9]+)?$' then (x.value->>'promo_discount')::numeric else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */""", "case when true then 1000000000 else 0 end) /* PROMO_PAKET_GRATIS */ /* LG_BOOKED */", 1),
    ('M66 petshop: lg_booked selalu 0 (baris gratis sah ditolak)', "least(coalesce(l.promo_discount,0),l.qty*l.harga) else 0 end)),'[]'::jsonb),count(*) /* LG_BOOKED */", "0 else 0 end)),'[]'::jsonb),count(*) /* LG_BOOKED */", 1),
    ('M67 petshop: baris dengan promo_id ikut mengkredit', "case when l.promo_id is null and l.promo_claim_id is null", "case when l.promo_claim_id is null", 1),
    ('M68 petshop: baris dengan diskon bawaan barang ikut mengkredit', "and not coalesce(l.quantity_pool_claim,false) and coalesce(l.item_discount_value,0)=0 then least", "and not coalesce(l.quantity_pool_claim,false) then least", 1),
    ('M69 petshop: baris klaim promo ikut mengkredit', "case when l.promo_id is null and l.promo_claim_id is null and", "case when l.promo_id is null and", 1),
    ('M70 petshop: baris klaim kuantitas ikut mengkredit', "and not coalesce(l.quantity_pool_claim,false) and coalesce(l.item_discount_value,0)=0 then least", "and coalesce(l.item_discount_value,0)=0 then least", 1),
    ('M71 proses: bukti promo master dibuang (hanya catatan terlambat)', "or (coalesce(ii.promo_discount, 0) > 0.005 and clinic_private.lg_promo_cap(p_branch, ii.item_id, ii.qty, ii.harga, v_tgl) >= ii.promo_discount - 0.005),", ",", 1),
    ('M72 proses: pengecualian promo dari master dibuang', "\n                 or (coalesce(ii.promo_discount, 0) > 0.005 and cardinality(st.promo_kecuali) > 0\n                     and clinic_private.lg_promo_cap(p_branch, ii.item_id, ii.qty, ii.harga, v_tgl, st.promo_kecuali) >= ii.promo_discount - 0.005)", "", 1),
    ('M73 proses: pengecualian master memakai SEMUA promo (bukan daftar)', "ii.harga, v_tgl, st.promo_kecuali) >= ii.promo_discount - 0.005)", "ii.harga, v_tgl) >= ii.promo_discount - 0.005)", 1),
    ('M74 proses: nilai minimum per stempel diabaikan', "then case when (l.value ->> 'net')::numeric / greatest(coalesce((l.value ->> 'qty')::numeric, 1), 1) >= st.nilai_min_stempel then 'stempel' else 'abaikan' end", "then 'stempel'", 1),
    ('M75 rencana: nilai minimum per stempel diabaikan', "/ greatest(coalesce(nullif(t.val ->> 'qty', '')::numeric, 1), 1) >= st.nilai_min_stempel", "/ greatest(coalesce(nullif(t.val ->> 'qty', '')::numeric, 1), 1) >= 0", 1),
    ('M76 rencana: pesanan tertunda tidak pernah kedaluwarsa', "\n     and i.created_at > now() - make_interval(hours => clinic_private.lg_tertunda_jam());", ";", 1),
    ('M77 status: riwayat penuh untuk semua peran', "v_penuh := clinic_private.lg_peran() in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE');", "v_penuh := true;", 1),
    ('M78 status: baris tanpa cabang (impor) tampil untuk kasir', "where v_penuh or (x.branch_id is not null and public.user_can_access_branch(x.branch_id))", "where v_penuh or (x.branch_id is null or public.user_can_access_branch(x.branch_id))", 1),
    ('M79 laporan: baris tanpa cabang tampil untuk semua', "(case when e.branch_id is null then v_semua else public.user_can_access_branch(e.branch_id) end)", "(case when e.branch_id is null then true else public.user_can_access_branch(e.branch_id) end)", 2),
    ('M80 laporan: VOLATILE (boleh menulis)', "language plpgsql stable security definer set search_path = '' as $$\ndeclare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;", "language plpgsql volatile security definer set search_path = '' as $$\ndeclare v_role text; v_per jsonb; v_det jsonb; v_belum integer := 0; v_semua boolean;", 1),
    ('M81 sinkron massal: peran tidak dibatasi', "if auth.uid() is null or v_role is null or v_role not in ('OWNER', 'ADMIN', 'ADMIN_UMUM', 'FINANCE') then raise exception 'LG_AKSES: sinkron", "if auth.uid() is null or v_role is null then raise exception 'LG_AKSES: sinkron", 1),
    ('M82 sinkron massal: batas per panggilan tidak divalidasi', "if p_maks is null or p_maks < 1 or p_maks > 500 then", "if false then", 1),
    ('M83 simpan: nilai minimum tidak divalidasi', "if v_min is null or v_min < 0 or v_min > 100000000 then", "if false then", 1),
    ('M84 tambalan: gerbang md5 assert_manual_discount salah (install)', "md5_exp := '8dd8be70cb0755c30c49453746b57f16';", "md5_exp := '8dd8be70cb0755c30c49453746b57f17';", 1),
    ('M85 cap: kunci pemilik tidak diambil lebih dulu', "  perform pg_advisory_xact_lock(hashtextextended('lg:' || p_customer::text, 0));\n  perform clinic_private.lg_sinkron(p_customer);\n  v_plan", "  perform clinic_private.lg_sinkron(p_customer);\n  v_plan", 1),
    ('M86 sinkron massal: tanpa batas jumlah pemilik', "order by 1 limit p_maks loop", "order by 1 loop", 1),
    ('M87 semua cabang: peran apa pun dianggap akses semua cabang', "select coalesce((select p.role = 'OWNER' or coalesce(c.all_branches,", "select coalesce((select true or p.role = 'OWNER' or coalesce(c.all_branches,", 1),
    ('M88 tambalan: gerbang md5 guard_sale_manual_discount salah (install)', "md5_exp := '6f8a924cc2f885a4104449faa914858c';", "md5_exp := '6f8a924cc2f885a4104449faa914858d';", 1),
    ('M89 tambalan: gerbang md5 discount_explained_cap salah (install)', "md5_exp := '6bc5c6658bf61edc485052f1d4dd4ecd';", "md5_exp := '6bc5c6658bf61edc485052f1d4dd4ece';", 1),
]


# Mutan setara (tidak mengubah hasil yang dapat diamati): dicatat dengan alasan, bukan disembunyikan.
EQUIVALENT = {
    'M69': "baris klaim promo (promo_claim_id) membawa 'claim' = promo_discount penuh; lg_cap mengurangi dasar=claim dari nilai baris sehingga kredit selalu 0: syarat promo_claim_id di lg_booked hanya pertahanan berlapis",
    'M70': "baris klaim kuantitas (quantity_pool_claim) juga membawa 'claim' penuh (least(promo_discount, qty*harga)); kredit tetap 0 karena dasar=claim: syarat di lg_booked redundan",
    'M85': "lg_sinkron mengambil kunci per pemilik yang SAMA (hashtextextended('lg:'||pemilik)) sebagai pernyataan berikutnya dalam transaksi yang sama; tidak ada baca/tulis buku besar di antaranya, jadi urutan kunci tidak berubah",
    'M39': "bagian 'category' mengembalikan v_cat saja; v_promo tidak dipakai di cabang itu, jadi `p_part<>category` hanya menghemat sinkron/kunci",
}


def run_mutations(c, a):
    only = set(a.only.split(',')) if a.only else None
    base = cand_text(); c.clone('mtpl'); c.clone('ctrl'); c.apply('ctrl', base)
    ok, passes, fails, why = c.suite('ctrl')
    check('KONTROL (tanpa mutasi) 0 gagal, %d lulus' % len(passes), ok and len(passes) >= MIN_ASSERT, why or '; '.join(fails[:3]))
    ok, p2, fails, why = c.suite('ctrl', E2E.read_text())
    check('KONTROL e2e 0 gagal, %d lulus' % len(p2), ok and len(p2) >= MIN_E2E, why or '; '.join(fails[:3]))
    killed, survived, detail = 0, [], []
    for name, old, new, count in M:
        if only and name.split()[0] not in only: continue
        if base.count(old) != count:
            check('%s: jangkar muncul %d kali (seharusnya %d)' % (name, base.count(old), count), False); survived.append(name); continue
        text = base.replace(old, new)
        c.clone('mv')
        how = None
        try:
            c.apply('mv', text)
        except RuntimeError as e:
            how = 'gagal terpasang (pemeriksaan pasang): ' + str(e)[:90].replace('\n', ' ')
        if how is None:
            ok, passes, fails, why = c.suite('mv')
            if not ok: how = 'suite: %d gagal %s' % (len(fails), (fails[0].split('\t')[1][:70] if fails else why[:70]))
            else:
                ok, passes, fails, why = c.suite('mv', E2E.read_text())
                if not ok: how = 'e2e: %d gagal %s' % (len(fails), (fails[0].split('\t')[1][:70] if fails else why[:70]))
        if how:
            killed += 1; detail.append((name, how)); print('KILLED', name, '|', how, flush=True)
        else:
            survived.append(name); print('SURVIVED', name, flush=True)
    nyata = [n for n in survived if n.split()[0] not in EQUIVALENT]
    for n in survived:
        if n.split()[0] in EQUIVALENT: print('SETARA', n, '|', EQUIVALENT[n.split()[0]], flush=True)
    check('MUTAN: %d dibunuh dari %d, selamat nyata: %s, setara (dibuktikan): %s' % (killed, killed + len(survived), nyata, [n.split()[0] for n in survived if n.split()[0] in EQUIVALENT]), not nyata and killed >= 25, '')
    return detail, survived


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
    ap.add_argument('--digest', action='store_true'); ap.add_argument('--only'); ap.add_argument('--attach', action='store_true'); ap.add_argument('--serve', action='store_true')
    a = ap.parse_args()
    if a.serve: return run_serve(a)
    extra = {}
    def go(c):
        if a.baseline: run_baseline(c, a)
        elif a.digest: run_digest(c, a)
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
