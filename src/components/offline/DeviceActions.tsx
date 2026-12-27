"use client";

import { changeDeviceAction } from "@/app/actions/offline";
import { ConfirmAction } from "@/components/purchases/controls";
import { Notice, primarySmall, useRunner } from "@/components/workspace/ui";

export function DeviceActions({ slug, id, name, status, heldPairs }: { slug: string; id: string; name: string; status: string; heldPairs: number }) {
  const { pending, result, run } = useRunner();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "pending" && (
        <button type="button" disabled={pending} onClick={() => run(() => changeDeviceAction(slug, id, "approve"))} className={primarySmall}>
          Approve<span className="sr-only"> {name}</span>
        </button>
      )}
      {(status === "active" || status === "pending") && (
        <ConfirmAction
          label={status === "pending" ? "Refuse" : "Revoke"}
          tone="danger"
          title={`Revoke ${name}?`}
          confirmLabel="Revoke"
          body={
            <div className="grid gap-2">
              <p>It stops the next time it is online. If it has no internet now, it cannot be told: it can go on billing until its authorization ends.</p>
              <p>Bills it still holds are not lost. They come to you for review.</p>
            </div>
          }
          action={() => changeDeviceAction(slug, id, "revoke")}
        />
      )}
      {status === "revoked" && <ConfirmAction label="Allow again" title={`Allow ${name} again?`} confirmLabel="Allow" body="It may bill offline again as soon as it has been online." action={() => changeDeviceAction(slug, id, "restore")} />}
      {status !== "active" && heldPairs > 0 && (
        <ConfirmAction label="Release its pairs" title={`Put ${heldPairs} pairs back in general stock?`} confirmLabel="Release" body="Anyone can then sell them. If this counter still holds bills for these pairs, those bills may need review when it comes back." action={() => changeDeviceAction(slug, id, "release")} />
      )}
      {result && !result.ok && <Notice result={result} />}
    </div>
  );
}
