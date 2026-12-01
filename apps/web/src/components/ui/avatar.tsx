import { cn } from "@/lib/utils";

/** Кръгче с първата буква от името. Името стои до него, затова е скрито за екранни четци. */
export function Avatar({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  return (
    <span
      data-slot="avatar"
      aria-hidden="true"
      className={cn(
        "inline-grid shrink-0 place-items-center rounded-full bg-primary font-display font-semibold text-primary-foreground",
        size === "sm" ? "size-6 text-xs" : "size-8 text-sm",
      )}
    >
      {name.trim().charAt(0).toLocaleUpperCase("bg")}
    </span>
  );
}
