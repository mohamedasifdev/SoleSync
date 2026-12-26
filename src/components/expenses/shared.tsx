import { Pill } from "@/components/purchases/shared";
import type { ExpenseStatus } from "@/lib/expenses/constants";

export function ExpensePill({ status }: { status: ExpenseStatus }) {
  if (status === "approved") return <Pill kind="posted" label="Approved" />;
  if (status === "pending") return <Pill kind="unpaid" label="Waiting" />;
  return <Pill kind={status === "rejected" ? "void" : "cancelled"} label={status === "rejected" ? "Not approved" : undefined} />;
}

export function expenseTabs(slug: string, owner: boolean) {
  const base = `/w/${slug}/expenses`;
  return [
    { key: "list", label: "Expenses", href: base },
    ...(owner ? [{ key: "categories", label: "Categories", href: `${base}/categories` }] : []),
  ];
}
