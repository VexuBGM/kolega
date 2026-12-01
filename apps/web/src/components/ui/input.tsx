import { type ComponentProps, useId } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        "h-control w-full min-w-0 rounded-sm border border-border bg-background px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-foreground focus-visible:outline-offset-2",
        className,
      )}
      {...props}
    />
  );
}

/** Поле с надпис над него. */
export function Field({ label, ...props }: ComponentProps<"input"> & { label: string }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold text-muted-foreground text-xs">
        {label}
      </label>
      <Input id={id} {...props} />
    </div>
  );
}
