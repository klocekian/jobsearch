"use client";

import { useConfirm } from "@/hooks/useConfirm";
import { useEffect, useState } from "react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { TextInput } from "@/components/ui/TextInput";
import { Selector } from "@/components/ui/Selector";
import { Badge } from "@/components/ui/Badge";
import { Text } from "@/components/ui/Text";
import { HStack } from "@/components/ui/Stack";
import { Link } from "@/components/ui/Link";
import { Spinner } from "@/components/ui/Spinner";
import { Banner } from "@/components/ui/Banner";
import { Tooltip } from "@/components/ui/Tooltip";
import type { AIProviderId } from "@/lib/ai";
import { apiGet, apiSend, errorMessage } from "@/lib/api-client";

interface ProviderConfig {
  id: AIProviderId;
  name: string;
  badgeName: string;
  description: string;
  cost: string;
  costNote: string;
  defaultModel: string;
  availableModels: string[];
  helpUrl: string;
  placeholder: string;
  isConfigured: boolean;
  isActive: boolean;
  model: string;
  maskedKey: string | null;
  /** Why the key last failed on a request; null when it works. */
  error: string | null;
  errorKind: string | null;
}

/** The state label for a key that fails, named after what is wrong. */
function failureLabel(kind: string | null): string {
  if (kind === "billing") return "No API plan";
  if (kind === "auth") return "Key rejected";
  return "Failing";
}

/** One sentence: what is wrong with the key and how to fix it. */
function failureText(p: ProviderConfig): string {
  if (p.errorKind === "billing") return `The key is valid, but the ${p.name} account can't pay for API requests. ${p.costNote} Then check again.`;
  if (p.errorKind === "auth") return `${p.name} rejected this key. Update it with a new key.`;
  return p.error ?? "";
}

