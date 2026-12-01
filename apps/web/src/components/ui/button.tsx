import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex h-control cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border font-semibold focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2 disabled:cursor-not-allowed",
  {
    variants: {
      variant: {
        default: "border-border bg-card px-4 text-foreground hover:bg-muted",
        primary: "border-primary bg-primary px-4 text-primary-foreground",
        ghost: "border-transparent bg-transparent px-2 text-foreground hover:bg-muted",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, type = "button", ...props }: ButtonProps) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant }), className)}
      {...props}
    />
  );
}
