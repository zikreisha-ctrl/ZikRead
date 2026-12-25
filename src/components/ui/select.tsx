import * as React from "react"
import { ChevronDown } from "lucide-react"
import { cn } from "@/lib/utils"

interface SelectProps extends React.ComponentProps<"select"> {
  variant?: "underline" | "boxed"
}

function Select({ className, children, variant = "boxed", ...props }: SelectProps) {
  return (
    <span className="select-wrap relative inline-flex min-w-0 flex-1 items-center">
      <select
        data-slot="select"
        data-variant={variant}
        className={cn(
          "h-9 w-full min-w-0 appearance-none bg-transparent pr-7 text-sm text-ink transition-colors duration-quiet ease-quiet outline-none disabled:pointer-events-none disabled:opacity-45",
          variant === "boxed"
            ? "rounded-sm border border-hairline bg-canvas pl-2.5 focus-visible:border-accent"
            : "rounded-none border-0 border-b border-hairline pl-1 focus-visible:border-accent",
          className
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        size={15}
        strokeWidth={1.5}
        className="pointer-events-none absolute right-2 text-ink-muted"
      />
    </span>
  )
}

export { Select }
