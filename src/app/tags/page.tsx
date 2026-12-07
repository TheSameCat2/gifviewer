import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeftIcon, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TagVocabularyManager } from "@/components/tags/TagVocabularyManager";

export const metadata: Metadata = {
  title: "Tag Vocabulary · GIF Viewer",
  description:
    "Manage the shared tag vocabulary and the descriptions the AI model uses to apply tags.",
};

export default function TagsPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-card/80 px-4 py-4 backdrop-blur-md sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-heading text-2xl font-bold tracking-tight">
              Tag Vocabulary
            </h1>
            <p className="mt-0.5 max-w-2xl text-sm text-muted-foreground">
              Descriptions are sent to the AI model so it applies each tag
              consistently. Edit them here to steer auto-tagging.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" render={<Link href="/ai" />}>
              <SparklesIcon data-icon="inline-start" />
              AI dashboard
            </Button>
            <Button variant="outline" size="sm" render={<Link href="/" />}>
              <ArrowLeftIcon data-icon="inline-start" />
              Back to gallery
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-5xl">
          <TagVocabularyManager />
        </div>
      </main>
    </div>
  );
}
