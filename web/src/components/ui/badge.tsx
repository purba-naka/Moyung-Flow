import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/utils"
import { Slot } from "radix-ui"

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full border border-transparent px-2 py-0.5 text-[11.5px] leading-4 no-underline hover:no-underline font-medium whitespace-nowrap transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none [&>svg]:size-3",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "bg-destructive text-white focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40 [a&]:hover:bg-destructive/90",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
        /* Product tones: soft fill (10%) + matching thin border. */
        neutral: "border-t2/30 bg-t2/10 text-t2 [a&]:hover:bg-t2/15",
        success: "border-success/30 bg-success/10 text-success [a&]:hover:bg-success/15 [a&]:hover:border-success/50",
        warning: "border-warning/30 bg-warning/10 text-warning [a&]:hover:bg-warning/15 [a&]:hover:border-warning/50",
        error: "border-error/30 bg-error/10 text-error [a&]:hover:bg-error/15 [a&]:hover:border-error/50",
        agent: "border-agent/30 bg-agent/10 text-agent [a&]:hover:bg-agent/15",
        info: "border-link/30 bg-link/10 text-link [a&]:hover:bg-link/15",
        teal: "border-teal/30 bg-teal/10 text-teal [a&]:hover:bg-teal/15",
      },
      dot: {
        true: "before:size-1.5 before:rounded-full before:bg-current before:content-['']",
        false: "",
      },
    },
    defaultVariants: {
      variant: "default",
      dot: false,
    },
  }
)

function Badge({
  className,
  variant = "default",
  dot = false,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant, dot }), className)}
      {...props}
    />
  )
}

export { Badge, badgeVariants }
