// notFound() inside the app (QA SHELL-10): the (app) layout around it already mounts ⌘K.
import { NotFoundPage } from "@/components/shell/NotFoundPage";

export const metadata = { title: "Not found · Command Center" };

export default function NotFound() {
  return <NotFoundPage />;
}
