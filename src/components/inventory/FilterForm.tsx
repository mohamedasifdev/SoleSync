"use client";

import Form from "next/form";
import type { ReactNode } from "react";

/**
 * A GET form for list filters: the filters live in the URL (shareable,
 * back-button friendly), submission is a client-side navigation, and a
 * change to any select applies at once. Works without JavaScript too.
 */
export function FilterForm({ action, children, className }: { action: string; children: ReactNode; className?: string }) {
  return (
    <Form
      action={action}
      className={className}
      onChange={(e) => {
        const t = e.target as HTMLElement;
        if (t instanceof HTMLSelectElement || (t instanceof HTMLInputElement && (t.type === "date" || t.type === "radio"))) t.form?.requestSubmit();
      }}
    >
      {children}
    </Form>
  );
}
