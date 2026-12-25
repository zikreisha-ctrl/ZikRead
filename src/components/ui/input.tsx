import * as React from "react"
import { cn } from "@/lib/utils"

interface InputProps extends React.ComponentProps<"input"> {
  variant?: "underline" | "boxed"
}

function Input({ className, type, variant = "underline", ...props }: InputProps) {
  return (
    <input
      type={type}
      data-slot="input"
      data-variant={variant}
      className={cn(
        "h-9 w-full min-w-0 bg-transparent text-sm text-ink transition-colors duration-quiet ease-quiet outline-none selection:bg-[var(--selection)] placeholder:text-ink-faint disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
        variant === "boxed"
          ? "rounded-sm border border-hairline px-2.5 py-1 focus-visible:border-accent"
          : "rounded-none border-0 border-b border-hairline px-1 py-1 focus-visible:border-accent",
        "focus-visible:outline-none focus-visible:ring-0",
        "aria-invalid:border-danger",
        className
      )}
      {...props}
    />
  )
}

export { Input }
