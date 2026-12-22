import { brand } from "@/config/brand";
import { SignInForm } from "./sign-in-form";

export default function LoginPage() {
  return (
    <main style={{ padding: "1.5rem" }}>
      <h1 style={{ textAlign: "center" }}>{brand.name}</h1>
      <p className="muted" style={{ textAlign: "center" }}>{brand.tagline}</p>
      <SignInForm devMode={process.env.AUTH_MODE === "dev" && process.env.NODE_ENV !== "production"} />
    </main>
  );
}
