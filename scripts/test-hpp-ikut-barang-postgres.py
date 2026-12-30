#!/usr/bin/env python3
"""HPP koreksi faktur ikut barang ke semua gudang: bukti native PG17 (tanpa Docker, tanpa URL DB, fixture fiksi).

Rantai migrasi dibangun SEKALI tanpa kandidat, lalu diklon per percobaan.
  --baseline   RED: fase A + B tanpa kandidat (harus ada FAIL)
  (default)    GREEN: tiga urutan pasang (migrasi dulu; riwayat dulu lalu diisi dari activity_log; di antara keduanya),
               metode rata-rata, tanpa riwayat = semua ditolak, drift ditolak, tidak ada data berubah, dua sesi
  --acak N     N skenario acak: barang yang salah harga lalu dikoreksi harus sama persis dengan barang yang benar sejak awal
  --mutants    mutan pada teks migrasi; tiap mutan harus mati karena FAIL, bukan karena galat pasang
Pakai: flock /opt/data/kamo-heavy-test.lock python3 scripts/test-hpp-ikut-barang-postgres.py --pg-bin DIR [--attach SOCKETDIR] --json out.json
"""
from pathlib import Path
import argparse, importlib.util, json, os, random, subprocess, sys, threading, time

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
spec = importlib.util.spec_from_file_location('fixture', ROOT / 'scripts/test-accurate-inventory-accounting-postgres.py')
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)
from native_postgres import NativePostgres  # noqa: E402

CAND = '20261231910000_hpp_koreksi_ikut_barang.sql'
A = ROOT / 'supabase/tests/hpp_ikut_barang_a.sql'
B = ROOT / 'supabase/tests/hpp_ikut_barang_b.sql'
RIWAYAT = '20261231920000_hpp_jejak_lapisan_riwayat.sql'
MIG = ROOT / 'supabase/migrations'
FN = "public.purchase_invoice_line_correction_run(uuid,numeric,numeric,date,text,text,jsonb,boolean,boolean)"


SEED = ("insert into coa_accounts(code,name,type,normal_balance) select c,'Fiktif '||c,'BEBAN','D' from unnest(array['720002','720003','720004','740017','740005','720008',"
        "'740021','740016','730002','720005','720006','720009','740002','740014','740013','740022','740012','760003']) c on conflict(code) do update set is_active=true,is_header=false;")



DATA_FIX_MARK = ('Diharapkan 13 pengeluaran disambungkan', 'koreksi_saldo_awal_fb', 'ralat_saldo_awal', 'saldo_awal_kas_toko_ke_cabang')


def psql(db, source, dbname='postgres'):
    r = subprocess.run(db.as_user + [db.psql, '-X', '-qAt', '-h', str(db.root), '-U', 'postgres', '-d', dbname, '-v', 'ON_ERROR_STOP=1'],
                       input=source, text=True, capture_output=True, env={**os.environ, 'PSQLRC': '/dev/null'})
    return r.returncode, r.stdout, r.stderr


def build_chain(db):
    # Sama dengan DisposablePostgres.bootstrap, tetapi tanpa migrasi kandidat.
    shim = fixture.DisposablePostgres.bootstrap
    # Jalankan bootstrap asli pada objek tiruan yang hanya menyaring daftar migrasi.
    class Proxy:
        def sql(self, s):
            if 'Akun beban untuk kategori pengeluaran belum ada/aktif' in s:  # migrasi 20261123084004 butuh akun beban fiktif
                db.sql(SEED)
            try:
                return db.sql(s)
            except RuntimeError:
                if any(k in s for k in DATA_FIX_MARK):  # migrasi koreksi data khusus produksi: tidak berlaku di rantai kosong
                    return ''
                raise
    real_glob = Path.glob
    def glob(self, pattern):
        return [p for p in real_glob(self, pattern) if p.name < CAND]
    Path.glob = glob
    try:
        shim(Proxy())
    finally:
        Path.glob = real_glob


def parse(out):
    res = []
    for line in out.splitlines():
        if line.startswith('IK|'):
            p = line.split('|', 3)
            res.append({'status': p[1], 'name': p[2], 'detail': p[3] if len(p) > 3 else ''})
    return res


def clone(db, name, tpl='tpl_base'):
    psql(db, f'drop database if exists {name};')
    rc, _, err = psql(db, f'create database {name} template {tpl};')
    assert rc == 0, err


def pasang(db, name, text=None, riwayat=None):
    for t in (text or (MIG / CAND).read_text(), riwayat or (MIG / RIWAYAT).read_text()):
        rc, _, err = psql(db, 'begin;\n' + t + '\ncommit;', name)
        if rc:
            return rc, err
    return 0, ''


