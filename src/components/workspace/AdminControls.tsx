"use client";

import { setShopStatusAction, setUserStatusAction } from "@/app/actions/admin";
import { Notice, dangerSmall, secondarySmall, useRunner } from "./ui";

/** Suspend / reactivate a shop or account. The server checks the super admin role on every call. */
export function StatusToggle({ kind, id, name, active, disabled }: { kind: "shop" | "user"; id: string; name: string; active: boolean; disabled?: boolean }) {
  const { pending, result, run } = useRunner();
  const action = kind === "shop" ? setShopStatusAction : setUserStatusAction;
  const warning =
    kind === "shop"
      ? `Suspend ${name}? None of its members will be able to open the workspace until it is reactivated.`
      : `Suspend ${name}? They are signed out everywhere and cannot sign in until reactivated.`;
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending || disabled}
        onClick={() => {
          if (active && !confirm(warning)) return;
          run(() => action(id, !active));
        }}
        className={active ? dangerSmall : secondarySmall}
      >
        {pending ? "Saving…" : active ? "Suspend" : "Reactivate"}
      </button>
      {result && !result.ok && <Notice result={result} className="max-w-64 text-xs" />}
    </div>
  );
}
