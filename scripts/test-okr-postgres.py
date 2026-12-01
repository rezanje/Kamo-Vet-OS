#!/usr/bin/env python3
"""OKR (migrasi *_okr_modul.sql). Native throwaway PostgreSQL only; never accepts a database URL.

  python3 -I scripts/test-okr-postgres.py --pg-bin DIR [--json out.json] [--baseline | --mutations [--only M01,M02] | --digest] [--attach]
  (default)   rantai (semua migrasi KECUALI kandidat) + kandidat: suite supabase/tests/okr_modul.sql (>= 120 asersi) harus 0 gagal; pemasangan kedua gagal tertutup.
  --baseline  rantai TANPA kandidat: suite harus GAGAL tanpa satu pun asersi lulus (RED) dan tidak ada objek okr_*.
  --digest    'nothing else changed': md5 fungsi (+ACL), trigger, kolom, constraint, policy, index di luar objek baru identik sebelum/sesudah kandidat;
              baris data lama tidak berubah selain 2 baris katalog aksi Akses Grup.
  --mutations tiap mutan teks migrasi pada klon harus dibunuh oleh suite (atau gagal terpasang karena pemeriksaan pemasangan).
  --attach    pakai klaster dev yang sudah berjalan (scratch/okr_root.txt, database 'postgres' = rantai tanpa kandidat) alih-alih membangun rantai baru.
Heavy: bungkus dengan `flock /opt/data/kamo-heavy-test.lock` (kecuali --attach).
"""
from pathlib import Path
import argparse, fcntl, importlib.util, json, os, re, subprocess, sys, tempfile, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = ROOT / 'supabase/migrations'
CAND = sorted(p.name for p in MIGRATIONS.glob('*_okr_modul.sql'))[0]
SUITE = ROOT / 'supabase/tests/okr_modul.sql'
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
        root = Path((SCRATCH / 'okr_root.txt').read_text().strip())
        return fn(Cluster(root, str(Path(a.pg_bin) / 'psql')))
    fixture, NativePostgres, Hook, tracked = build_chain()
    lock = open('/opt/data/kamo-heavy-test.lock', 'w'); fcntl.flock(lock, fcntl.LOCK_EX)
    try:
        with NativePostgres(a.pg_bin) as db:
            tmp = Path(tempfile.mkdtemp(prefix='okrchain.', dir=str(SCRATCH)))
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
def run_green(c, a):
    c.clone('cand'); c.apply('cand', cand_text())
    ok, passes, fails, why = c.suite('cand')
    check('GREEN suite OKR pada kandidat (%d asersi lulus, %d gagal)' % (len(passes), len(fails)), ok and len(passes) >= 120, why or '; '.join(fails[:3]))
    try: c.apply('cand', cand_text()); twice = False
    except RuntimeError: twice = True
    check('pemasangan kedua gagal tertutup (tidak diam-diam terpasang ulang)', twice)
    rc, out, err = c.raw("select count(*) from public.okr_objective union all select count(*) from public.okr_key_result union all select count(*) from public.okr_tugas union all select count(*) from public.okr_snapshot union all select count(*) from public.okr_riwayat", 'cand')
    check('pemasangan membuat tabel OKR KOSONG (suite berjalan dalam transaksi yang di-rollback)', out.split() == ['0'] * 5, out)


def run_baseline(c, a):
    c.clone('base')
    ok, passes, fails, why = c.suite('base')
    check('RED baseline: suite gagal tanpa kandidat dan tidak ada asersi lulus (lulus: %d)' % len(passes), (not ok) and len(passes) == 0, why)
    rc, out, err = c.raw("select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'okr\\_%' escape '\\'", 'base')
    check('BASELINE: tidak ada tabel okr_* pada rantai tanpa kandidat', out.strip() == '0', out)


