import type { Metadata } from "next";
import { AccessDenied } from "@/components/workspace/AccessDenied";

export const metadata: Metadata = { title: "Access denied", robots: { index: false } };

export default function Forbidden() {
  return <AccessDenied />;
}
