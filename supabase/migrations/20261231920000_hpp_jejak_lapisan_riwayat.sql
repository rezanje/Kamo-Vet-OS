-- Isi riwayat jejak lapisan (clinic_private.stock_layer_flows) dari activity_log. Pasangan migrasi 20261231910000.
-- Hanya MENAMBAH baris di tabel jejak; stok, jurnal, dan struk tidak disentuh dan tabel stok tidak dikunci.
-- Yang tidak bisa dibuktikan dibiarkan tanpa pasangan: koreksi atas barang itu ditolak dengan pesan.
-- Membaca seluruh activity_log (terukur 62 detik di produksi 30 Des 2026); tidak mengunci tabel stok.
select set_config('statement_timeout','900000',true);
do $pre$
begin
 if to_regclass('clinic_private.stock_flow_batas') is null then raise exception 'HPP_RIWAYAT_PRASYARAT: pasang 20261231910000 lebih dulu';end if;
 if (select diisi_pada from clinic_private.stock_flow_batas where id for update) is not null then raise exception 'HPP_RIWAYAT_PRASYARAT: riwayat sudah diisi';end if;
end $pre$;

-- Satu mutasi memiliki semua perubahan lapisan gudang+barang itu yang tercatat sesudah mutasi sebelumnya dan di dalam
-- transaksi mutasi itu (occurred_at >= created_at mutasi). Jumlahnya harus sama persis; pengeluaran boleh lebih kecil (stok minus).
with kejadian as materialized (
 select a.id lid,l.warehouse_id w,l.item_id i,l.id layer_id,l.unit_cost kini,l.exp_date,a.occurred_at,(a.after_state->>'qty_left')::numeric-(a.before_state->>'qty_left')::numeric d,
  null::uuid move_id,null::numeric qty,null::timestamptz mulai
 from public.activity_log a join public.stock_layers l on l.id=a.row_id::uuid
 where a.row_entity='stock_layers' and a.action='update' and 'qty_left'=any(a.changed_fields) and a.id<=(select log_id from clinic_private.stock_flow_batas)
 union all
 select a.id,m.warehouse_id,m.item_id,null,null,null,null,null,m.id,m.qty,m.created_at
 from public.activity_log a join public.stock_moves m on m.id=a.row_id::uuid
 where a.row_entity='stock_moves' and a.action='create' and m.qty<>0 and a.id<=(select log_id from clinic_private.stock_flow_batas)
), urut as (
 select k.*,count(k.move_id) over(partition by k.w,k.i order by k.lid desc) n from kejadian k
), milik as (
 select u.*,first_value(u.move_id) over g mid,first_value(u.qty) over g mqty,first_value(u.mulai) over g mmulai from urut u window g as (partition by u.w,u.i,u.n order by u.lid desc)
), jumlah as (
 select x.*,sum(x.d) filter (where x.occurred_at>=x.mmulai) over(partition by x.mid) s from milik x where x.layer_id is not null
)
insert into clinic_private.stock_layer_flows(txid,layer_id,warehouse_id,item_id,delta,unit_cost,exp_date,move_id,asal,created_at)
select 0,j.layer_id,j.w,j.i,j.d,j.kini,j.exp_date,
 case when j.occurred_at>=j.mmulai and (j.s=j.mqty or (j.mqty<0 and j.s<0 and j.s>j.mqty)) then j.mid end,'log',j.occurred_at
from jumlah j where j.d<>0 order by j.lid;

-- Harga lapisan pada saat diambil (lapisan yang harganya pernah diubah sesudahnya).
update clinic_private.stock_layer_flows f set unit_cost=x.lama from (
 select f2.id,(select (a.before_state->>'unit_cost')::numeric from public.activity_log a where a.row_entity='stock_layers' and a.row_id=f2.layer_id::text and a.action='update'
   and 'unit_cost'=any(a.changed_fields) and a.occurred_at>f2.created_at order by a.id limit 1) lama
 from clinic_private.stock_layer_flows f2 where f2.asal='log' and f2.layer_id in (select a.row_id::uuid from public.activity_log a where a.row_entity='stock_layers' and a.action='update' and 'unit_cost'=any(a.changed_fields))) x
 where x.id=f.id and x.lama is not null and x.lama is distinct from f.unit_cost;

