"use client";
// Form pieces for sign-in, reset and setup (VITA-152): labelled fields with inline errors that
// screen readers hear, password show/hide, a submit button with a visible busy state.
import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import { createContext, useContext, useId, useState } from "react";
import { PillButton, fieldClass } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";

type FieldCtx = { id: string; describedBy?: string; invalid: boolean };
const Ctx = createContext<FieldCtx | null>(null);

/** Props for the control inside an `AuthField`: id, aria-describedby, aria-invalid. */
export function useFieldProps() {
  const c = useContext(Ctx);
  if (!c) return {};
  return { id: c.id, "aria-describedby": c.describedBy, "aria-invalid": c.invalid || undefined };
}

export function AuthField({
  label,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [errId, hintId].filter(Boolean).join(" ") || undefined;
  return (
    <Ctx.Provider value={{ id, describedBy, invalid: !!error }}>
      <div className={cn("flex min-w-0 flex-col gap-1", className)}>
        <label htmlFor={id} className="lbl">
          {label}
        </label>
        {children}
        {error && (
          <span id={errId} className="text-bad text-xs">
            {error}
          </span>
        )}
        {hint && (
          <span id={hintId} className="text-muted text-xs">
            {hint}
          </span>
        )}
      </div>
    </Ctx.Provider>
  );
}

export const inputClass = cn(fieldClass, "aria-[invalid=true]:border-bad/60");

/** Text input wired to the surrounding `AuthField`. */
export function TextInput({ className, ...rest }: React.InputHTMLAttributes<HTMLInputElement>) {
  const f = useFieldProps();
  return <input className={cn(inputClass, className)} {...f} {...rest} />;
}

/** Password input with a show/hide button inside the field. */
export function PasswordInput({ className, ...rest }: Omit<React.InputHTMLAttributes<HTMLInputElement>, "type">) {
  const f = useFieldProps();
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <input
        className={cn(inputClass, "pr-11", className)}
        type={shown ? "text" : "password"}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        {...f}
        {...rest}
      />
      <button
        type="button"
        onClick={() => setShown((s) => !s)}
        aria-label={shown ? "Hide password" : "Show password"}
        aria-pressed={shown}
        title={shown ? "Hide password" : "Show password"}
        className="text-muted hover:text-text absolute top-1/2 right-1.5 grid h-8 w-8 -translate-y-1/2 cursor-pointer place-items-center rounded-inner hover:bg-card-hover transition-colors duration-150"
      >
        {shown ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
      </button>
    </div>
  );
}

/** Primary button with a spinner while `busy`; stays clickable until the request starts. */
export function SubmitButton({
  busy,
  busyLabel,
  children,
  variant = "primary",
  ...rest
}: React.ComponentProps<typeof PillButton> & { busy?: boolean; busyLabel: string }) {
  return (
    <PillButton
      type="submit"
      variant={variant}
      aria-busy={busy || undefined}
      disabled={busy || rest.disabled}
      {...rest}
    >
      {busy && <LoaderCircle size={14} aria-hidden className="animate-spin motion-reduce:animate-none" />}
      {busy ? busyLabel : children}
    </PillButton>
  );
}

/** Moves focus to the first field marked invalid (after a failed submit). */
export function focusFirstInvalid(form: HTMLElement | null) {
  requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
