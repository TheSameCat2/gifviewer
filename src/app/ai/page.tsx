import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon, SparklesIcon, TagsIcon } from "lucide-react";
import { AiDashboard } from "@/components/ai/AiDashboard";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "AI Auto-Tagging · GIF Viewer",
  description:
    "Dashboard for tagging the media library with a local vision model via LM Studio.",
};

export default function AiPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-card/80 px-4 py-4 backdrop-blur-md sm:px-6">
        <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <span
              className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"
              aria-hidden="true"
            >
              <SparklesIcon className="size-5" />
            </span>
            <div>
              <h1 className="font-heading text-xl font-bold tracking-tight sm:text-2xl">
                AI Auto-Tagging
              </h1>
              <p className="text-xs text-muted-foreground sm:text-sm">
                Tag your media library with a local vision model through LM
                Studio.
              </p>
            </div>
          </div>
          <nav
            className="flex flex-wrap items-center gap-2"
            aria-label="AI dashboard navigation"
          >
            <Link
              href="/tags"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <TagsIcon data-icon="inline-start" />
              Tag editor
            </Link>
            <Link
              href="/"
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <ArrowLeftIcon data-icon="inline-start" />
              Back to gallery
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1 px-4 py-5 sm:px-6 sm:py-6">
        <div className="mx-auto w-full max-w-7xl">
          <AiDashboard />
        </div>
      </main>
    </div>
  );
}