def fase(db, name, f):
    rc, out, err = psql(db, f.read_text(), name)
    return rc, out, err


def uji(db, name, langkah, text=None, riwayat=None):
    clone(db, name)
    for s in langkah:
        if s == 'A':
            rc, _, err = fase(db, name, A)
        elif s == 'M':
            rc, _, err = psql(db, 'begin;\n' + (text or (MIG / CAND).read_text()) + '\ncommit;', name)
        elif s == 'H':
            rc, _, err = psql(db, 'begin;\n' + (riwayat or (MIG / RIWAYAT).read_text()) + '\ncommit;', name)
        if rc:
            return {'crash': f'{s}: {err[-300:]}', 'res': []}
    rc, out, err = fase(db, name, B)
    return {'rc': rc, 'res': parse(out), 'crash': err[-300:] if rc else ''}


SIDIK = "select md5(coalesce((select string_agg(x::text,',' order by x::text) from stock_layers x),'')||coalesce((select string_agg(x::text,',' order by x::text) from stock_moves x),'')||coalesce((select string_agg(x::text,',' order by x::text) from stock x),'')||coalesce((select string_agg(x::text,',' order by x::text) from journal_lines x),'')||coalesce((select string_agg(x::text,',' order by x::text) from sale_items x),'')||coalesce((select string_agg(x::text,',' order by x::text) from purchase_invoice_corrections x),''))"


def rata_rata(db):
    """Metode rata-rata: ditolak bila barang sudah dikirim, tetap jalan bila hanya terjual di gudang faktur."""
    res = []
    clone(db, 'avg')
    a = A.read_text(); prelude = a[:a.index('-- K1: replika')]
    b = B.read_text(); alat = b[:b.index("select uj.kasus('K1 FB00092'")]
    assert pasang(db, 'avg')[0] == 0
    sql = prelude + """
do $$begin perform uj.owner();end$$;
set role authenticated;select activate_moving_average();reset role;
select uj.beli(1,10,100);select uj.pindah(1,'DC','TR',4,'kirim-permintaan','V1');
select uj.beli(2,10,100);select uj.keluar(2,'DC',4,'sale','V2');
""" + alat + """
select uj.cek('R0 metode rata-rata aktif',inventory_is_average());
select uj.tolak('R1 rata-rata + sudah dikirim','k1',10,120,'metode HPP rata-rata tidak menyimpan asal');
do $$declare r jsonb:=uj.kor('k2',10,120,'uj-avg-k2');begin perform uj.cek('R2 rata-rata hanya terjual: hpp 80, persediaan 120',(r->>'hpp_delta')::numeric=80 and (r->>'inventory_delta')::numeric=120,r::text);end$$;
select uj.tolak('R3 rata-rata tanpa perubahan','k2',10,120,'Tidak ada perubahan');
reset role;
select 'IK|'||case when pass then 'PASS' else 'FAIL' end||'|'||name||'|'||coalesce(case when pass then '' else detail end,'') from uj.res order by seq;"""
    rc, out, err = psql(db, sql, 'avg')
    res = parse(out)
    if rc:
        res.append({'status': 'FAIL', 'name': 'R rata-rata berjalan', 'detail': err[-300:]})
    return res


def sesi(db, name, sql, out):
    out.append(psql(db, sql, name))


def tunggu(db, name, sql, detik=20):
    t = time.time()
    while time.time() - t < detik:
        if psql(db, sql, name)[1].strip() == 't':
            return True
        time.sleep(0.1)
    return False


