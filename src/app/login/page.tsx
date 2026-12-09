import { login } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";
import { PasswordInput } from "@/components/PasswordInput";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <main
      style={{
        minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24,
        background: "linear-gradient(160deg, #eef4ff 0%, #f6faff 55%, #eaf6f0 100%)",
      }}
    >
      <form action={login} className="card" style={{ width: "100%", maxWidth: 380, padding: 0, overflow: "hidden" }}>
        <div style={{ background: "#fff", borderBottom: "3px solid var(--posb)", padding: "24px 28px 18px", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/kamo-logo.png" alt="Kamo Group" width={180} height={84} style={{ display: "block", width: 180, height: "auto" }} />
          <div style={{ fontSize: 12, color: "var(--tm)" }}>Masuk ke platform Kamo Group</div>
        </div>

        <div style={{ padding: "24px 28px 28px", display: "flex", flexDirection: "column", gap: 14 }}>
          {error && (
            <div className="p2ban" style={{ background: "#fef2f2", border: ".5px solid #fca5a5", color: "#b91c1c", margin: 0 }}>
              <i className="ti ti-alert-circle" /> {error}
            </div>
          )}

          <div className="fg">
            <label className="flab">Email</label>
            <input className="fi" name="email" type="email" required placeholder="nama@vetos.local" />
          </div>

          <div className="fg">
            <label className="flab">Password</label>
            <PasswordInput name="password" required placeholder="••••••••" autoComplete="current-password" />
          </div>

          <SubmitButton className="btn-acc" style={{ width: "100%", justifyContent: "center", background: "var(--posb)", padding: "10px 0", fontSize: 13 }} pendingText="Masuk…">
            Masuk
          </SubmitButton>

          {/* Akun dibuat oleh admin di Pengaturan → Manajemen Pengguna. */}
          <p style={{ fontSize: 10, color: "var(--td)", textAlign: "center", margin: 0 }}>
            Lupa password atau belum punya akun? Hubungi admin Kamo Group.
          </p>

        </div>
      </form>
    </main>
  );
}
