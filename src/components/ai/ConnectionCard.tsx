"use client";

import { useState } from "react";
import {
  CheckCircle2Icon,
  Loader2Icon,
  PlugZapIcon,
  RefreshCwIcon,
  TriangleAlertIcon,
  WifiIcon,
  XCircleIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "./Card";
import { Field, Select, TextInput } from "./form";
import { formatDateTime, type BadgeVariant } from "./helpers";
import type {
  AiConnectionInfo,
  AiModelInfo,
  AiSettings,
} from "@/lib/ai/types";

interface ConnectionCardProps {
  form: AiSettings;
  connection: AiConnectionInfo;
  onChange: (patch: Partial<AiSettings>) => void;
  onStatusRefresh: () => Promise<void>;
}

interface ConnectionBadge {
  label: string;
  variant: BadgeVariant;
  icon: React.ReactNode;
}

function describeConnection(
  info: AiConnectionInfo | null | undefined,
  testing: boolean
): ConnectionBadge {
  if (testing) {
    return {
      label: "Testing…",
      variant: "secondary",
      icon: <Loader2Icon className="animate-spin" aria-hidden="true" />,
    };
  }
  if (!info || (!info.ok && !info.error)) {
    return {
      label: "Not tested",
      variant: "outline",
      icon: <PlugZapIcon aria-hidden="true" />,
    };
  }
  if (!info.ok) {
    const untested = info.error === "Not tested yet";
    return {
      label: untested ? "Not tested" : "Not connected",
      variant: untested ? "outline" : "destructive",
      icon: untested ? (
        <PlugZapIcon aria-hidden="true" />
      ) : (
        <XCircleIcon aria-hidden="true" />
      ),
    };
  }
  return info.visionOk
    ? {
        label: "Connected · vision OK",
        variant: "default",
        icon: <CheckCircle2Icon aria-hidden="true" />,
      }
    : {
        label: "Connected · vision unconfirmed",
        variant: "secondary",
        icon: <TriangleAlertIcon aria-hidden="true" />,
      };
}

function ModelSample({ sample }: { sample?: string }) {
  if (!sample) return null;
  return (
    <pre className="mt-2 max-h-32 overflow-auto rounded-md bg-muted/70 p-2 text-xs whitespace-pre-wrap break-words">
      {sample}
    </pre>
  );
}

/** LM Studio endpoint + model picker + connection test. */
export function ConnectionCard({
  form,
  connection,
  onChange,
  onStatusRefresh,
}: ConnectionCardProps) {
  const [models, setModels] = useState<AiModelInfo[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testError, setTestError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<AiConnectionInfo | null>(null);

  const visionCount = models.filter((model) => model.vision).length;
  const badge = describeConnection(testResult ?? connection, testing);

  async function handleLoadModels() {
    setLoadingModels(true);
    setModelsError(null);
    try {
      const response = await fetch("/api/ai/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          baseUrl: form.baseUrl,
          apiKey: form.apiKey,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok?: boolean; models?: AiModelInfo[]; error?: string }
        | null;
      if (!response.ok) {
        throw new Error(
          payload?.error ?? `Failed to load models (${response.status})`
        );
      }
      if (!payload?.ok) {
        throw new Error(payload?.error ?? "The endpoint did not return models");
      }
      const list = payload.models ?? [];
      setModels(list);
      if (list.length === 0) {
        setModelsError(
          "The endpoint returned no models. Load a model in LM Studio, then try again."
        );
      } else if (!form.model) {
        const suggestion = list.find((model) => model.vision) ?? list[0];
        if (suggestion) onChange({ model: suggestion.id });
      }
    } catch (caught) {
      setModelsError(
        caught instanceof Error ? caught.message : "Failed to load models"
      );
    } finally {
      setLoadingModels(false);
    }
  }

  async function handleTestConnection() {
    setTesting(true);
    setTestError(null);
    setTestResult(null);
    try {
      const response = await fetch("/api/ai/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const payload = (await response
        .json()
        .catch(() => null)) as AiConnectionInfo | null;
      if (!payload) {
        throw new Error(`Connection test failed (${response.status})`);
      }
      setTestResult(payload);
      await onStatusRefresh();
    } catch (caught) {
      setTestError(
        caught instanceof Error ? caught.message : "Connection test failed"
      );
    } finally {
      setTesting(false);
    }
  }

  const knownModel = models.some((model) => model.id === form.model);
  const showSavedModelOption = form.model.length > 0 && !knownModel;

  return (
    <Card
      title="Connection"
      description="Point the tagger at an OpenAI-compatible endpoint (LM Studio, Fireworks)."
      icon={<PlugZapIcon className="size-4" />}
      action={<Badge variant={badge.variant}>{badge.icon}{badge.label}</Badge>}
    >
      <form
        className="grid gap-3 sm:grid-cols-2"
        onSubmit={(event) => {
          event.preventDefault();
          void handleTestConnection();
        }}
      >
        <Field
          label="Base URL"
          htmlFor="ai-base-url"
          hint="Example: http://localhost:1234, https://your-host.ts.net, or https://api.fireworks.ai/inference/v1"
        >
          <TextInput
            id="ai-base-url"
            value={form.baseUrl}
            onChange={(event) => onChange({ baseUrl: event.target.value })}
            placeholder="http://localhost:1234/v1"
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
          />
        </Field>
        <Field
          label="API key"
          htmlFor="ai-api-key"
          hint="Optional for LM Studio. Stored in the local SQLite database."
        >
          <TextInput
            id="ai-api-key"
            type="password"
            value={form.apiKey}
            onChange={(event) => onChange({ apiKey: event.target.value })}
            placeholder="Optional bearer token"
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
        <Field
          label="Model"
          htmlFor="ai-model"
          className="sm:col-span-2"
          hint={
            models.length > 0
              ? `${models.length} model${models.length === 1 ? "" : "s"} loaded · ${visionCount} vision-capable`
              : "Load models to pick one from the endpoint. Vision models are required for tagging."
          }
        >
          {models.length > 0 ? (
            <Select
              id="ai-model"
              value={form.model}
              onChange={(event) => onChange({ model: event.target.value })}
              className="sm:max-w-md"
            >
              <option value="">Choose a model…</option>
              {showSavedModelOption ? (
                <option value={form.model}>{form.model} (saved)</option>
              ) : null}
              {models.map((model) => (
                <option key={model.id} value={model.id}>
                  {model.id}
                  {model.vision ? " — vision" : ""}
                </option>
              ))}
            </Select>
          ) : (
            <TextInput
              id="ai-model"
              value={form.model}
              onChange={(event) => onChange({ model: event.target.value })}
              placeholder="e.g. qwen2.5-vl-7b-instruct"
              autoComplete="off"
              spellCheck={false}
              className="sm:max-w-md"
            />
          )}
        </Field>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void handleLoadModels()}
          disabled={loadingModels || testing}
        >
          {loadingModels ? (
            <Loader2Icon className="animate-spin" />
          ) : (
            <RefreshCwIcon />
          )}
          {loadingModels ? "Loading models…" : "Load models"}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => void handleTestConnection()}
          disabled={testing || loadingModels}
        >
          {testing ? <Loader2Icon className="animate-spin" /> : <WifiIcon />}
          {testing ? "Testing…" : "Test connection"}
        </Button>
        {connection.checkedAt ? (
          <span className="text-xs text-muted-foreground">
            Last saved test {formatDateTime(connection.checkedAt)}
            {typeof connection.latencyMs === "number"
              ? ` · ${connection.latencyMs} ms`
              : ""}
          </span>
        ) : null}
      </div>

      <div className="mt-3 flex flex-col gap-2">
        {modelsError ? (
          <Alert variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>Could not load models</AlertTitle>
            <AlertDescription>{modelsError}</AlertDescription>
          </Alert>
        ) : null}

        {testError ? (
          <Alert variant="destructive">
            <XCircleIcon />
            <AlertTitle>Connection test failed</AlertTitle>
            <AlertDescription>{testError}</AlertDescription>
          </Alert>
        ) : null}

        {testResult ? (
          testResult.ok ? (
            testResult.visionOk ? (
              <Alert>
                <CheckCircle2Icon />
                <AlertTitle>Connection OK</AlertTitle>
                <AlertDescription>
                  The model replied in {testResult.latencyMs ?? "?"} ms and
                  described the test image.
                  <ModelSample sample={testResult.sample} />
                </AlertDescription>
              </Alert>
            ) : (
              <Alert>
                <TriangleAlertIcon />
                <AlertTitle>Connected, but vision was not confirmed</AlertTitle>
                <AlertDescription>
                  The endpoint responded in {testResult.latencyMs ?? "?"} ms,
                  but no description of the test image came back. Pick a
                  vision-capable model, then test again.
                  {testResult.error ? (
                    <span className="mt-1 block">{testResult.error}</span>
                  ) : null}
                  <ModelSample sample={testResult.sample} />
                </AlertDescription>
              </Alert>
            )
          ) : (
            <Alert variant="destructive">
              <XCircleIcon />
              <AlertTitle>Connection failed</AlertTitle>
              <AlertDescription>
                {testResult.error ??
                  "The endpoint did not respond. Check the base URL and that LM Studio is running."}
              </AlertDescription>
            </Alert>
          )
        ) : null}

        {!testResult &&
        !testError &&
        !connection.ok &&
        connection.error &&
        connection.error !== "Not tested yet" ? (
          <Alert>
            <TriangleAlertIcon />
            <AlertTitle>Saved connection is not working</AlertTitle>
            <AlertDescription>{connection.error}</AlertDescription>
          </Alert>
        ) : null}
      </div>
    </Card>
  );
}