def balapan(db):
    """Dua sesi: kiriman/penjualan/koreksi lain berjalan bersamaan; koreksi menunggu lalu memakai keadaan terbaru."""
    res = []

    def cek(n, c, d=''):
        res.append({'status': 'PASS' if c else 'FAIL', 'name': n, 'detail': '' if c else str(d)[:400]})
    b = B.read_text(); alat = b[:b.index("select uj.kasus('K1 FB00092'")].replace('set role authenticated;', '')
    assert alat.count('if uj.sidik()<>s then') == 1
    alat = alat.replace('if uj.sidik()<>s then', 'if false then')  # sesi lain memang mengubah data di antara dua sidik jari
    clone(db, 'race')
    assert pasang(db, 'race')[0] == 0
    assert fase(db, 'race', A)[0] == 0
    rc, _, err = psql(db, alat, 'race'); assert rc == 0, err
    KOR = "select uj.owner();set role authenticated;/*koreksi*/ select uj.kor('k21',10,{h},'{k}')::text;"
    # 1. Kiriman sedang berjalan (belum commit) saat koreksi dimulai.
    o1, o2 = [], []
    t1 = threading.Thread(target=sesi, args=(db, 'race', "begin;select uj.pindah(21,'TR','BTK',4,'terima-permintaan','P21');select pg_sleep(2);commit;", o1)); t1.start()
    tunggu(db, 'race', "select exists(select 1 from pg_stat_activity where datname='race' and query like '%pg_sleep(2)%' and pid<>pg_backend_pid() and state='active')")
    t2 = threading.Thread(target=sesi, args=(db, 'race', KOR.format(h=120, k='uj-race-1'), o2)); t2.start()
    menunggu = tunggu(db, 'race', "select exists(select 1 from pg_stat_activity where datname='race' and wait_event_type='Lock' and query like '%koreksi%' and pid<>pg_backend_pid())", 3)
    t1.join(); t2.join()
    cek('B1 koreksi menunggu kiriman yang belum selesai', menunggu)
    cek('B1 koreksi berhasil sesudahnya', '"no_jurnal"' in o2[0][1], o2[0])
    cek('B1 unit yang baru pindah ikut harga baru', json.loads(psql(db, 'select uj.lap(21)', 'race')[1] or '{}') == {'UJ-W-DC@120': 6, 'UJ-W-BTK@120': 4}, psql(db, 'select uj.lap(21)', 'race'))
    # 2. Dua koreksi serentak dari pratinjau yang sama: tepat satu tersimpan.
    o = []
    KO2 = "select uj.owner();set role authenticated;select uj.kor('k21',10,{h},'{k}')::text;"
    ts = [threading.Thread(target=sesi, args=(db, 'race', KO2.format(h=130 + i, k=f'uj-race-2{i}'), o)) for i in range(2)]
    [t.start() for t in ts]; [t.join() for t in ts]
    n = int(psql(db, "select count(*) from purchase_invoice_corrections where request_key like 'uj-race-2%'", 'race')[1])
    ok = sum('"no_jurnal"' in x[1] for x in o)
    cek('B2 dua koreksi serentak: yang tersimpan = yang berhasil, sisanya ditolak jelas', n == ok and n >= 1 and all('"no_jurnal"' in x[1] or 'pratinjau' in x[1] for x in o), o)
    # 3. Kunci sama dikirim dua kali serentak: satu akibat.
    o = []
    ts = [threading.Thread(target=sesi, args=(db, 'race', """select uj.owner();set role authenticated;do $$declare b uj.baris%rowtype;pv jsonb;begin select * into b from uj.baris where nama='k20';
      pv:=preview_purchase_invoice_line_correction(b.line_id,10,120,current_date);perform correct_purchase_invoice_line('uj-race-sama',b.line_id,0,10,120,current_date,'Uji kunci sama',pv);end$$;""", o)) for _ in range(2)]
    [t.start() for t in ts]; [t.join() for t in ts]
    n = psql(db, "select count(*)||'|'||(select revision from purchase_invoices i join purchase_invoice_items li on li.invoice_id=i.id join uj.baris b on b.line_id=li.id where b.nama='k20') from purchase_invoice_corrections where request_key='uj-race-sama'", 'race')[1].strip()
    cek('B3 kunci sama serentak: satu koreksi, satu revisi', n == '1|1', (n, [x[2][-200:] for x in o]))
    # 4. Batal jual (struk->stok) melawan koreksi (struk->stok): tidak saling mengunci mati.
    dl = 0; o = []
    ts = [threading.Thread(target=sesi, args=(db, 'race', "select uj.owner();set role authenticated;select uj.kor('k30',10,%d,'uj-race-4%d')::text;" % (130 + 10 * i, i), o)) for i in range(3)]
    ts.append(threading.Thread(target=sesi, args=(db, 'race', "select uj.owner();set role authenticated;select cancel_posted_sale((select id from sales where no_struk='S30A'),0,'uj-race-batal','Uji balapan')::text;", o)))
    ts.append(threading.Thread(target=sesi, args=(db, 'race', "select uj.pindah(30,'DC','TR',1,'kirim-permintaan','P30R');", o)))
    [t.start() for t in ts]; [t.join() for t in ts]
    dl = sum('deadlock' in (x[1] + x[2]) for x in o)
    cek('B4 tidak ada kunci mati antara koreksi, batal jual, dan kiriman', dl == 0, o)
    cek('B4 stok = lapisan sesudah balapan', psql(db, "select not exists(select 1 from stock s where s.item_id=uj.it(30) and s.qty<>coalesce((select sum(qty_left) from stock_layers l where l.item_id=s.item_id and l.warehouse_id=s.warehouse_id),0))", 'race')[1].strip() == 't')
    r = psql(db, "select uj.owner();set role authenticated;select uj.kor('k30',10,175,'uj-race-akhir')::text;reset role;select uj.lap(30)::text;", 'race')
    lap = json.loads(r[1].strip().splitlines()[-1])
    cek('B4 koreksi penutup menyamakan semua lapisan', all(k.endswith('@175') for k in lap), r)
    return res


