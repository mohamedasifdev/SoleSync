import { connection } from "next/server";
import { googleEnabled } from "@/auth";
import { Divider } from "./fields";
import { GoogleButton } from "./GoogleButton";

/** Reads Google availability at request time, so it follows the deployed env, not the build env. */
export async function GoogleSection({ callbackUrl, dividerLabel }: { callbackUrl?: string | null; dividerLabel: string }) {
  await connection();
  return (
    <div className="space-y-6">
      <GoogleButton enabled={googleEnabled} callbackUrl={callbackUrl} />
      <Divider label={dividerLabel} />
    </div>
  );
}
