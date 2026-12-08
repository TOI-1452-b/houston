import type { Metadata } from "next";
import { AuthFrame, Notice } from "@/components/auth/AuthFrame";
import { safeNext } from "@/server/auth/rules";
import { getSetupWindow, isSetupComplete, isSetupWindowOpen } from "@/server/auth/state";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in · Command Center" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const done = await isSetupComplete();
  const [open, window] = done ? [false, null] : await Promise.all([isSetupWindowOpen(), getSetupWindow()]);
  const until = window?.end.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const next = safeNext(sp.next, done ? "/" : "/setup");

  return (
    <AuthFrame>
      <div className="flex flex-col gap-2">
        <span className="lbl">{done ? "Welcome back" : "First start"}</span>
        <h1 className="big text-[40px]">Sign in</h1>
      </div>
      {sp.reset === "1" && <Notice tone="ok">Password changed. Sign in with your new password.</Notice>}
      {sp.verified === "1" && <Notice tone="ok">Email verified.</Notice>}
      {!done &&
        (open ? (
          <Notice>
            Setting up a new instance? Sign in with <b className="font-mono">admin</b> / <b className="font-mono">admin</b>. The
            setup login is open until <b className="font-mono">{until}</b>.
          </Notice>
        ) : (
          <Notice tone="accent">
            The setup login is closed (30 minutes after start). Restart the container to open a new window. If you already
            created and verified your account, sign in with it below.
          </Notice>
        ))}
      <LoginForm next={next} setupDone={done} />
    </AuthFrame>
  );
}
