"use server";

import { createClient } from "@/lib/supabase/server";

/** Tandai satu pengumuman sudah dipahami akun yang sedang login. false = belum tercatat. */
export async function pahamiPengumuman(id: string): Promise<boolean> {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return false;
  const supabase = await createClient();
  const { error } = await supabase.rpc("pahami_pengumuman_fitur", { p_id: id });
  return !error;
}
