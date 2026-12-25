import * as React from "react"
import { cn } from "@/lib/utils"

interface TextareaProps extends React.ComponentProps<"textarea"> {
  variant?: "underline" | "boxed"
}

function Textarea({ className, variant = "underline", ...props }: TextareaProps) {
  return (
    <textarea
      data-slot="textarea"
      data-variant={variant}
      className={cn(
        "w-full min-w-0 bg-transparent text-sm leading-relaxed text-ink transition-colors duration-quiet ease-quiet outline-none selection:bg-[var(--selection)] placeholder:text-ink-faint disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-45",
        variant === "boxed"
          ? "rounded-sm border border-hairline px-2.5 py-2 focus-visible:border-accent"
          : "rounded-none border-0 border-b border-hairline px-1 py-1.5 focus-visible:border-accent",
        "focus-visible:outline-none focus-visible:ring-0",
        "aria-invalid:border-danger",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
