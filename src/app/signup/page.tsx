import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AuthShell, authLinkClass } from "@/components/auth/AuthShell";
import { SignUpForm } from "@/components/auth/forms";
import { GoogleSection } from "@/components/auth/GoogleSection";

export const metadata: Metadata = { title: "Create your account", robots: { index: false } };

export default function SignUpPage() {
  return (
    <AuthShell
      title="Create your account"
      description="Join the SoleSync early access. Free during the beta, no card needed."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className={authLinkClass}>
            Log in
          </Link>
        </>
      }
    >
      <div className="space-y-6">
        <Suspense fallback={<div className="h-12 animate-pulse rounded-full bg-white/70 ring-1 ring-line" />}>
          <GoogleSection dividerLabel="or sign up with email" />
        </Suspense>
        <SignUpForm />
      </div>
    </AuthShell>
  );
}
