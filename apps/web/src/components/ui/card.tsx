import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "flex flex-col gap-3 rounded-lg border border-border bg-card p-4 text-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** Заглавие на карта. По подразбиране е h3; под h1 без h2 между тях се дава `as="h2"`. */
export function CardTitle({
  className,
  as: Heading = "h3",
  ...props
}: ComponentProps<"h3"> & { as?: "h2" | "h3" }) {
  return (
    <Heading
      data-slot="card-title"
      className={cn("font-semibold text-muted-foreground text-sm", className)}
      {...props}
    />
  );
}
