import type { ComponentProps } from "react";
import { cn } from "cn";

/** Static shadcn placeholder. The single status line handles activity and announcements. */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden="true" className={cn("rounded-md bg-accent", className)} {...props} />;
}
