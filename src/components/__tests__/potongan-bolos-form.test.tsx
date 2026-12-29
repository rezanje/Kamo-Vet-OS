// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { PotonganBolos } from "@/app/(app)/pengaturan/gaji/PotonganBolos";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("nominal hanya diminta saat memilih nominal tetap", async () => {
  const box = document.body.appendChild(document.createElement("div")), root = createRoot(box);
  await act(async () => root.render(<PotonganBolos cara="" nominal="" />));
  const pilih = box.querySelector("select")!, nominal = () => box.querySelector('input[name="bolos_per_hari"]');
  const ganti = (v: string) => act(async () => { pilih.value = v; pilih.dispatchEvent(new Event("change", { bubbles: true })); });
  expect(pilih.checkValidity()).toBe(false); expect(nominal()).toBeNull();
  await ganti("prorata"); expect(pilih.checkValidity()).toBe(true); expect(nominal()).toBeNull(); expect(box.textContent).toContain("Rp 100.000 per hari bolos");
  await ganti("nominal"); expect(nominal()).not.toBeNull();
  await act(async () => root.unmount());
});
