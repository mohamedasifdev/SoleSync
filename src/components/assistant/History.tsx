"use client";

import { MessageSquarePlus, Pencil, Search, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Dialog } from "@/components/inventory/kit";
import { dangerSmall, inputClass, primarySmall, secondarySmall } from "@/components/workspace/styles";
import type { ConversationRow } from "@/lib/ai/types";
import { cn } from "@/lib/cn";
import { call } from "./api";

type Page = { rows: ConversationRow[]; next: string | null };

/** The person's own conversations. Nobody else can open them, not even the owner. */
export function useHistory(slug: string, first: Page) {
  const [page, setPage] = useState<Page>(first);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const asked = useRef(0);
  const load = async (query: string, before?: string) => {
    const mine = ++asked.current;
    try {
      const r = await call<Page>(slug, "list", { ...(query ? { q: query } : {}), ...(before ? { before } : {}) });
      if (mine !== asked.current) return;
      setError("");
      setPage((p) => (before ? { rows: [...p.rows, ...r.rows.filter((x) => !p.rows.some((y) => y.id === x.id))], next: r.next } : r));
    } catch (e) {
      if (mine === asked.current) setError((e as Error).message);
    }
  };
  return {
    page, q, error,
    search: (v: string) => {
      setQ(v);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void load(v.trim()), 300);
    },
    more: () => page.next && void load(q.trim(), page.next),
    /** A conversation was begun or went on: it moves to the top. */
    touch: (c: ConversationRow) =>
      setPage((p) => {
        const old = p.rows.find((r) => r.id === c.id);
        if (!old && !c.title) return p;
        return { ...p, rows: [{ ...c, title: c.title || old!.title }, ...p.rows.filter((r) => r.id !== c.id)] };
      }),
    rename: async (id: string, title: string) => {
      await call(slug, "rename", { id, title });
      setPage((p) => ({ ...p, rows: p.rows.map((r) => (r.id === id ? { ...r, title } : r)) }));
    },
    remove: async (id: string) => {
      await call(slug, "delete", { id });
      setPage((p) => ({ ...p, rows: p.rows.filter((r) => r.id !== id) }));
    },
    clear: async () => {
      await call(slug, "clear");
      setPage({ rows: [], next: null });
    },
  };
}
export type HistoryState = ReturnType<typeof useHistory>;

const day = (iso: string) => {
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(days > 300 ? { year: "numeric" } : {}) });
};

type Doing = { kind: "rename" | "delete"; row: ConversationRow } | { kind: "clear" } | null;

export function History({ history, current, retentionDays, onOpen, onNew, onGone }: { history: HistoryState; current: string | null; retentionDays: number; onOpen: (id: string) => void; onNew: () => void; /** The conversation on the screen no longer exists. */ onGone: () => void }) {
  const [doing, setDoing] = useState<Doing>(null);
  const [title, setTitle] = useState("");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const { page } = history;
  const begin = (d: Doing) => {
    setProblem("");
    setTitle(d && d.kind === "rename" ? d.row.title : "");
    setDoing(d);
  };
  const go = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!doing) return;
    setPending(true);
    setProblem("");
    try {
      if (doing.kind === "rename") await history.rename(doing.row.id, title.trim());
      else if (doing.kind === "delete") await history.remove(doing.row.id);
      else await history.clear();
      if (doing.kind === "clear" || (doing.kind === "delete" && doing.row.id === current)) onGone();
      setDoing(null);
    } catch (e) {
      setProblem((e as Error).message);
    }
    setPending(false);
  };
  const icon = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-white hover:text-ink focus-visible:outline-2 focus-visible:outline-mint-500";
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <button type="button" onClick={onNew} className={cn(primarySmall, "h-11 w-full")}>
        <MessageSquarePlus className="size-4" aria-hidden="true" /> New conversation
      </button>
      <div className="relative">
        <Search className="pointer-events-none absolute start-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input type="search" value={history.q} onChange={(e) => history.search(e.target.value)} maxLength={60} placeholder="Search your questions" aria-label="Search your questions" className={cn(inputClass, "h-10 ps-10")} />
      </div>
      {history.error && <p className="text-sm text-critical">{history.error}</p>}
      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1">
        {page.rows.length === 0 ? (
          <p className="py-6 text-sm text-muted">{history.q ? "No conversation matches." : "Your conversations will be listed here."}</p>
        ) : (
          <ul className="grid grid-cols-[minmax(0,1fr)] gap-0.5" aria-label="Conversations">
            {page.rows.map((r) => (
              <li key={r.id} className={cn("group flex min-w-0 items-center rounded-2xl", r.id === current ? "bg-mint-200/70" : "hover:bg-white/80")}>
                <button type="button" onClick={() => onOpen(r.id)} aria-current={r.id === current ? "true" : undefined} className="min-w-0 flex-1 rounded-2xl px-3 py-2 text-start focus-visible:outline-2 focus-visible:outline-mint-500">
                  <span className="block truncate text-sm font-semibold text-ink">{r.title}</span>
                  <span className="block text-xs text-muted" suppressHydrationWarning>
                    {day(r.lastAt)}
                  </span>
                </button>
                {/* Out of the way until needed, so a title gets the whole line. A screen without a mouse always shows them. */}
                <span className="flex pe-1 lg:pointer-fine:hidden lg:pointer-fine:group-focus-within:flex lg:pointer-fine:group-hover:flex">
                  <button type="button" onClick={() => begin({ kind: "rename", row: r })} aria-label={`Rename ${r.title}`} className={icon}>
                    <Pencil className="size-4" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => begin({ kind: "delete", row: r })} aria-label={`Delete ${r.title}`} className={icon}>
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {page.next && (
          <button type="button" onClick={history.more} className={cn(secondarySmall, "mt-2 w-full")}>
            Show older
          </button>
        )}
      </div>
      <div className="text-xs text-muted">
        Only you can see these. They are deleted {retentionDays} days after the last message.
        {page.rows.length > 0 && (
          <button type="button" onClick={() => begin({ kind: "clear" })} className="mt-1 block min-h-8 rounded font-semibold text-critical underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-mint-500">
            Delete all conversations
          </button>
        )}
      </div>
      <Dialog
        open={doing !== null}
        onClose={() => setDoing(null)}
        size="sm"
        title={doing?.kind === "rename" ? "Rename conversation" : doing?.kind === "clear" ? "Delete all conversations?" : "Delete this conversation?"}
        footer={
          <>
            <button type="button" onClick={() => setDoing(null)} className={secondarySmall}>
              Cancel
            </button>
            <button type="button" onClick={() => void go()} disabled={pending || (doing?.kind === "rename" && !title.trim())} className={doing?.kind === "rename" ? primarySmall : cn(dangerSmall, "ring-1 ring-critical/30")}>
              {doing?.kind === "rename" ? "Rename" : "Delete"}
            </button>
          </>
        }
      >
        {doing?.kind === "rename" ? (
          <form onSubmit={(e) => void go(e)}>
            <input data-autofocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} aria-label="Name" className={inputClass} />
          </form>
        ) : (
          <p className="text-sm text-ink-soft">{doing?.kind === "clear" ? "Every question and answer of yours in this shop is deleted. Your shop's records are not touched." : `"${doing?.kind === "delete" ? doing.row.title : ""}" and its answers are deleted. Your shop's records are not touched.`}</p>
        )}
        {problem && <p className="mt-3 text-sm text-critical">{problem}</p>}
      </Dialog>
    </div>
  );
}