DIGEST = r"""
with f as (select p.oid::regprocedure::text k, md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')) h from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname in ('public','clinic_private','admin_online_private','role_settings_private') and p.prokind='f' and p.proname not like 'okr\_%' and p.proname not like 'guard\_okr%'),
t as (select tg.tgrelid::regclass::text||'.'||tg.tgname k, md5(pg_get_triggerdef(tg.oid)) h from pg_trigger tg where not tg.tgisinternal and tg.tgrelid::regclass::text not like 'okr\_%' and tg.tgrelid::regclass::text not like 'public.okr\_%'),
c as (select table_name||'.'||column_name k, md5(data_type||is_nullable||coalesce(column_default,'')) h from information_schema.columns where table_schema='public' and table_name not like 'okr\_%'),
k as (select conrelid::regclass::text||'.'||conname k, md5(pg_get_constraintdef(oid)) h from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text not like 'okr\_%'),
po as (select polrelid::regclass::text||'.'||polname k, md5(coalesce(pg_get_expr(polqual,polrelid),'')||coalesce(pg_get_expr(polwithcheck,polrelid),'')||polcmd::text||polpermissive::text) h from pg_policy where polrelid::regclass::text not like 'okr\_%'),
ix as (select schemaname||'.'||indexname k, md5(indexdef) h from pg_indexes where schemaname='public' and tablename not like 'okr\_%'),
a as (select 'F'||k k,h from f union all select 'T'||k,h from t union all select 'C'||k,h from c union all select 'K'||k,h from k union all select 'P'||k,h from po union all select 'I'||k,h from ix)
select count(*)||' '||md5(string_agg(k||h,',' order by k)) from a;
"""
ROWS = ("select (select count(*) from public.journal_entries)||' '||(select count(*) from public.expenses)||' '||(select count(*) from public.customers)||' '||(select count(*) from public.profiles)"
        "||' '||(select count(*) from role_settings_private.action_policies)||' '||(select md5(string_agg(id||enforced::text, ',' order by id)) from role_settings_private.action_catalog where id not like 'okr.%')")


def run_digest(c, a):
    c.clone('old'); c.clone('new')
    # Hosted: tabel baru dari migrasi lain sudah dipagari saat mereka dipasang (langkah fence_all/guard_all). Rantai native belum, jadi pagari dulu di kedua klon
    # agar digest hanya mengukur apa yang DIUBAH migrasi OKR (migrasi ini sendiri memanggil guard_all/fence_all di akhir).
    for nm in ('old', 'new'): c.raw('select admin_online_private.guard_all(); select admin_online_private.fence_all();', nm)
    c.apply('new', cand_text())
    ro = c.raw(DIGEST, 'old'); rn = c.raw(DIGEST, 'new')
    o = ro[1].strip() or '0 ERR'; n = rn[1].strip() or '0 ERR'
    if o == '0 ERR' or n == '0 ERR': print('DIGEST SQL error:', (ro[2] or rn[2])[:400], flush=True)
    check('DIGEST fungsi, trigger, kolom, constraint, policy, index di luar objek OKR identik sebelum dan sesudah (%s | %s)' % (o, n), o == n and int(o.split()[0]) > 1000, '')
    ro = c.raw(ROWS, 'old'); rn = c.raw(ROWS, 'new')
    check('DIGEST baris data lama tidak berubah (jurnal, pengeluaran, pelanggan, profil, kebijakan, katalog aksi lain): %s | %s' % (ro[1].strip()[:60], rn[1].strip()[:60]), ro[1].strip() == rn[1].strip() and ro[1].strip() != '', ro[2])
    rc, out, err = c.raw("select (select count(*) from role_settings_private.action_catalog where id like 'okr.%') || ' ' || (select count(*) from role_settings_private.action_modules where id like 'okr.%')", 'new')
    check('satu-satunya baris data baru: 2 baris katalog aksi + 2 baris modul aksi (okr.lihat, okr.kelola)', out.strip() == '2 2', out)
    rc, out, err = c.raw("select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'okr\\_%' escape '\\'", 'new')
    check('semua fungsi baru berawalan okr_ (>= 35)', int(out.strip() or 0) >= 35, out)


# ------------------------------------------------------------------------------------------------ mutations
# (nama, lama, baru, jumlah kemunculan). Jangkar harus muncul PERSIS sejumlah itu. Mutan yang membuang token pemeriksaan-pasang mati saat PASANG ('install').
M = []
def mut(name, old, new, count=1): M.append((name, old, new, count))

