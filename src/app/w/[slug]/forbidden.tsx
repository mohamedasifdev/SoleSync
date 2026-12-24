import { AccessDenied } from "@/components/workspace/AccessDenied";

/** A page inside a workspace the user belongs to, but not allowed for their role. */
export default function WorkspaceForbidden() {
  return <AccessDenied inWorkspace />;
}
