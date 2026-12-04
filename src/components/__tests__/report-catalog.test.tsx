// @vitest-environment jsdom
import React,{act} from 'react';import{createRoot,type Root}from'react-dom/client';import{afterEach,beforeEach,expect,it,vi}from'vitest';import type{SupabaseClient}from'@supabase/supabase-js';import{clientFixture}from'@/lib/__tests__/fixtures/hpp-report-client';
const fixture=vi.hoisted(()=>({client:null as SupabaseClient|null}));vi.mock('@/lib/supabase/server',()=>({createClient:async()=>fixture.client}));vi.mock('next/link',()=>({default:({children,href,...p}:React.PropsWithChildren<{href:string}>)=><a href={href} {...p}>{children}</a>}));
vi.mock('@/components/ReportPresets',()=>({ReportPresets:()=> <aside data-private-report-presets>Konfigurasi pribadi</aside>}));
import Page from '@/app/(app)/laporan/page';
let root:Root|undefined,host:HTMLDivElement;
beforeEach(()=>{fixture.client=clientFixture().client;Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true})});afterEach(async()=>{if(root)await act(async()=>root!.unmount());host?.remove();root=undefined});
async function render(){host=document.createElement('div');document.body.append(host);root=createRoot(host);await act(async()=>root!.render(await Page()))}
async function search(value:string){const input=host.querySelector<HTMLInputElement>('input[aria-label="Cari laporan"]');expect(input).not.toBeNull();await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,value);input!.dispatchEvent(new Event('input',{bubbles:true}))})}
it('groups the existing reports and retains restricted HPP visibility',async()=>{await render();expect(host.querySelector('[data-private-report-presets]')).not.toBeNull();expect(host.querySelector('input[aria-label="Cari laporan"]')).not.toBeNull();expect(host.textContent).toContain('Keuangan');expect(host.textContent).toContain('Persediaan');expect(host.querySelector('a[href="/laporan/nilai-persediaan"]')).not.toBeNull();expect(host.querySelector('a[href="/laporan/hasil-opname"]')).not.toBeNull();expect(host.querySelector('a[href="/keuangan/neraca"]')).not.toBeNull();});
it('finds the requested History bank alias and a source absent from the old report tiles',async()=>{await render();await search('history bank');expect(host.querySelector('a[href="/kas-bank/rekening"]')).not.toBeNull();expect(host.querySelector('a[href="/keuangan/neraca"]')).toBeNull();await search('komisi');expect(host.querySelector('a[href="/penjualan/komisi"]')).not.toBeNull();});
it('labels known coverage gaps instead of claiming every requested report is finished',async()=>{await render();await search('pet hotel');expect(host.textContent).toContain('Pet Hotel belum tersedia');expect(host.querySelector('a[href="/laporan/rekap-klinik"]')).not.toBeNull();await search('SPT PPh');expect(host.textContent).toContain('Belum tersedia');expect(host.querySelector('a')).toBeNull();});
it('shows a restricted source as needing module access and never grants it through catalog links',async()=>{fixture.client=clientFixture({role:'FINANCE',modules:[{role:'FINANCE',module_id:'laporan'}]}).client;await render();await search('history bank');expect(host.textContent).toContain('Memerlukan akses modul');expect(host.querySelector('a[href="/kas-bank/rekening"]')).toBeNull();});
it('keeps HPP entry points absent for an ADMIN despite broad module access',async()=>{fixture.client=clientFixture({role:'ADMIN'}).client;await render();expect(host.querySelector('a[href="/laporan/nilai-persediaan"]')).toBeNull();expect(host.querySelector('a[href="/laporan/margin-racikan"]')).toBeNull();expect(host.querySelector('a[href="/laporan/hasil-opname"]')).toBeNull();});
it.each([{active:false},{anonymous:true},{errorTable:'role_modules'}])('fails closed when catalog authorization is unavailable: %j',async options=>{fixture.client=clientFixture(options).client;await render();expect(host.querySelector('[role=alert]')).not.toBeNull();expect(host.querySelector('a')).toBeNull();expect(host.querySelector('[data-private-report-presets]')).toBeNull();});
it('combines category and search filters and clears them together',async()=>{await render();const select=host.querySelector<HTMLSelectElement>('select[aria-label="Kategori laporan"]');expect(select).not.toBeNull();await act(async()=>{select!.value='Keuangan';select!.dispatchEvent(new Event('change',{bubbles:true}))});await search('neraca');expect(host.querySelector('a[href="/keuangan/neraca"]')).not.toBeNull();await act(async()=>host.querySelector<HTMLButtonElement>('button[type=button]')!.click());expect(host.querySelector('input')?.value).toBe('');expect(host.querySelector('select')?.value).toBe('');expect(host.querySelector('a[href="/laporan/rekap-klinik"]')).not.toBeNull();});
it('keeps a shared source visible in each category that requests it',async()=>{await render();const select=host.querySelector<HTMLSelectElement>('select[aria-label="Kategori laporan"]')!;await act(async()=>{select.value='Pembelian';select.dispatchEvent(new Event('change',{bubbles:true}))});await search('rincian faktur pembelian');expect(host.querySelector('a[href="/pembelian/faktur"]')).not.toBeNull();});
const ANOMALI='/laporan/jual-bawah-modal/anomali-bmhp';
it('Rincian BMHP: OWNER dan FINANCE melihat tombol pintas dan kotak laporan menuju halamannya',async()=>{
  for(const role of ['OWNER','FINANCE']){
    fixture.client=clientFixture({role,modules:[{role,module_id:'laporan'}]}).client;await render();
    expect(host.querySelector('[data-pintasan-baru] a[href="'+ANOMALI+'"]')?.textContent,role).toContain('Rincian BMHP (semua tindakan dengan komponen BMHP)');
    expect(host.querySelectorAll('a.tile[href="'+ANOMALI+'"]').length,role).toBe(1);
    await act(async()=>root!.unmount());host.remove();root=undefined;
  }
});
it('Rincian BMHP: akun tanpa modul laporan tidak mendapat tombol pintas maupun tautan (akses tidak dilebarkan)',async()=>{
  fixture.client=clientFixture({role:'FINANCE',modules:[{role:'FINANCE',module_id:'kas-bank'}]}).client;await render();
  expect(host.querySelector('[data-pintasan-baru]')).toBeNull();
  expect(host.querySelector('a[href="'+ANOMALI+'"]')).toBeNull();
});
