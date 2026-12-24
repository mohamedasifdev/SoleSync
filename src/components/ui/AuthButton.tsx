"use client";

import { ArrowRight } from "lucide-react";
import { Button } from "./Button";
import { useToast } from "./Toast";
import type { ComponentProps } from "react";

type AuthButtonProps = Omit<ComponentProps<typeof Button>, "onClick" | "children"> & {
  action: "login" | "signup";
  label?: string;
  withArrow?: boolean;
};

// Phase 1 placeholder: authentication is implemented in a later phase.
const messages = {
  login: "Sign in opens with the SoleSync beta. Authentication arrives in the next release.",
  signup: "Early access sign up opens in the next release. SoleSync is free during the beta.",
} as const;

export function AuthButton({ action, label, withArrow = false, ...props }: AuthButtonProps) {
  const { notify } = useToast();
  const text = label ?? (action === "login" ? "Login" : "Get Started");
  return (
    <Button onClick={() => notify(messages[action])} {...props}>
      {text}
      {withArrow && <ArrowRight className="size-4" aria-hidden="true" />}
    </Button>
  );
}