def acak(db, n, seed=20261230):
    """Orakel: X = harga salah lalu dikoreksi 1-3 kali di tengah jalan; Y = harga benar sejak awal, pergerakan identik."""
    R = random.Random(seed); wh = ['DC', 'SRK', 'BTK', 'PDR', 'TR']
    a = A.read_text(); prelude = a[:a.index('-- K1: replika')].replace('generate_series(1,40)', f'generate_series(1,{2 * n + 2})')
    b = B.read_text(); alat = b[:b.index("select uj.kasus('K1 FB00092'")].replace('set role authenticated;', '')
    L = [prelude, 'alter table stock_moves disable trigger opname_cancel_effect_fence;', alat]
    alasan = {}
    for i in range(n):
        x, y = 2 * i + 1, 2 * i + 2
        salah, benar, lain = R.choice([0, 37, 100, 173]), R.choice([90, 100.5, 133, 260]), R.choice([80, 150])
        qa, qb = R.randint(6, 20), R.randint(4, 12)
        ed = R.choice([10, 30])
        for it, h in ((x, salah), (y, benar)):
            # baris kedua (Rp7) supaya faktur bernilai > 0 saat harga salah = 0; kedaluwarsa berbeda supaya urutan FIFO pasti
            L.append(f"select uj.faktur('k{it}',current_date,jsonb_build_array(jsonb_build_object('item_id',uj.it({it}),'qty',{qa},'harga',{h},'satuan','pcs','exp_date',current_date+{ed}),"
                     f"jsonb_build_object('item_id',uj.it({2 * n + 1 if it == x else 2 * n + 2}),'qty',1,'harga',7,'satuan','pcs','exp_date',null)));")
            L.append(f"select uj.faktur('l{it}',current_date,jsonb_build_array(jsonb_build_object('item_id',uj.it({it}),'qty',{qb},'harga',{lain},'satuan','pcs','exp_date',current_date+20)));")
        stok = {w: 0 for w in wh}; stok['DC'] = qa + qb; struk = []; urut = 0; cur = salah
        for _ in range(R.randint(8, 18)):
            urut += 1
            ada = [w for w in wh if stok[w] > 0]
            if not ada: break
            w = R.choice(ada); q = R.randint(1, stok[w]); op = R.random()
            if op < 0.45:
                z = R.choice([k for k in wh if k != w]); src = R.choice(['kirim-permintaan', 'terima-permintaan', 'retur-permintaan', 'transfer', 'batal-kirim-permintaan'])
                stok[w] -= q; stok[z] += q
                L += [f"select uj.pindah({it},'{w}','{z}',{q},'{src}','AC{i}-{urut}-{it}');" for it in (x, y)]
            elif op < 0.75 and w != 'TR':
                q = min(q, 5); stok[w] -= q; onl = R.random() < 0.3; ref = f'S{i}-{urut}'
                L += [f"select uj.struk({it},'{w}',{q},900,'{ref}-{it}',current_date,{str(onl).lower()});" for it in (x, y)]
                struk.append((ref, w, q, onl))
            elif op < 0.88 and w != 'TR':
                q = min(q, 4); stok[w] -= q; src = R.choice(['klinik', 'klinik-bmhp', 'opname', 'penyesuaian', 'bahan-ops-medis', 'sales-delivery', 'sale'])
                L += [f"select uj.keluar({it},'{w}',{q},'{src}','U{i}-{urut}-{it}');" for it in (x, y)]
            elif op < 0.94 and struk:
                ref, w2, q2, onl = struk.pop(R.randrange(len(struk)))
                # Batal jual resmi; bila X ditolak (lapisan struk catat-hari-ini sudah berubah harga), Y juga dilewati. Lihat kolom batal.
                L.append(f"""do $$declare k text:='ok';begin begin perform uj.owner();perform cancel_posted_sale((select id from sales where no_struk='{ref}-{x}'),(select revision from sales where no_struk='{ref}-{x}'),'ac-{ref}-{x}','Uji acak');
 perform cancel_posted_sale((select id from sales where no_struk='{ref}-{y}'),0,'ac-{ref}-{y}','Uji acak');exception when others then k:=left(sqlerrm,60);end;insert into uj.batal values({i},k);end$$;""")
            else:
                h = R.choice([p for p in (55, 88.5, 121, benar) if p != cur]); mode = R.choice(['tulis_ulang', 'tulis_ulang', 'catat_hari_ini']); cur = h
                L.append(f"update clinic_private.hpp_koreksi_setelan set terjual='{mode}' where id;")
                L.append(f"do $$declare r jsonb;begin perform uj.owner();r:=uj.kor('k{x}',{qa},{h},'ac-k-{i}-{urut}');perform uj.cek('acak {i} koreksi tengah',not r?'galat',r->>'galat');end$$;")
            # stok sebenarnya setelah batal jual tidak pasti di sisi Python: hanya memakai saldo yang dijamin (batal menambah, tidak pernah mengurangi)
        L.append(f"update clinic_private.hpp_koreksi_setelan set terjual='{R.choice(['tulis_ulang', 'catat_hari_ini'])}' where id;")
        L.append(f"select uj.banding({i},{x},{y},{qa},{benar});")
    alatacak = """
create table uj.batal(i int,k text);
create function uj.pakai(n int) returns jsonb language sql as $$ -- nilai pemakaian per cabang dan akun: mutasi + penyesuaian catat (+ pemulihan taksiran tidak ikut)
 select coalesce(jsonb_object_agg(k,round(v,2)),'{}') from (select k,sum(v) v from (
  select b.code||':'||clinic_private.stock_usage_account(m.source) k,-m.qty*m.unit_cost v from stock_moves m join warehouses w on w.id=m.warehouse_id join branches b on b.id=w.branch_id where m.item_id=uj.it(n) and clinic_private.stock_usage_account(m.source) is not null
  union all select b.code||':'||e.akun,e.jumlah from clinic_private.purchase_cost_effects e join branches b on b.id=e.branch_id where e.item_id=uj.it(n) and e.jenis='catat') z group by k having abs(sum(v))>=0.005) y$$;
create function uj.lapx(n int) returns jsonb language sql as $$select coalesce(jsonb_object_agg(k,v),'{}') from (select w.code||'@'||l.exp_date||'@'||round(l.unit_cost,4) k,trim_scale(sum(l.qty_left)) v from stock_layers l join warehouses w on w.id=l.warehouse_id where l.item_id=uj.it(n) and l.qty_left>0 group by 1) x$$;
create function uj.banding(i int,x int,y int,q numeric,h numeric) returns void language plpgsql as $$declare r jsonb;f text;g numeric;begin
 perform uj.owner();
 r:=uj.kor('k'||x,q,h,'ac-akhir-'||i);
 if r?'galat' and r->>'galat' not like 'Tidak ada perubahan%' then perform uj.cek('acak '||i||' koreksi akhir',false,r->>'galat');return;end if;
 perform uj.cek('acak '||i||' lapisan X = Y',uj.lapx(x)=uj.lapx(y),uj.lapx(x)::text||' <> '||uj.lapx(y)::text);
 perform uj.cek('acak '||i||' pemakaian per cabang X = Y',uj.dekat(uj.pakai(x),uj.pakai(y)),uj.pakai(x)::text||' <> '||uj.pakai(y)::text);
 -- GL persediaan X = nilai lapisan X: pembelian + koreksi - HPP struk (jurnal) - pemakaian tanpa jurnal di fixture.
 select coalesce(sum(l.debit-l.credit),0) into g from journal_entries e join journal_lines l on l.entry_id=e.id join coa_accounts a on a.id=l.account_id where a.code='170001' and
  ((e.source in('purchase-invoice','purchase-inv-correction') and e.source_ref in(select no_faktur from uj.baris where nama in('k'||x,'l'||x))) or (e.source in('sale-hpp','sale-online-hpp') and e.source_ref like 'S'||i||'-%-'||x)
   or (e.source='sale-void-hpp' and e.source_ref in(select c.id::text from sale_cancellations c join sales s on s.id=c.sale_id where s.no_struk like 'S'||i||'-%-'||x)));
 g:=g-7-(select coalesce(sum(-m.qty*m.unit_cost),0) from stock_moves m where m.item_id=uj.it(x) and m.source_ref like 'U'||i||'-%');
 perform uj.cek('acak '||i||' akun persediaan = lapisan',abs(g-uj.nilai(x))<0.10,'gl '||g||' lapisan '||uj.nilai(x));
end$$;
create function uj.dekat(a jsonb,b jsonb) returns boolean language sql as $$select not exists(select 1 from (select jsonb_object_keys(a||b) k) z where abs(coalesce((a->>k)::numeric,0)-coalesce((b->>k)::numeric,0))>=0.06)$$;
"""
    i = L.index(alat); L.insert(i + 1, alatacak)
    L.append("select 'IK|'||case when pass then 'PASS' else 'FAIL' end||'|'||name||'|'||coalesce(case when pass then '' else detail end,'') from uj.res order by seq;select 'BATAL|'||k||'|'||count(*) from uj.batal group by k;")
    clone(db, 'acak')
    assert pasang(db, 'acak')[0] == 0
    rc, out, err = psql(db, '\n'.join(L), 'acak')
    res = parse(out)
    if rc: res.append({'status': 'FAIL', 'name': 'acak berjalan', 'detail': err[-600:]})
    return res, [l for l in out.splitlines() if l.startswith('BATAL|')]


