"use client";

import { useState } from "react";
import {
  ChevronDownIcon,
  Loader2Icon,
  SaveIcon,
  Settings2Icon,
  TriangleAlertIcon,
  XCircleIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Card } from "./Card";
import {
  CheckboxField,
  Field,
  NumberField,
  Select,
  TextArea,
} from "./form";
import type { AiFolderOption, AiSettings, AiScopeType } from "@/lib/ai/types";

interface SettingsCardProps {
  form: AiSettings;
  folders: AiFolderOption[];
  dirty: boolean;
  onPatch: (patch: Partial<AiSettings>) => void;
  onSave: () => Promise<void>;
}

const START_SCOPE_OPTIONS: Array<{ value: AiScopeType; label: string }> = [
  { value: "untagged", label: "Not yet tagged by AI" },
  { value: "all", label: "All media (re-tag everything)" },
  { value: "folder", label: "A specific folder" },
];

/** Editable AI settings. Advanced knobs are collapsed by default. */
export function SettingsCard({
  form,
  folders,
  dirty,
  onPatch,
  onSave,
}: SettingsCardProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const scope = form.defaultScope === "failed" ? "untagged" : form.defaultScope;

  async function handleSave() {
    setSaving(true);
    setSaveError(null);
    setSavedMessage(null);
    try {
      await onSave();
      setSavedMessage("Settings saved.");
    } catch (caught) {
      setSaveError(
        caught instanceof Error ? caught.message : "Failed to save settings"
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card
      title="Tagger settings"
      description="Model behaviour, batching, and the default scope used by Start."
      icon={<Settings2Icon className="size-4" />}
      action={dirty ? <Badge variant="secondary">Unsaved changes</Badge> : null}
    >
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field
          label="Batch size"
          htmlFor="ai-batch-size"
          hint="Media items fetched per batch (1–50)."
        >
          <NumberField
            id="ai-batch-size"
            integer
            min={1}
            max={50}
            value={form.batchSize}
            onValueChange={(value) => onPatch({ batchSize: value })}
          />
        </Field>
        <Field
          label="Concurrency"
          htmlFor="ai-concurrency"
          hint="Model requests in flight at once (1–8). Use 1 for a single local model."
        >
          <NumberField
            id="ai-concurrency"
            integer
            min={1}
            max={8}
            value={form.concurrency}
            onValueChange={(value) => onPatch({ concurrency: value })}
          />
        </Field>
        <Field
          label="Max tags per item"
          htmlFor="ai-max-tags"
          hint="Upper bound on applied tags (1–30)."
        >
          <NumberField
            id="ai-max-tags"
            integer
            min={1}
            max={30}
            value={form.maxTags}
            onValueChange={(value) => onPatch({ maxTags: value })}
          />
        </Field>
        <Field
          label="Minimum confidence"
          htmlFor="ai-min-confidence"
          hint="0–1. Suggestions below this are dropped; 0 keeps all."
        >
          <NumberField
            id="ai-min-confidence"
            min={0}
            max={1}
            value={form.minConfidence}
            onValueChange={(value) => onPatch({ minConfidence: value })}
          />
        </Field>
        <Field
          label="Reasoning effort"
          htmlFor="ai-reasoning-effort"
          hint="Set to None to disable Qwen thinking; tagging runs roughly 5–10× faster."
        >
          <Select
            id="ai-reasoning-effort"
            value={form.reasoningEffort}
            onChange={(event) =>
              onPatch({
                reasoningEffort: event.target.value as AiSettings["reasoningEffort"],
              })
            }
          >
            <option value="default">Default (send as-is)</option>
            <option value="none">None — no thinking (fastest)</option>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
          </Select>
        </Field>

        <Field
          label="Default scope"
          htmlFor="ai-default-scope"
          hint="What Start processes by default."
        >
          <Select
            id="ai-default-scope"
            value={scope}
            onChange={(event) =>
              onPatch({ defaultScope: event.target.value as AiScopeType })
            }
          >
            {START_SCOPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Default folder"
          htmlFor="ai-default-folder"
          hint={
            folders.length === 0
              ? "No folders indexed yet — run a library scan first."
              : "Used when the default scope is a folder (subfolders included)."
          }
        >
          <Select
            id="ai-default-folder"
            value={form.defaultFolderId ?? ""}
            disabled={scope !== "folder" || folders.length === 0}
            onChange={(event) => {
              const raw = event.target.value;
              onPatch({ defaultFolderId: raw === "" ? null : Number(raw) });
            }}
          >
            <option value="">Choose a folder…</option>
            {folders.map((folder) => (
              <option key={folder.id} value={folder.id}>
                {folder.path}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Default item limit"
          htmlFor="ai-default-limit"
          hint="Cap items per run. 0 = process the whole scope."
        >
          <NumberField
            id="ai-default-limit"
            integer
            min={0}
            value={form.defaultLimit}
            onValueChange={(value) => onPatch({ defaultLimit: value })}
          />
        </Field>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <CheckboxField
          id="ai-json-mode"
          label="Strict JSON mode"
          description="Ask LM Studio for a JSON response_format."
          checked={form.jsonMode}
          onCheckedChange={(checked) => onPatch({ jsonMode: checked })}
        />
        <CheckboxField
          id="ai-include-existing-tags"
          label="Include existing tags"
          description="Give the model the item's current tags as context."
          checked={form.includeExistingTags}
          onCheckedChange={(checked) => onPatch({ includeExistingTags: checked })}
        />
      </div>

      <div className="mt-4 border-t pt-3">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="-ml-2 text-muted-foreground"
          aria-expanded={showAdvanced}
          aria-controls="ai-advanced-settings"
          onClick={() => setShowAdvanced((current) => !current)}
        >
          <ChevronDownIcon
            className={cn(
              "transition-transform",
              showAdvanced ? "rotate-180" : undefined
            )}
          />
          Advanced settings
        </Button>

        <div
          id="ai-advanced-settings"
          className={cn(
            "mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3",
            !showAdvanced && "hidden"
          )}
        >
          <Field
            label="Montage frames"
            htmlFor="ai-montage-frames"
            hint="Frames sampled from animated media (1–24)."
          >
            <NumberField
              id="ai-montage-frames"
              integer
              min={1}
              max={24}
              value={form.montageFrames}
              onValueChange={(value) => onPatch({ montageFrames: value })}
            />
          </Field>
          <Field
            label="Montage columns"
            htmlFor="ai-montage-columns"
            hint="Grid columns in the montage image (1–8)."
          >
            <NumberField
              id="ai-montage-columns"
              integer
              min={1}
              max={8}
              value={form.montageColumns}
              onValueChange={(value) => onPatch({ montageColumns: value })}
            />
          </Field>
          <Field
            label="Image max dimension"
            htmlFor="ai-image-max-dim"
            hint="Longest edge sent to the model, in px (256–2048)."
          >
            <NumberField
              id="ai-image-max-dim"
              integer
              min={256}
              max={2048}
              value={form.imageMaxDim}
              onValueChange={(value) => onPatch({ imageMaxDim: value })}
            />
          </Field>
          <Field
            label="Temperature"
            htmlFor="ai-temperature"
            hint="0–2. Lower is more deterministic."
          >
            <NumberField
              id="ai-temperature"
              min={0}
              max={2}
              value={form.temperature}
              onValueChange={(value) => onPatch({ temperature: value })}
            />
          </Field>
          <Field
            label="Max tokens"
            htmlFor="ai-max-tokens"
            hint="Completion budget per request (min 64; the model's own limit applies)."
          >
            <NumberField
              id="ai-max-tokens"
              integer
              min={64}
              value={form.maxTokens}
              onValueChange={(value) => onPatch({ maxTokens: value })}
            />
          </Field>
          <Field
            label="Request timeout"
            htmlFor="ai-timeout-secs"
            hint="Seconds per model request (10–900)."
          >
            <NumberField
              id="ai-timeout-secs"
              integer
              min={10}
              max={900}
              value={form.timeoutSecs}
              onValueChange={(value) => onPatch({ timeoutSecs: value })}
            />
          </Field>
          <Field
            label="Batch delay"
            htmlFor="ai-batch-delay"
            hint="Milliseconds to wait between batches (0–30000)."
          >
            <NumberField
              id="ai-batch-delay"
              integer
              min={0}
              max={30000}
              value={form.batchDelayMs}
              onValueChange={(value) => onPatch({ batchDelayMs: value })}
            />
          </Field>
          <Field
            label="Max consecutive failures"
            htmlFor="ai-max-failures"
            hint="Abort the job after this many in a row. 0 = never."
          >
            <NumberField
              id="ai-max-failures"
              integer
              min={0}
              max={100}
              value={form.maxConsecutiveFailures}
              onValueChange={(value) =>
                onPatch({ maxConsecutiveFailures: value })
              }
            />
          </Field>
          <Field
            label="Prompt notes"
            htmlFor="ai-prompt-notes"
            className="sm:col-span-2 lg:col-span-3"
            hint="Extra instructions appended to the system prompt."
          >
            <TextArea
              id="ai-prompt-notes"
              rows={3}
              value={form.promptNotes}
              onChange={(event) => onPatch({ promptNotes: event.target.value })}
              placeholder="e.g. Prefer specific, descriptive tags. Never invent a tag that is not in the vocabulary."
            />
          </Field>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t pt-4">
        <Button type="button" onClick={() => void handleSave()} disabled={saving}>
          {saving ? <Loader2Icon className="animate-spin" /> : <SaveIcon />}
          {saving ? "Saving…" : "Save settings"}
        </Button>
        {savedMessage ? (
          <span className="text-xs text-muted-foreground">{savedMessage}</span>
        ) : null}
      </div>

      {saveError ? (
        <Alert variant="destructive" className="mt-3">
          <XCircleIcon />
          <AlertTitle>Could not save settings</AlertTitle>
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      ) : null}

      <p className="mt-3 flex items-start gap-1.5 text-xs text-muted-foreground">
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        Settings are saved on the server and applied to the next batch. Start
        saves the form first, then creates the job.
      </p>
    </Card>
  );
}
