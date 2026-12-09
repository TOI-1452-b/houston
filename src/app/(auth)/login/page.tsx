import type { Metadata } from "next";
import { AuthFrame, AuthTitle, Notice } from "@/components/auth/AuthFrame";
import { SetupWindowTime } from "@/components/auth/SetupWindowTime";
import { safeNext } from "@/server/auth/rules";
import { getSetupWindow, isSetupComplete, isSetupWindowOpen } from "@/server/auth/state";
import { LoginForm } from "./LoginForm";

export const metadata: Metadata = { title: "Sign in · Command Center" };

const Cred = ({ children }: { children: React.ReactNode }) => (
  <code className="text-text font-mono" translate="no">
    {children}
  </code>
);

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const sp = await searchParams;
  const done = await isSetupComplete();
  const [open, window] = done ? [false, null] : await Promise.all([isSetupWindowOpen(), getSetupWindow()]);
  const next = safeNext(sp.next, done ? "/" : "/setup");

  return (
    <AuthFrame>
      <AuthTitle
        title={done ? "Sign in" : "Welcome to Command Center"}
        summary={done ? undefined : "Sign in once with the setup login to create your own account."}
      />
      {sp.reset === "1" && (
        <Notice tone="ok" title="Password changed">
          Sign in with your new password. Other devices were signed out.
        </Notice>
      )}
      {sp.verified === "1" && <Notice tone="ok" title="Email verified" />}
      {sp.signedout === "1" && <Notice tone="ok" title="You're signed out" />}
      {!done &&
        (open && window ? (
          <Notice title="First start">
            Sign in with <Cred>admin</Cred> and password <Cred>admin</Cred>. This setup login works until{" "}
            <SetupWindowTime iso={window.end.toISOString()} />.
          </Notice>
        ) : (
          <Notice title="The setup login has closed">
            It works for 30 minutes after each start. Restart the container to open it again; your progress is kept.
            Already verified your own account? Sign in with it below.
          </Notice>
        ))}
      <LoginForm next={next} setupDone={done} />
    </AuthFrame>
  );
}
