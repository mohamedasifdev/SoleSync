export function offlineTabs(slug: string, o: { review: number; canReview: boolean; owner: boolean }) {
  const base = `/w/${slug}/offline`;
  return [
    { key: "center", label: "This device", href: base },
    { key: "review", label: `${o.canReview ? "Bills to review" : "My offline bills"}${o.review ? ` (${o.review})` : ""}`, href: `${base}/review` },
    ...(o.owner ? [{ key: "counters", label: "Counters and settings", href: `${base}/counters` }] : []),
  ];
}
