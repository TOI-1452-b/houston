import { AuthFrame, AuthTitle } from "@/components/auth/AuthFrame";
import { PillLink } from "@/components/ui/primitives";

/** /setup after setup is done (VITA-114: the page no longer exists; status stays 404). */
export default function SetupNotFound() {
  return (
    <AuthFrame>
      <AuthTitle
        title="Setup is already done"
        summary="This page only exists during the first start. Your Command Center is ready."
      />
      <div className="flex flex-wrap gap-2">
        <PillLink href="/" variant="primary">
          Open Command Center
        </PillLink>
      </div>
    </AuthFrame>
  );
}