-- Lapisan anak kiriman: urutan pembuatan di gudang tujuan = urutan pengambilan; satu saja tidak cocok, sisanya tidak dipasangkan.
with keluar as materialized (
 select f.id,f.item_id,-f.delta q,f.unit_cost,f.exp_date,f.move_id,m.source,m.source_ref,m.warehouse_id w,a.id lid,row_number() over(partition by f.move_id order by f.id) rn
 from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id
  join public.activity_log a on a.row_entity='stock_moves' and a.row_id=m.id::text and a.action='create'
 where f.delta<0 and f.asal='log' and clinic_private.stock_is_transfer(m.source)
), titik as materialized (
 select distinct k.item_id,k.source,coalesce(k.source_ref,'') ref,k.lid,k.move_id,k.w,null::uuid layer_id,null::numeric q,null::numeric unit_cost,null::date exp_date from keluar k
 union all
 select l.item_id,l.source,coalesce(l.source_ref,''),a.id,null,l.warehouse_id,l.id,(a.after_state->>'qty_in')::numeric,(a.after_state->>'unit_cost')::numeric,l.exp_date
 from public.stock_layers l join public.activity_log a on a.row_entity='stock_layers' and a.row_id=l.id::text and a.action='create'
 where clinic_private.stock_is_transfer(l.source) and a.id<=(select log_id from clinic_private.stock_flow_batas)
), grup as (
 select t.*,count(t.move_id) over(partition by t.item_id,t.source,t.ref order by t.lid) g from titik t
), induk as (
 select g.*,first_value(g.move_id) over(partition by g.item_id,g.source,g.ref,g.g order by g.lid) mid,first_value(g.w) over(partition by g.item_id,g.source,g.ref,g.g order by g.lid) mw from grup g
), pasang as (
 select i.*,row_number() over(partition by i.mid order by i.lid) rn from induk i where i.layer_id is not null and i.mid is not null and i.mw<>i.w
), cocok as (
 select k.id,p.layer_id,bool_and(p.layer_id is not null and p.q=k.q and p.unit_cost=k.unit_cost and p.exp_date is not distinct from k.exp_date) over(partition by k.move_id order by k.rn) ok
 from keluar k left join pasang p on p.mid=k.move_id and p.rn=k.rn
)
update clinic_private.stock_layer_flows f set child_layer_id=c.layer_id from cocok c where c.id=f.id and c.ok;

-- Lapisan yang dulu dipensiunkan koreksi faktur: pindah ke lapisan pengganti, bukan terpakai.
update clinic_private.stock_layer_flows f set jenis='ganti-lapisan',child_layer_id=x.baru from (
 select r.layer_id lama,(array_agg(n.id))[1] baru,(array_agg(n.qty_in))[1] q from public.purchase_invoice_correction_layers r join public.stock_layers rl on rl.id=r.layer_id
  join public.purchase_invoice_correction_layers k on k.correction_id=r.correction_id and k.role='created'
  join public.stock_layers n on n.id=k.layer_id and n.created_at=rl.created_at and n.warehouse_id=rl.warehouse_id and n.exp_date is not distinct from rl.exp_date
  where r.role='retired' group by r.correction_id,r.layer_id having count(*)=1) x
 where f.asal='log' and f.layer_id=x.lama and f.move_id is null and f.delta=-x.q and not exists(select 1 from clinic_private.stock_layer_flows o where o.child_layer_id=x.baru);

update clinic_private.stock_flow_batas set diisi_pada=now(),jumlah=(select count(*) from clinic_private.stock_layer_flows where asal='log'),
 tanpa_pasangan=(select count(*) from clinic_private.stock_layer_flows where asal='log' and move_id is null and jenis='mutasi') where id;
analyze clinic_private.stock_layer_flows;
do $post$ declare r record;begin
 select * into r from clinic_private.stock_flow_batas;
 raise notice 'HPP_IKUT riwayat: % jejak, % tanpa pasangan mutasi, % kiriman tanpa lapisan anak',r.jumlah,r.tanpa_pasangan,
  (select count(*) from clinic_private.stock_layer_flows f join public.stock_moves m on m.id=f.move_id where f.asal='log' and f.delta<0 and f.child_layer_id is null and clinic_private.stock_is_transfer(m.source));
end $post$;
