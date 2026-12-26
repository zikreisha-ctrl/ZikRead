import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-display text-sm font-semibold whitespace-nowrap transition-[transform,background-color,box-shadow,color,border-color,opacity] duration-150 ease-smooth outline-none active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--canvas)] disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        primary:
          "pogo-btn-primary text-white tracking-[0.01em] hover:brightness-[1.03]",
        default:
          "pogo-btn-primary text-white tracking-[0.01em] hover:brightness-[1.03]",
        secondary:
          "border border-hairline bg-surface text-ink shadow-[0_2px_8px_rgba(17,94,89,0.06)] hover:bg-surface-hover hover:border-hairline-strong",
        outline:
          "border border-hairline bg-surface text-ink hover:bg-surface-hover hover:border-hairline-strong",
        ghost:
          "border border-transparent bg-transparent text-ink-muted hover:bg-surface-hover hover:text-ink",
        danger:
          "border border-danger/35 bg-surface text-danger hover:bg-danger/10",
        destructive:
          "border border-danger/35 bg-surface text-danger hover:bg-danger/10",
        link: "text-accent underline-offset-2 hover:underline",
      },
      size: {
        sm: "h-8 px-3.5 text-xs gap-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        md: "h-10 px-4 text-sm",
        default: "h-10 px-4 text-sm",
        lg: "h-11 px-6 text-sm",
        xs: "h-7 px-2.5 text-xs gap-1 [&_svg:not([class*='size-'])]:size-3",
        icon: "size-9 p-0",
        "icon-xs": "size-7 p-0 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-sm": "size-8 p-0",
        "icon-lg": "size-11 p-0",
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
