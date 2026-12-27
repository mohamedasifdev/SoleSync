import type { ReactNode } from "react";

/**
 * The words of an answer. Only paragraphs, lists and bold are drawn; anything
 * else a model writes, such as HTML, links or images, stays plain text.
 */
function bold(text: string): ReactNode[] {
  return text.split(/\*\*([^*\n]+)\*\*/).map((part, i) => (i % 2 ? <strong key={i} className="font-bold text-ink">{part}</strong> : part));
}

export function Answer({ text }: { text: string }) {
  const blocks: { list: "ul" | "ol" | null; lines: string[] }[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/^#{1,6}\s+/, "").trimEnd();
    const list = /^\s*[-*•]\s+/.test(line) ? "ul" : /^\s*\d{1,2}[.)]\s+/.test(line) ? "ol" : null;
    const words = list ? line.replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/, "") : line;
    const last = blocks.at(-1);
    if (!words.trim()) {
      // An empty line ends a paragraph; a list goes on over it.
      if (last && !last.list && last.lines.length) blocks.push({ list: null, lines: [] });
    } else if (last && last.list === list && (list || last.lines.length)) last.lines.push(words);
    else if (last && !last.lines.length) Object.assign(last, { list, lines: [words] });
    else blocks.push({ list, lines: [words] });
  }
  return (
    <div className="grid gap-2.5 leading-relaxed break-words text-ink-soft">
      {blocks.filter((b) => b.lines.length).map((b, i) =>
        b.list ? (
          <b.list key={i} className={b.list === "ul" ? "grid list-disc gap-1 ps-5" : "grid list-decimal gap-1 ps-5"}>
            {b.lines.map((l, j) => (
              <li key={j} className="ps-0.5 marker:text-muted">
                {bold(l)}
              </li>
            ))}
          </b.list>
        ) : (
          <p key={i}>
            {b.lines.map((l, j) => (
              <span key={j}>
                {j > 0 && <br />}
                {bold(l)}
              </span>
            ))}
          </p>
        ),
      )}
    </div>
  );
}
