// Dijumlah di database: membaca baris pelanggan dari aplikasi terpotong di 1.000 baris.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

export type PoinBeredar = { total: number; pelanggan: number };

/** null = gagal dibaca; layar menampilkan itu apa adanya, bukan 0. */
export async function bacaPoinBeredar(supabase: AnyClient): Promise<PoinBeredar | null> {
  const { data, error } = await supabase.rpc("poin_beredar");
  const baris = Array.isArray(data) ? data[0] : data;
  if (error || !baris) {
    console.error("Poin beredar gagal dibaca", error?.message);
    return null;
  }
  return { total: Number(baris.total), pelanggan: Number(baris.pelanggan) };
}
