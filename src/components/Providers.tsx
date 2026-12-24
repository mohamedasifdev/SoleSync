"use client";

import { MotionConfig } from "framer-motion";
import type { ReactNode } from "react";
import { Cursor } from "@/components/ui/Cursor";
import { ToastProvider } from "@/components/ui/Toast";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        {children}
        <Cursor />
      </ToastProvider>
    </MotionConfig>
  );
}