MUTANTS = [
    ('M1 hanya lapisan asal yang diikuti', 'v_family:=clinic_private.stock_layer_family(v_set)', 'v_family:=v_set'),
    ('M2 saldo lapisan tidak dicocokkan', ')<>l.qty_left order by w.name limit 1', ')<>l.qty_left and false order by w.name limit 1'),
    ('M3 kiriman tanpa anak diabaikan', '(f.child_layer_id is null or f.delta>0) order by f.id limit 1', '(f.child_layer_id is null or f.delta>0) and false order by f.id limit 1'),
    ('M4 sumber tak dikenal dianggap HPP', "when p_source='bahan-ops-medis' then '740024' end", "when p_source='bahan-ops-medis' then '740024' else '600001' end"),
    ('M5 barang kembali tanpa asal diabaikan', ' order by m.created_at limit 1;', ' and false order by m.created_at limit 1;'),
    ('M6 koreksi manual lama diabaikan', "in('purchase-inv-corr-adj','koreksi-hpp-transfer') and", "in('purchase-inv-corr-adjX') and"),
    ('M7 opname dibukukan ke HPP', "'stock-correction') then '720010'", "'stock-correction') then '600001'"),
    ('M8 akibat lama tidak dikurangkan (koreksi kedua dobel)', 'v_exact:=-f.delta*(p_cost-v_booked)-v_prior;', 'v_exact:=-f.delta*(p_cost-v_booked);'),
    ('M9 taksiran Rp0 diabaikan', 'if v_u>0 then v_booked:=greatest(v_t-v_p,0)/v_u;end if;', 'null;'),
    ('M10 pemulihan persediaan taksiran hilang', 'v_inv:=v_inv_layer+round(v_gap,2);', 'v_inv:=v_inv_layer;'),
    ('M11 HPP cabang lain dibukukan di cabang faktur', "e.branch_id<>proof.branch_id group by 1,2 order by 1 loop", "e.branch_id<>proof.branch_id and false group by 1,2 order by 1 loop"),
    ('M12 saklar diabaikan (selalu tulis ulang)', "select terjual into strict v_mode from clinic_private.hpp_koreksi_setelan where id;", "v_mode:='tulis_ulang';"),
    ('M13 saklar diabaikan (selalu catat)', "select terjual into strict v_mode from clinic_private.hpp_koreksi_setelan where id;", "v_mode:='catat_hari_ini';"),
    ('M15 lapisan struk tidak ikut harga baru (batal jual rusak)', 'v_inplace:=v_inplace||v_ini;', 'null;'),
    ('M16 jurnal HPP struk tidak ikut', 'update public.journal_lines set debit=debit+v_d_jurnal where id=v_id_d;', 'null;'),
    ('M17 izin tulis ulang tertinggal', '    delete from clinic_private.hpp_rewrite_permits where transaction_id=txid_current() and sale_id=s.id;\n', ''),
    ('M18 lapisan anak dipasangkan tanpa memeriksa qty', 'if found and -f.delta=new.qty_in and new.qty_left=new.qty_in and', 'if found and'),
    ('M19 batal kirim tidak dianggap kiriman', "'transfer','transfer-batal','batal-kirim-permintaan')$$;", "'transfer','transfer-batal')$$;"),
    ('M20 koreksi ulang harga sama ditolak', "if v_ulang and v_avg then raise", "if v_ulang then raise"),
    ('M21 koreksi ulang tanpa sisa dibolehkan', 'if v_ulang and cardinality(v_journals)=0 and v_inv=0 and v_tulis=0 then raise', 'if false then raise'),
    ('M22 rata-rata: kiriman permintaan lolos', "(clinic_private.stock_is_transfer(m.source) or m.source like 'transfer%' or m.source in ('produksi','retur-beli'))", "(m.source like 'transfer%' or m.source in ('produksi','retur-beli'))"),
    ('M23 catatan HPP terbuka untuk semua peran', "p.role in('OWNER','FINANCE') and", "true and"),
    ('M24 saklar terbuka untuk semua peran', "where id=auth.uid() and role='OWNER' and is_active) then raise exception 'Pengaturan ini", "where id=auth.uid() and is_active) then raise exception 'Pengaturan ini"),
    ('M25 penjaga struk terbuka tanpa izin', "if clinic_private.hpp_rewrite_allowed(sale_id) and (to_jsonb(new)", "if true and (to_jsonb(new)"),
    ('M26 penjaga mutasi terbuka tanpa izin', "and clinic_private.hpp_rewrite_allowed(s.id) and (to_jsonb(new)", "and (to_jsonb(new)"),
    ('M27 jejak bisa dibaca pemakai', 'revoke all on clinic_private.stock_layer_flows from public,anon,authenticated,service_role;', 'grant usage on schema clinic_private to authenticated;grant select on clinic_private.stock_layer_flows to authenticated;drop policy if exists x on clinic_private.stock_layer_flows;create policy x on clinic_private.stock_layer_flows for select using (true);'),
    ('M28 semua saldo gudang tidak dikunci', "perform 1 from public.stock where item_id=li.item_id order by warehouse_id for update;", "null;"),
    ('M29 qty faktur tidak dicocokkan', 'if v_sisa+v_pakai<>p_qty then', 'if false then'),
    ('M30 mutasi dipasangkan tanpa memeriksa jumlah', 'if s=new.qty or (new.qty<0 and s<0 and s>new.qty) then', 'if s is not null then'),
    ('M32 struk dengan retur tetap ditulis ulang', "if exists(select 1 from public.sales_returns where sale_id=s.id and voided_at is null) then raise", "if false then raise"),
]
MUTANTS += [
    ('M33 struk di bulan yang sudah digaji tetap ditulis ulang', "if exists(select 1 from public.payrolls where periode=", "if false and exists(select 1 from public.payrolls where periode="),
    ('M34 qty pratinjau tidak dibulatkan', "round(v_sold/v_faktor,6)", "v_sold/v_faktor"),
]
# SETARA (tidak dihitung): membuang inventory_assert_open_date atas tanggal mutasi/lapisan struk. Trigger lama inventory_guard_movement,
# inventory_guard_layer_date, dan journal_lines_period_lock menolak perubahan yang sama, sehingga struk tetap dicatat hari ini (K18).
RMUTANTS = [
    ('H1 riwayat: batas transaksi mutasi diabaikan', 'case when j.occurred_at>=j.mmulai and (', 'case when (', 1),
    ('H2 riwayat: jumlah mutasi tidak dicocokkan', '(j.s=j.mqty or (j.mqty<0 and j.s<0 and j.s>j.mqty))', 'true', 1),
    ('H3 riwayat: anak dipasangkan tanpa cocok', 'where c.id=f.id and c.ok;', 'where c.id=f.id and c.layer_id is not null;', 1),
    ('H4 riwayat: pergantian lapisan lama tidak dikenali', "where f.asal='log' and f.layer_id=x.lama", "where false and f.layer_id=x.lama", 1),
]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pg-bin', required=True)
    ap.add_argument('--attach', help='direktori soket kluster dev yang sudah punya tpl_base')
    ap.add_argument('--baseline', action='store_true'); ap.add_argument('--acak', type=int); ap.add_argument('--seed', type=int, default=20261230)
    ap.add_argument('--mutants', action='store_true'); ap.add_argument('--only', default=''); ap.add_argument('--json')
    a = ap.parse_args()
    if a.attach:
        class Db: root = a.attach; as_user = []; psql = str(Path(a.pg_bin) / 'psql')
        return jalan(Db(), a)
    with NativePostgres(a.pg_bin) as db:
        build_chain(db)
        rc, _, err = psql(db, 'create database tpl_base template postgres;'); assert rc == 0, err
        return jalan(db, a)


