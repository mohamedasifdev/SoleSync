"use client";

import Link from "next/link";
import { useActionState } from "react";
import {
  forgotPasswordAction,
  linkAccountAction,
  loginAction,
  registerAction,
  resendVerificationAction,
  resetPasswordAction,
  verifyEmailAction,
  type FormState,
} from "@/app/actions/auth";
import { Checkbox, Field, FormAlert, PasswordField, SubmitButton } from "./fields";

const initial: FormState = { status: "idle" };
const linkClass = "font-semibold text-forest-700 underline-offset-4 hover:text-forest-900 hover:underline";

// ---------------------------------------------------------------------------

export function LoginForm({ callbackUrl }: { callbackUrl?: string | null }) {
  const [state, action] = useActionState(loginAction, initial);
  const email = state.values?.email ?? "";

  return (
    <form action={action} className="space-y-4" noValidate>
      {callbackUrl && <input type="hidden" name="callbackUrl" value={callbackUrl} />}
      {state.status === "error" && state.message && (
        <FormAlert tone="error">
          <p>{state.message}</p>
          {state.needsVerification && (
            <p className="mt-1">
              <Link href={`/verify-email?email=${encodeURIComponent(email)}`} className={linkClass}>
                Resend the verification email
              </Link>
            </p>
          )}
        </FormAlert>
      )}
      <Field
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={email}
        error={state.fieldErrors?.email}
        key={`email-${email}`}
      />
      <PasswordField
        label="Password"
        name="password"
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
        aside={
          <Link href="/forgot-password" className="text-sm font-semibold text-forest-700 hover:text-forest-900 hover:underline">
            Forgot password?
          </Link>
        }
      />
      <Checkbox name="remember" label="Remember me for 30 days" defaultChecked />
      <SubmitButton pendingLabel="Logging in…">Log in</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function SignUpForm() {
  const [state, action] = useActionState(registerAction, initial);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <Field
        label="Full name"
        name="name"
        autoComplete="name"
        required
        maxLength={80}
        defaultValue={state.values?.name}
        key={`name-${state.values?.name ?? ""}`}
        error={errors.name}
      />
      <Field
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={state.values?.email}
        key={`email-${state.values?.email ?? ""}`}
        error={errors.email}
      />
      <PasswordField label="Password" name="password" autoComplete="new-password" required showRules error={errors.password} />
      <PasswordField label="Confirm password" name="confirmPassword" autoComplete="new-password" required error={errors.confirmPassword} />
      <Checkbox
        name="terms"
        required
        defaultChecked={state.values?.terms === "on"}
        key={`terms-${state.values?.terms ?? ""}`}
        error={errors.terms}
        label={
          <>
            I accept the{" "}
            <Link href="/terms" className={linkClass} target="_blank">
              Terms and Conditions
            </Link>{" "}
            and{" "}
            <Link href="/privacy" className={linkClass} target="_blank">
              Privacy Policy
            </Link>
            .
          </>
        }
      />
      <SubmitButton pendingLabel="Creating your account…">Create account</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function ForgotPasswordForm() {
  const [state, action] = useActionState(forgotPasswordAction, initial);

  if (state.status === "success") {
    return (
      <div className="space-y-6">
        <FormAlert tone="success">{state.message}</FormAlert>
        <p className="text-sm text-muted">
          Did not get it? Check your spam folder, or{" "}
          <button type="button" onClick={() => window.location.reload()} className={linkClass}>
            try another address
          </button>
          .
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "error" && state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <Field
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={state.values?.email}
        key={`email-${state.values?.email ?? ""}`}
        error={state.fieldErrors?.email}
      />
      <SubmitButton pendingLabel="Sending link…">Send reset link</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action] = useActionState(resetPasswordAction, initial);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="token" value={token} />
      {state.status === "error" && state.message && (
        <FormAlert tone="error">
          <p>{state.message}</p>
          <p className="mt-1">
            <Link href="/forgot-password" className={linkClass}>
              Request a new reset link
            </Link>
          </p>
        </FormAlert>
      )}
      <PasswordField label="New password" name="password" autoComplete="new-password" required showRules error={errors.password} />
      <PasswordField label="Confirm new password" name="confirmPassword" autoComplete="new-password" required error={errors.confirmPassword} />
      <SubmitButton pendingLabel="Saving…">Set new password</SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function VerifyEmailConfirmForm({ token }: { token: string }) {
  const [state, action] = useActionState(verifyEmailAction, initial);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {state.status === "error" && state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <SubmitButton pendingLabel="Verifying…">Verify my email</SubmitButton>
    </form>
  );
}

export function ResendVerificationForm({ defaultEmail }: { defaultEmail?: string }) {
  const [state, action] = useActionState(resendVerificationAction, initial);
  const email = state.values?.email ?? defaultEmail ?? "";

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "success" && state.message && <FormAlert tone="success">{state.message}</FormAlert>}
      {state.status === "error" && state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <Field
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={email}
        key={`email-${email}`}
        error={state.fieldErrors?.email}
      />
      <SubmitButton pendingLabel="Sending…" className="bg-white text-forest-900 ring-1 ring-line hover:bg-mint-50">
        Resend verification email
      </SubmitButton>
    </form>
  );
}

// ---------------------------------------------------------------------------

export function LinkAccountForm({ token }: { token: string }) {
  const [state, action] = useActionState(linkAccountAction, initial);
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="token" value={token} />
      {state.status === "error" && state.message && <FormAlert tone="error">{state.message}</FormAlert>}
      <PasswordField
        label="SoleSync password"
        name="password"
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
        aside={
          <Link href="/forgot-password" className="text-sm font-semibold text-forest-700 hover:text-forest-900 hover:underline">
            Forgot password?
          </Link>
        }
      />
      <SubmitButton pendingLabel="Linking…">Link Google and continue</SubmitButton>
    </form>
  );
}
