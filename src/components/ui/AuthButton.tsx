import { ArrowRight } from "lucide-react";
import type { ComponentProps } from "react";
import { ButtonLink } from "./Button";

type AuthButtonProps = Omit<ComponentProps<typeof ButtonLink>, "href" | "children"> & {
  action: "login" | "signup";
  label?: string;
  withArrow?: boolean;
};

const routes = { login: "/login", signup: "/signup" } as const;

/** Landing page entry points into authentication. */
export function AuthButton({ action, label, withArrow = false, ...props }: AuthButtonProps) {
  const text = label ?? (action === "login" ? "Login" : "Get Started");
  return (
    <ButtonLink href={routes[action]} {...props}>
      {text}
      {withArrow && <ArrowRight className="size-4" aria-hidden="true" />}
    </ButtonLink>
  );
}