def jalan(db, a):
    out = {'started': time.strftime('%FT%TZ', time.gmtime()), 'pg': psql(db, 'show server_version', 'tpl_base')[1].strip()}
    ok = True
    if a.baseline:
        r = uji(db, 'red', ['A']); out['baseline'] = r
        ok = not r['crash'] and any(x['status'] == 'FAIL' for x in r['res'])
        semua = r['res']
    elif a.acak:
        semua, batal = acak(db, a.acak, a.seed); out.update(acak=semua, batal=batal, seed=a.seed); print('\n'.join(batal))
        ok = all(x['status'] == 'PASS' for x in semua) and len(semua) >= 3 * a.acak
    elif a.mutants:
        out['mutants'] = []
        clone(db, 'mut_a'); rc, _, err = fase(db, 'mut_a', A); assert rc == 0, err  # riwayat dulu: menguji backfill sekaligus
        for jenis, daftar in (('M', MUTANTS), ('H', RMUTANTS)):
            for m in daftar:
                if a.only and m[0].split()[0] not in a.only.split(','): continue
                f = (MIG / (CAND if jenis == 'M' else RIWAYAT)).read_text()
                assert f.count(m[1]) == 1, (m[0], f.count(m[1]))
                t = f.replace(m[1], m[2]); kw = {'text': t} if jenis == 'M' else {'riwayat': t}
                fails, crash = [], ''
                for langkah in (['A', 'M', 'H'], ['M', 'H', 'A']) if jenis == 'M' else (['A', 'M', 'H'],):
                    r = uji(db, 'mut', langkah, **kw)
                    fails += [x['name'] for x in r['res'] if x['status'] == 'FAIL']; crash = crash or r['crash']
                    if fails: break
                if not fails and jenis == 'M' and m[0].split()[0] in ('M22', 'M28', 'M18', 'M30', 'M9', 'M29'):
                    asli = (MIG / CAND).read_text()
                    (MIG / CAND).write_text(t)
                    try:
                        x = rata_rata(db) + balapan(db) + acak(db, 25)[0]
                    finally:
                        (MIG / CAND).write_text(asli)
                    fails = [z['name'] for z in x if z['status'] == 'FAIL']
                out['mutants'].append({'mutant': m[0], 'killed': bool(fails), 'fails': fails[:4], 'crash': crash}); print('MATI ' if fails else 'HIDUP', m[0], fails[:2], crash[:200], flush=True)
        ok = all(m['killed'] for m in out['mutants']); semua = []
    else:
        semua = []
        for nm, langkah in (('migrasi dulu', ['M', 'H', 'A']), ('riwayat dulu', ['A', 'M', 'H']), ('riwayat di antara', ['M', 'A', 'H'])):
            r = uji(db, 'green', langkah); ok &= not r['crash'] and len(r['res']) > 100
            semua += [{**x, 'name': nm + ': ' + x['name']} for x in r['res']]
            if r['crash']: semua.append({'status': 'FAIL', 'name': nm, 'detail': r['crash']})
        semua += rata_rata(db) + balapan(db)

        def cek(n, c, d=''): semua.append({'status': 'PASS' if c else 'FAIL', 'name': n, 'detail': '' if c else str(d)[:300]})
        r = uji(db, 'green', ['A', 'M'])
        cek('P1 riwayat belum diisi: koreksi barang lama ditolak semua', not r['crash'] and not any(x['status'] == 'PASS' and x['name'].endswith('jurnal per cabang') for x in r['res']), r['crash'])
        clone(db, 'pasang'); fase(db, 'pasang', A); s0 = psql(db, SIDIK, 'pasang')[1]; rc, err = pasang(db, 'pasang')
        cek('P2 memasang dua migrasi tidak mengubah stok, jurnal, struk, koreksi', rc == 0 and psql(db, SIDIK, 'pasang')[1] == s0, err)
        rc, err = pasang(db, 'pasang'); cek('P3 pasang dua kali ditolak', rc != 0 and 'HPP_IKUT_PRASYARAT' in err, err)
        rc, _, err = psql(db, 'begin;' + (MIG / RIWAYAT).read_text() + 'commit;', 'pasang'); cek('P4 isi riwayat dua kali ditolak', rc != 0 and 'HPP_RIWAYAT_PRASYARAT' in err, err)
        for i, (fn, dari, ke) in enumerate(((FN, 'Koreksi harga faktur hanya oleh OWNER', 'Koreksi harga faktur hanya oleh OWNER!'), ('public.unit_posted_sale_source_immutable()', 'Induk rincian penjualan', 'Induk  rincian penjualan'), ('public.guard_posted_sale_movement()', 'Mutasi stok penjualan', 'Mutasi  stok penjualan'))):
            clone(db, 'drift'); rc, _, err = psql(db, f"do $m$begin execute replace(pg_get_functiondef('{fn}'::regprocedure),'{dari}','{ke}');end$m$;", 'drift'); assert rc == 0, err
            rc, err = pasang(db, 'drift'); cek(f'P5.{i} definisi {fn.split("(")[0]} berubah: pemasangan ditolak', rc != 0 and 'HPP_IKUT_PRASYARAT' in err, err)
        clone(db, 'drift'); rc, _, err = psql(db, 'begin;' + (MIG / RIWAYAT).read_text() + 'commit;', 'drift'); cek('P6 riwayat tanpa migrasi pertama ditolak', rc != 0 and 'pasang 20261231910000' in err, err)
    out['n_pass'] = sum(x['status'] == 'PASS' for x in semua); gagal = [x for x in semua if x['status'] == 'FAIL']; out['n_fail'] = len(gagal); out['results'] = semua
    if a.json: Path(a.json).write_text(json.dumps(out, indent=1, ensure_ascii=False))
    for x in gagal[:60]: print('FAIL', x['name'], '|', x['detail'][:300])
    print('PASS', out['n_pass'], 'FAIL', out['n_fail'])
    if not a.baseline and not a.mutants: ok &= not gagal
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    main()