export function AIProvidersPanel() {
  const [providers, setProviders] = useState<ProviderConfig[]>([]);
  const { confirm, dialog } = useConfirm();
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<AIProviderId | null>(null);
  const [inputKey, setInputKey] = useState("");
  const [selectedModel, setSelectedModel] = useState("");
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const fetchProviders = async () => {
    try {
      const data = await apiGet<{ providers?: ProviderConfig[] }>("/api/ai/providers");
      setProviders(data.providers ?? []);
    } catch {} finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let ignore = false;
    apiGet<{ providers?: ProviderConfig[] }>("/api/ai/providers")
      .then((data) => {
        if (!ignore && data.providers) setProviders(data.providers);
      })
      .catch(() => {})
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, []);

  const handleSave = async (providerId: AIProviderId) => {
    if (!inputKey.trim()) return;
    setSaving(true);
    setStatusMsg(null);

    try {
      const data = await apiSend<{ message?: string }>("/api/ai/providers", "POST", {
        provider: providerId,
        apiKey: inputKey.trim(),
        model: selectedModel || undefined,
      });

      setStatusMsg({ type: "success", text: data.message ?? "Provider connected!" });
      setEditingId(null);
      setInputKey("");
      await fetchProviders();
      window.dispatchEvent(new Event("auth-change"));
    } catch (err: unknown) {
      setStatusMsg({ type: "error", text: errorMessage(err, "Failed to connect provider") });
    } finally {
      setSaving(false);
    }
  };

  const handleSetActive = async (providerId: AIProviderId) => {
    try {
      await apiSend("/api/ai/providers/active", "POST", { provider: providerId });
      await fetchProviders();
      window.dispatchEvent(new Event("auth-change"));
    } catch (err: unknown) {
      setStatusMsg({ type: "error", text: errorMessage(err, "Could not switch the active provider.") });
    }
  };

  const [checking, setChecking] = useState<AIProviderId | null>(null);
  const handleCheck = async (providerId: AIProviderId) => {
    setChecking(providerId);
    setStatusMsg(null);
    try {
      const data = await apiSend<{ message?: string }>(`/api/ai/providers/${providerId}`, "POST");
      setStatusMsg({ type: "success", text: data.message ?? "The key works." });
    } catch (err: unknown) {
      setStatusMsg({ type: "error", text: errorMessage(err, "Could not check the key.") });
    } finally {
      setChecking(null);
      await fetchProviders();
      window.dispatchEvent(new Event("auth-change"));
    }
  };

  const handleDelete = async (providerId: AIProviderId) => {
    const name = providers.find((p) => p.id === providerId)?.name ?? providerId;
    if (!(await confirm({ title: `Disconnect ${name}?`, description: "Its API key is deleted from your account. You can connect it again later.", actionLabel: "Disconnect" }))) return;
    try {
      await apiSend(`/api/ai/providers/${providerId}`, "DELETE");
      await fetchProviders();
      window.dispatchEvent(new Event("auth-change"));
    } catch (err: unknown) {
      setStatusMsg({ type: "error", text: errorMessage(err, "Could not disconnect the provider.") });
    }
  };

  if (loading) {
    return (
      <Card>
        <div className="flex items-center justify-center p-8">
          <Spinner label="Loading AI providers…" />
        </div>
      </Card>
    );
  }

  const hasActive = providers.some((p) => p.isActive && p.isConfigured);

  const startEditing = (p: ProviderConfig) => {
    setEditingId(p.id);
    setInputKey("");
    setSelectedModel(p.isConfigured ? p.model : p.defaultModel);
    setStatusMsg(null);
  };

  return (
    <Card>
      <div className="p-5">
        <Text type="label" display="block" className="mb-1">AI providers &amp; keys</Text>
        <Text type="supporting" display="block" className="mb-3">
          API keys for in-app AI: cover letters, resume rewrites, fitness checks, and parsing.
          {!hasActive && " Connect one to unlock AI tools."}
        </Text>

        {statusMsg && (
          <div className="mb-3">
            <Banner
              status={statusMsg.type === "success" ? "success" : "error"}
              title={statusMsg.text}
              isDismissable
              onDismiss={() => setStatusMsg(null)}
            />
          </div>
        )}

        <div className="divide-y divide-border rounded-md border border-border">
          {providers.map((p) => {
            const isEditing = editingId === p.id;
            const isActive = p.isActive && p.isConfigured;
            const isFailing = p.isConfigured && !!p.errorKind;
            // Requests skip a failing key and go to the first connected one that works.
            const standIn = isFailing ? providers.find((o) => o.isConfigured && !o.errorKind && o.id !== p.id) : undefined;

            return (
              <div key={p.id} className="px-3 py-2.5">
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <HStack gap={2} className="items-center">
                      <Text weight="semibold">{p.name}</Text>
                      <Tooltip content={p.costNote}>
                        <span tabIndex={0} className="text-xs text-secondary">{p.cost}</span>
                      </Tooltip>
                      {isFailing ? (
                        <Badge variant="error" label={failureLabel(p.errorKind)} />
                      ) : p.isConfigured && (
                        <Badge variant={isActive ? "success" : "neutral"} label={isActive ? "Active" : "Connected"} />
                      )}
                    </HStack>
                    <Text type="supporting" display="block" className="truncate">
                      {p.isConfigured ? (
                        <code className="text-xs">{p.maskedKey} · {p.model}</code>
                      ) : (
                        p.description
                      )}
                    </Text>
                    {isFailing && (
                      <Text type="supporting" display="block" className="mt-1" style={{ color: "var(--color-error)" }}>
                        {failureText(p)}
                        {standIn && ` Until then, AI requests use ${standIn.badgeName}.`}
                      </Text>
                    )}
                  </div>

                  {!isEditing && (
                    <HStack gap={1} className="shrink-0">
                      {p.isConfigured ? (
                        <>
                          {isFailing ? (
                            <Button label={checking === p.id ? "Checking…" : "Check again"} variant="ghost" size="sm" onClick={() => handleCheck(p.id)} isDisabled={checking === p.id} />
                          ) : !isActive && (
                            <Button label="Set active" variant="ghost" size="sm" onClick={() => handleSetActive(p.id)} />
                          )}
                          <Button label="Update" variant="ghost" size="sm" onClick={() => startEditing(p)} />
                          <Button label="Disconnect" variant="ghost" size="sm" onClick={() => handleDelete(p.id)} />
                        </>
                      ) : (
                        <Button label="Connect" variant="secondary" size="sm" onClick={() => startEditing(p)} />
                      )}
                    </HStack>
                  )}
                </div>

                {isEditing && (
                  <div className="mt-3 flex flex-wrap items-end gap-2">
                    <div className="min-w-[16rem] flex-1">
                      <TextInput
                        label="API Key"
                        value={inputKey}
                        onChange={setInputKey}
                        placeholder={p.placeholder}
                        onEnter={() => handleSave(p.id)}
                      />
                    </div>
                    {p.availableModels.length > 1 && (
                      <div className="min-w-[12rem]">
                        <Selector
                          label="Model"
                          options={p.availableModels.map((m) => ({ value: m, label: m }))}
                          value={selectedModel || p.model}
                          onChange={(v) => setSelectedModel(v as string)}
                        />
                      </div>
                    )}
                    <HStack gap={2}>
                      <Button
                        label="Cancel"
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setEditingId(null);
                          setInputKey("");
                          setStatusMsg(null);
                        }}
                      />
                      <Button
                        label={saving ? "Validating…" : "Save"}
                        variant="primary"
                        size="sm"
                        onClick={() => handleSave(p.id)}
                        isDisabled={!inputKey.trim() || saving}
                      />
                    </HStack>
                    <div className="w-full text-xs text-secondary">
                      {p.costNote} Get a key at{" "}
                      <Link href={p.helpUrl} isExternalLink>
                        {new URL(p.helpUrl).hostname}
                      </Link>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {dialog}
    </Card>
  );
}
