import * as React from "react";

import { cn } from "@/lib/utils";

function Skeleton({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "animate-pulse motion-reduce:animate-none rounded-md bg-surface/90 dark:bg-elevated/75 ring-1 ring-inset ring-border/35",
        className,
      )}
      aria-hidden="true"
      {...props}
    />
  );
}

export { Skeleton };
