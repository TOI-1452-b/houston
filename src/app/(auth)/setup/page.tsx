import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthFrame, Notice } from "@/components/auth/AuthFrame";
import { requireSetupOpen } from "@/server/auth/session";
import { loadStatus } from "./status";
import { Wizard } from "./Wizard";

export const metadata: Metadata = { title: "Setup · Command Center" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  await requireSetupOpen();
  const status = await loadStatus();
  if (status.viewer === "none") redirect("/login?next=/setup");
  return (
    <AuthFrame wide>
      <div className="flex flex-col gap-2">
        <span className="lbl">First start</span>
        <h1 className="big text-[40px]">Set up your Command Center</h1>
      </div>
      {status.viewer === "bootstrap" && (
        <Notice tone="accent">You are using the default login. It will be deleted when setup is done.</Notice>
      )}
      <Wizard key={`${status.step}-${status.viewer}`} status={status} />
    </AuthFrame>
  );
}
