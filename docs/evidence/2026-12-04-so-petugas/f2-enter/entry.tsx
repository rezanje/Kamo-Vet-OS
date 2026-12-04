import { createRoot } from "react-dom/client";
import { PetugasPicker } from "@/components/PetugasPicker";

// Halaman uji: PetugasPicker NYATA di dalam <form> seperti /kasir/opname/baru. Setiap pengiriman form dicatat di window.__submits.
declare global { interface Window { __submits: number; } }
window.__submits = 0;
const calon = [
  { user_id: "10000000-0000-4000-8000-00000000000a", full_name: "Santhi Yanithasari", role: "ADMIN" },
  { user_id: "10000000-0000-4000-8000-00000000000b", full_name: "Dimas Cahyana", role: "STAFF" },
];
function App() {
  return (
    <form id="so" onSubmit={(e) => { e.preventDefault(); window.__submits += 1; }}>
      <input name="penanggung_jawab" defaultValue="x" />
      <PetugasPicker calon={calon} kategori={[{ id: "20000000-0000-4000-8000-000000000001", name: "Makanan kucing" }]} />
      <button type="submit" id="buat">Buat perintah</button>
    </form>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