mut('M01 boleh: ADMIN dikeluarkan dari bawaan', "if v_role in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then return true; end if;", "if v_role in ('OWNER', 'ADMIN_UMUM') then return true; end if;")
mut('M02 boleh: ADMIN_UMUM dikeluarkan dari bawaan', "if v_role in ('OWNER', 'ADMIN', 'ADMIN_UMUM') then return true; end if;", "if v_role in ('OWNER', 'ADMIN') then return true; end if;")
mut('M03 boleh: FINANCE tidak lagi lihat bawaan', "if v_role = 'FINANCE' and p_aksi = 'okr.lihat' then return true; end if;", "if v_role = 'FINANCE' and false then return true; end if;")
mut('M04 boleh: FINANCE otomatis kelola', "if v_role = 'FINANCE' and p_aksi = 'okr.lihat' then return true; end if;", "if v_role = 'FINANCE' then return true; end if;")
mut('M05 boleh: peran tanpa kebijakan boleh lihat', "if not found then return false; end if;\n  exception when others then return false;\n  end;\n  if p_aksi = 'okr.kelola'", "if not found then return p_aksi = 'okr.lihat'; end if;\n  exception when others then return false;\n  end;\n  if p_aksi = 'okr.kelola'")
mut('M06 boleh: centang kelola tidak ikut lihat', "return 'okr.lihat' = any (v_allowed) or 'okr.kelola' = any (v_allowed);", "return 'okr.lihat' = any (v_allowed);")
mut('M07 boleh: katalog enforced diabaikan', "if not exists (select 1 from role_settings_private.action_catalog where id = p_aksi and enforced) then return false; end if;", "null; /* action_catalog enforced */")
mut('M09 wajib: pemeriksaan hak dibuang', "if not public.okr_boleh(p_aksi) then", "if false and not public.okr_boleh(p_aksi) then")
mut('M10 cabang: user_can_access_branch diabaikan', "where public.user_can_access_branch(b.id) and (p_cabang is null", "where true and (p_cabang is null")
mut('M11 petshop: retur tidak dikurangkan', "(coalesce(s.total, 0) - coalesce(r.jumlah, 0))::numeric", "coalesce(s.total, 0)::numeric /* retur */")
mut('M12 petshop: struk batal ikut', "and s.branch_id = any (v_boleh)\n    and s.voided_at is null\n", "and s.branch_id = any (v_boleh)\n")
mut('M13 petshop: rencana bayar belum final ikut', "    and (s.payment_plan is null or jsonb_typeof(s.payment_plan) = 'null' or s.payments_finalized_at is not null)\n  union all", "    and true /* payment_plan */\n  union all")
mut('M14 grosir: faktur batal ikut', "and lower(btrim(coalesce(f.status, ''))) <> 'batal'\n    and f.voided_on is null", "and true /* batal */\n    and f.voided_on is null")
mut('M15 grosir: kategori selisih_stok ikut', "and coalesce(f.kategori, 'umum') <> 'selisih_stok'\n    and not exists", "and true /* selisih */\n    and not exists")
mut('M16 klinik: invoice batal ikut', "where i.voided_at is null\n    and i.created_at >= v_mulai", "where true\n    and i.created_at >= v_mulai")
mut('M17 klinik: refund tidak dikurangkan', "(coalesce(i.total, 0) - coalesce(rf.jumlah, 0))::numeric", "coalesce(i.total, 0)::numeric /* refund */")
mut('M18 kedatangan: kunjungan arsip ikut', "where v.archived_at is null and v.created_at >= v_mulai and v.created_at <= v_akhir\n             and (v.branch_id = any (v_boleh)", "where true and v.created_at >= v_mulai and v.created_at <= v_akhir\n             and (v.branch_id = any (v_boleh)")
mut('M19 kedatangan per hari: pembagi hari-1', "else round(v_n / v_hari, 2) end;", "else round(v_n / greatest(v_hari - 1, 1), 2) end;")
mut('M20 petshop per hari: pembagi 30 tetap', "elsif p_key = 'petshop_trx_per_hari' then v_nilai := round(v_n / v_hari, 2);", "elsif p_key = 'petshop_trx_per_hari' then v_nilai := round(v_n / 30, 2);")
mut('M21 IPT: faktur grosir ikut penyebut', "count(*) filter (where d.kanal <> 'Grosir'),\n           count(*) filter (where d.kanal <> 'Grosir' and d.customer_id", "count(*),\n           count(*) filter (where d.kanal <> 'Grosir' and d.customer_id")
mut('M22 porsi 100rb: batas >', "count(*) filter (where d.omzet >= 100000),", "count(*) filter (where d.omzet > 100000),")
mut('M23 HP: digit berulang lolos', "    and substr(regexp_replace(coalesce(p_hp, ''), '[^0-9]', '', 'g'), 3) !~ '^(.)\\1*$', false)", "    and true, false)")
mut('M24 HP: awalan 08 tidak diperiksa', "'^(62|0)8[0-9]{8,12}$'", "'^(62|0)[0-9]{9,13}$'")
mut('M25 pasien baru: kunjungan arsip ikut', "where v.archived_at is null\n             and case when p_key = 'klinik_pasien_baru'", "where true\n             and case when p_key = 'klinik_pasien_baru'")
mut('M26 pasien baru: pakai kunjungan TERAKHIR', "order by case when p_key = 'klinik_pasien_baru' then v.pet_id else v.customer_id end, v.created_at, v.id) x", "order by case when p_key = 'klinik_pasien_baru' then v.pet_id else v.customer_id end, v.created_at desc, v.id) x")
mut('M27 database: akun tampungan ikut dihitung', "and not (c.id = any (v_tamp))\n       and nullif(btrim(coalesce(c.name, '')), '') is not null and public.okr_hp_valid(c.phone);", "and nullif(btrim(coalesce(c.name, '')), '') is not null and public.okr_hp_valid(c.phone);")
mut('M28 progres: kumulatif memakai rumus level', "when p_jenis = 'kumulatif' and p_arah = 'naik' then case when p_target = 0", "when false and p_jenis = 'kumulatif' and p_arah = 'naik' then case when p_target = 0")
mut('M29 progres tampil: tidak dijepit atas', "least(100, greatest(0, p_mentah))", "greatest(0, p_mentah)")
mut('M30 hari berjalan: sebelum bulan = 1', "case when p_hari < p_bulan then 0", "case when p_hari < p_bulan then 1")
mut('M31 target berjalan kumulatif: memakai awal', "round(p_target * public.okr_hari_berjalan(p_bulan, p_hari)::numeric", "round((p_target - coalesce(p_start, 0)) * public.okr_hari_berjalan(p_bulan, p_hari)::numeric")
mut('M32 warna: batas kuning 80% -> 50%', "when p_mentah >= 80.0 *", "when p_mentah >= 50.0 *")
mut('M33 cek nilai: target = awal lolos', "if p_target = p_start then raise exception 'OKR_TARGET: target harus berbeda", "if false then raise exception 'OKR_TARGET: target harus berbeda")
mut('M34 cek nilai: arah naik tidak diperiksa', "if p_arah = 'naik' and p_target < p_start then raise exception 'OKR_ARAH", "if false and p_arah = 'naik' and p_target < p_start then raise exception 'OKR_ARAH")
mut('M35 simpan: metrik tidak divalidasi', "if v_mkey is not null and not public.okr_metrik_ada(v_mkey) then raise exception", "if false and v_mkey is not null and not public.okr_metrik_ada(v_mkey) then raise exception")
mut('M36 simpan: ganti ke manual tidak membersihkan konfigurasi', "if v_mkey is null then v_mcab := null; v_mparam := null; v_pdari := null; v_psampai := null; end if;", "null; /* v_mkey is null then v_mcab := null; */")
mut('M37 simpan: bulan/unit boleh diubah', "if p_data ? 'bulan' or p_data ? 'unit' then raise exception", "if false and (p_data ? 'bulan' or p_data ? 'unit') then raise exception")
mut('M38 simpan: daftar kolom putih dibuang', "if not (k = any (v_ok)) then raise exception 'OKR_KUNCI: kolom \"%\" tidak dikenal atau", "if false then raise exception 'OKR_KUNCI: kolom \"%\" tidak dikenal atau")
mut('M39 tugas: PIC boleh ubah kolom lain', "if k not in ('status', 'report') then raise exception", "if false then raise exception")
mut('M40 tugas: bukan-PIC boleh ubah', "if v_t.pic_user_id is distinct from auth.uid() then", "if false and v_t.pic_user_id is distinct from auth.uid() then")
mut('M41 tugas: tambah tugas tanpa kelola', "if not v_kelola then raise exception 'OKR_DITOLAK: menambah tugas", "if false then raise exception 'OKR_DITOLAK: menambah tugas")
mut('M42 arsip: KR dipulihkan walau Objective terarsip', "if not p_arsip and exists (select 1 from public.okr_key_result k join public.okr_objective o", "if false and not p_arsip and exists (select 1 from public.okr_key_result k join public.okr_objective o")
mut('M43 manual: catatan tidak wajib saat menimpa', "if v_nilai is not null and v_key is not null and v_catatan is null then", "if false and v_nilai is not null and v_key is not null and v_catatan is null then")
mut('M44 manual: snapshot hari ini tidak ditulis', "  if v_nilai is not null then\n    perform public.okr_tulis_snapshot(p_tipe, p_id, v_nilai", "  if false then\n    perform public.okr_tulis_snapshot(p_tipe, p_id, v_nilai")
mut('M45 perbarui: cabang parsial lolos', "if exists (select 1 from public.branches b where b.is_active and not public.user_can_access_branch(b.id)) then", "if false and exists (select 1 from public.branches b where b.is_active and not public.user_can_access_branch(b.id)) then")
mut('M46 perbarui: bulan depan tidak dilewati', "if v_sampai < v_dari then v_lewat := v_lewat + 1; continue; end if;", "null; /* v_sampai < v_dari */")
mut('M47 snapshot: hari ini tidak diperbarui (DO NOTHING)', "do update set nilai = excluded.nilai, nilai_otomatis = excluded.nilai_otomatis, sumber = excluded.sumber,\n                  start_saat_itu = excluded.start_saat_itu, target_saat_itu = excluded.target_saat_itu, dibuat_oleh = excluded.dibuat_oleh, dibuat_pada = clock_timestamp();", "do nothing;", 2)
mut('M48 snapshot: masa lalu boleh diubah', "if old.tanggal < (now() at time zone 'Asia/Jakarta')::date then", "if false and old.tanggal < (now() at time zone 'Asia/Jakarta')::date then")
mut('M49 riwayat: perubahan target tidak dicatat', "continue when k in ('updated_at', 'revision');", "continue when k in ('updated_at', 'revision', 'target_value');")
mut('M50 jejak: riwayat dapat diubah', "raise exception 'OKR_JEJAK: jejak OKR tidak dapat diubah atau dihapus.' using errcode = '42501';", "return case when tg_op = 'DELETE' then old else new end;")
mut('M51 item: hapus permanen diizinkan', "raise exception 'OKR_JEJAK: OKR tidak dapat dihapus permanen; arsipkan.' using errcode = '42501';", "return case when tg_op = 'DELETE' then old else null end;")
mut('M52 salin: tugas Selesai ikut disalin', "x.archived_at is null and x.status <> 'Selesai' loop", "x.archived_at is null loop")
mut('M53 salin: target baru tidak divalidasi', "perform public.okr_cek_nilai(v_s, v_t, o.arah);", "null; /* okr_cek_nilai objective */")
mut('M54 salin: tidak idempoten (selalu buat)', "select id into v_oid from public.okr_objective where source_id = v_sid;", "v_oid := null;")
mut('M55 tabel: anon boleh baca riwayat (install)', "-- ───────────────────────── 2. Penjaga", "grant select on public.okr_riwayat to anon;\n-- ───────────────────────── 2. Penjaga")
mut('M56 fungsi internal: authenticated boleh okr_boleh (install)', "revoke all on function public.okr_boleh(text) from public, anon, authenticated, service_role;", "revoke all on function public.okr_boleh(text) from public, anon, service_role;")
mut('M57 layar: anon boleh okr_akses', "revoke all on function public.okr_akses() from public, anon, service_role;", "revoke all on function public.okr_akses() from public, service_role;")
mut('M58 manual: nilai manual tidak membersihkan pengisi (manual_by tetap)', "manual_by = case when v_nilai is null then null else auth.uid() end, manual_at = case when v_nilai is null then null else now() end where id = p_id;\n    select s.nilai_otomatis into v_oto from public.okr_snapshot s where s.kr_id = p_id", "manual_by = auth.uid(), manual_at = now() where id = p_id;\n    select s.nilai_otomatis into v_oto from public.okr_snapshot s where s.kr_id = p_id")
M = [m for m in M if m]


def run_mutations(c, a):
    only = set(a.only.split(',')) if a.only else None
    base = cand_text(); c.clone('mtpl'); c.clone('ctrl'); c.apply('ctrl', base)
    ok, passes, fails, why = c.suite('ctrl')
    check('KONTROL (tanpa mutasi) 0 gagal, %d lulus' % len(passes), ok and len(passes) >= 120, why or '; '.join(fails[:3]))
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
        if how:
            killed += 1; detail.append((name, how)); print('KILLED', name, '|', how, flush=True)
        else:
            survived.append(name); print('SURVIVED', name, flush=True)
    check('MUTAN: %d dibunuh dari %d, selamat: %s' % (killed, killed + len(survived), survived), not survived and killed >= 25, '')
    return detail, survived


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pg-bin', default=os.environ.get('KAMO_PG_BIN', '/opt/data/kamo-pg-harness/bin'))
    ap.add_argument('--json'); ap.add_argument('--baseline', action='store_true'); ap.add_argument('--mutations', action='store_true')
    ap.add_argument('--digest', action='store_true'); ap.add_argument('--only'); ap.add_argument('--attach', action='store_true')
    a = ap.parse_args()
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
