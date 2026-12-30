import { Galat, Judul, PipelineTab } from "@/components/followup-pipeline/PipelineTab";
import { DrafV3Panel } from "@/components/followup-pipeline/DrafV3Panel";
import { TemplateEditor, type TemplateBaris } from "@/components/followup-pipeline/TemplateEditor";
import { HALAMAN_PIPELINE } from "@/lib/followup-pipeline";
import { muat, muatStatus } from "@/lib/followup-pipeline-server";
import { createClient } from "@/lib/supabase/server";
import { templatePratinjauAksi, templateRiwayatAksi, templateSimpanAksi } from "../actions";

// Template pesan: Owner/Admin Umum menyunting; Admin pusat melihat. Naskah ini juga dipakai tombol WhatsApp di halaman CRM > Follow up pelanggan yang lama (L_*), dengan teks lama sebagai cadangan.
export default async function TemplatePage() {
  const supabase = await createClient();
  const st = await muatStatus(supabase);
  // Layar ini tidak bergantung pada menu dinyalakan: Owner perlu merapikan naskah sebelum menyalakan.
  if (!st.ok || !st.data.boleh_ringkasan) return (<><Judul teks="Template pesan" balik={HALAMAN_PIPELINE} /><Galat pesan={st.ok ? "Hanya untuk Owner, Admin Umum, dan Admin pusat." : st.pesan} /></>);
  const k = await muat<{ template: TemplateBaris[]; cabang: { cabang_id: string; nama: string; aktif: boolean }[] }>(supabase, "followup_konfigurasi");
  return (
    <>
      <Judul teks="Template pesan" balik={HALAMAN_PIPELINE} />
      <PipelineTab aktif="template" manajer={st.data.boleh_kelola} ringkasan={st.data.boleh_ringkasan} owner={st.data.level === "owner"} />
      {!k.ok && <Galat pesan={k.pesan} />}
      {k.ok && <TemplateEditor templates={k.data.template} cabang={k.data.cabang} boleh={st.data.boleh_edit_naskah} simpan={templateSimpanAksi} pratinjau={templatePratinjauAksi} riwayat={templateRiwayatAksi} />}
      <DrafV3Panel />
    </>
  );
}
