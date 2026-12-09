import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ login: vi.fn() }));
vi.mock("@/components/SubmitButton", () => ({ SubmitButton: () => null }));
vi.mock("@/components/PasswordInput", () => ({ PasswordInput: () => null }));

import LoginPage from "./page";

// Halaman login dibuka tanpa login: nama dan logo perusahaan = Kamo Group.
describe("halaman login", () => {
  it("menampilkan logo Kamo Group dan nama Kamo Group, bukan merek lama", async () => {
    const h = renderToStaticMarkup(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(h).toContain('src="/kamo-logo.png"');
    expect(h).toContain('alt="Kamo Group"');
    expect(h).toContain("Masuk ke platform Kamo Group");
    expect(h).not.toMatch(/PET CARE/i);
    expect(h).not.toContain(">VetOS<");
  });
});
