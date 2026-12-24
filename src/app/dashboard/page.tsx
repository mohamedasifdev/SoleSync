import { redirect } from "next/navigation";

/** The Phase 2 placeholder moved: shops now live at /workspace. */
export default function DashboardPage(): never {
  redirect("/workspace");
}
