import type { ComponentProps, ReactNode } from "react";
import { Avatar } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";

type ChatMessageProps = Omit<ComponentProps<"div">, "className"> & {
  /** Името на колегата, който пише. Без него съобщението е на потребителя. */
  author?: string;
  /** Карта под текста, например предложение. */
  attachment?: ReactNode;
  children: ReactNode;
};

export function ChatMessage({ author, attachment, children, ...props }: ChatMessageProps) {
  return (
    <div
      data-testid="chat-message"
      data-from={author === undefined ? "user" : "colleague"}
      className={cn(
        "flex max-w-5/6 flex-col gap-1 md:max-w-3/4",
        author === undefined ? "items-end self-end" : "items-start self-start",
      )}
      {...props}
    >
      {author !== undefined && (
        <div className="flex items-center gap-2 font-semibold text-muted-foreground text-xs">
          <Avatar name={author} size="sm" />
          <span>{author}</span>
        </div>
      )}
      <div
        data-testid="chat-message-text"
        className={cn(
          "whitespace-pre-wrap break-words rounded-lg border px-3 py-2",
          author === undefined
            ? "border-foreground bg-foreground text-background"
            : "border-border bg-card text-foreground",
        )}
      >
        {children}
      </div>
      {attachment}
    </div>
  );
}
