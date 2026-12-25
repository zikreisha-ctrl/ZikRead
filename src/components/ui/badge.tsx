import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors duration-quiet ease-quiet [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "border-hairline bg-transparent text-ink-muted",
        outline: "border-hairline bg-transparent text-ink-muted",
        secondary: "border-hairline bg-transparent text-ink-muted",
        destructive: "border-hairline bg-transparent text-danger",
        ghost: "border-transparent bg-transparent text-ink-muted px-0",
        link: "border-transparent text-accent underline-offset-2 hover:underline",
      },
    },
    defaultVariants: {
      variant: "outline",
    },
  }
)

function Badge({
  className,
  variant = "outline",
  dotColor,
  asChild = false,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean
    dotColor?: string
  }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    >
      {dotColor && (
        <span
          aria-hidden="true"
          className="inline-block size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: dotColor }}
        />
      )}
      {children}
    </Comp>
  )
}

export { Badge, badgeVariants }
