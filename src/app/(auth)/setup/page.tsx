import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthFrame, AuthTitle } from "@/components/auth/AuthFrame";
import { requireSetupOpen } from "@/server/auth/session";
import { loadStatus } from "./status";
import { SetupAside, Wizard } from "./Wizard";

export const metadata: Metadata = { title: "Setup · Command Center" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  await requireSetupOpen();
  const status = await loadStatus();
  if (status.viewer === "none") redirect("/login?next=/setup");
  return (
    <AuthFrame wide aside={<SetupAside status={status} />}>
      <AuthTitle
        title="Set up Command Center"
        summary="Six short steps, about five minutes. You can change everything later in Settings."
      />
      <Wizard key={`${status.step}-${status.viewer}`} status={status} />
    </AuthFrame>
  );
}
