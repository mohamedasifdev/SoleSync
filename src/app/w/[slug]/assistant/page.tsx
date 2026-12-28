import type { Metadata } from "next";
import { Suspense } from "react";
import { AssistantPage } from "@/components/assistant/AssistantPage";
import { Closed } from "@/components/assistant/Closed";
import { LoadingPanel } from "@/components/ui/LatticeLoader";
import { openAssistant } from "@/lib/ai/service";
import { readConversation } from "@/lib/ai/store";
import { requireWorkspace } from "@/lib/rbac/context";
import { first } from "@/lib/search-params";

export const metadata: Metadata = { title: "AI assistant", robots: { index: false } };

export default function Page(props: PageProps<"/w/[slug]/assistant">) {
  return (
    // As high as the window below the top bar, so the box to write in stays in sight.
    <main id="main" className="flex h-[calc(100dvh-4.3125rem)] min-h-0 flex-col">
      <Suspense fallback={<LoadingPanel className="m-4 flex-1" />}>
        <Assistant {...props} />
      </Suspense>
    </main>
  );
}

async function Assistant({ params, searchParams }: PageProps<"/w/[slug]/assistant">) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { ctx } = await requireWorkspace(slug, "ai.use");
  const opening = await openAssistant(ctx);
  if (opening.state === "off" || opening.state === "role") return <Closed slug={ctx.shop.slug} state={opening.state} canManage={opening.canManage} />;
  const id = first(query.c);
  return <AssistantPage slug={ctx.shop.slug} opening={opening} initial={id ? await readConversation(ctx, id) : null} voice={first(query.voice) === "1"} />;
}
