"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

import { Button, Spinner } from "./ui";

type ButtonVariant = "default" | "outline" | "ghost" | "danger";
type ButtonSize = "sm" | "md" | "lg";

type SubmitButtonProps = {
  children: ReactNode;
  pendingLabel?: ReactNode;
  disabled?: boolean;
  title?: string;
  name?: string;
  value?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  fullWidth?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
};

export function SubmitButton({
  children,
  pendingLabel,
  disabled,
  title,
  name,
  value,
  variant,
  size,
  className,
  fullWidth,
  leftIcon,
  rightIcon,
}: SubmitButtonProps) {
  const { pending } = useFormStatus();

  return (
    <Button
      type="submit"
      variant={variant}
      size={size}
      className={className}
      fullWidth={fullWidth}
      leftIcon={leftIcon}
      rightIcon={rightIcon}
      title={title}
      name={name}
      value={value}
      disabled={disabled || pending}
      loading={pending}
      aria-busy={pending}
    >
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}

export function SubmitTextButton({
  children,
  pendingLabel,
  disabled,
  title,
  name,
  value,
  className,
}: {
  children: ReactNode;
  pendingLabel?: ReactNode;
  disabled?: boolean;
  title?: string;
  name?: string;
  value?: string;
  className?: string;
}) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      disabled={disabled || pending}
      title={title}
      name={name}
      value={value}
      aria-busy={pending}
      className={className}
    >
      {pending ? (
        <span className="inline-flex items-center gap-1.5">
          <Spinner size="sm" />
          {pendingLabel ?? children}
        </span>
      ) : (
        children
      )}
    </button>
  );
}