import { LogOut } from "lucide-react";
import { LogoutButton } from "@/components/auth/LogoutButton";
import { Container } from "@/components/ui/Container";
import { Logo } from "@/components/ui/Logo";

/** Header for signed-in pages. Logout is a POST server action (CSRF-safe), not a link. */
export function AppHeader() {
  return (
    <header className="border-b border-line bg-white/80 backdrop-blur-md">
      <Container className="flex h-16 items-center justify-between">
        <Logo eager />
        <LogoutButton className="inline-flex h-10 items-center gap-2 rounded-full px-4 text-sm font-semibold text-ink-soft transition-colors hover:bg-mint-100 hover:text-forest-900">
          <LogOut className="size-4" aria-hidden="true" />
          Log out
        </LogoutButton>
      </Container>
    </header>
  );
}
