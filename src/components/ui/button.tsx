import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-sm text-sm font-medium whitespace-nowrap transition-colors duration-quiet ease-quiet outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--canvas)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary: "bg-accent text-canvas hover:bg-accent-hover",
        default: "bg-accent text-canvas hover:bg-accent-hover",
        secondary:
          "border border-hairline bg-transparent text-ink hover:bg-surface-hover",
        outline:
          "border border-hairline bg-transparent text-ink hover:bg-surface-hover",
        ghost:
          "border border-transparent bg-transparent text-ink-muted hover:bg-surface-hover hover:text-ink",
        danger:
          "border border-hairline bg-transparent text-danger hover:bg-surface-hover",
        destructive:
          "border border-hairline bg-transparent text-danger hover:bg-surface-hover",
        link: "text-accent underline-offset-2 hover:underline",
      },
      size: {
        sm: "h-7 px-2.5 text-xs gap-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        md: "h-9 px-3.5 text-sm",
        default: "h-9 px-3.5 text-sm",
        lg: "h-11 px-5 text-sm",
        xs: "h-6 px-2 text-xs gap-1 [&_svg:not([class*='size-'])]:size-3",
        icon: "size-9 p-0",
        "icon-xs": "size-6 p-0 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 p-0",
        "icon-lg": "size-10 p-0",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  }
)

function Button({
  className,
  variant = "primary",
  size = "md",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
