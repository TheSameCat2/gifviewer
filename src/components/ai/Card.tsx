import * as React from "react";
import { cn } from "@/lib/utils";

interface CardProps {
  title: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}

/** Section card used across the AI dashboard. */
export function Card({
  title,
  description,
  icon,
  action,
  className,
  children,
}: CardProps) {
  return (
    <section
      className={cn(
        "flex min-w-0 flex-col rounded-xl border bg-card/80 p-4 shadow-sm backdrop-blur-sm sm:p-5",
        className
      )}
    >
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          {icon ? (
            <span
              className="mt-0.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            >
              {icon}
            </span>
          ) : null}
          <div className="min-w-0">
            <h2 className="font-heading text-sm font-semibold tracking-tight sm:text-base">
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {description}
              </p>
            ) : null}
          </div>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {children}
    </section>
  );
}
