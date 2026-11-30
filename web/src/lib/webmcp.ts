export interface WebMcpMirrorEntry {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    readOnlyHint?: boolean;
    consequentialHint?: boolean;
    untrustedContentHint?: boolean;
  };
  supported: boolean;
  registered: boolean;
  execute: (args: Record<string, unknown>, context: { signal: AbortSignal }) => Promise<unknown> | unknown;
}

const mirror = new Map<string, WebMcpMirrorEntry>();
const listeners = new Set<() => void>();

export function upsertWebMcpMirror(entry: WebMcpMirrorEntry): void {
  mirror.set(entry.name, entry);
  for (const listener of listeners) listener();
}

export function removeWebMcpMirror(name: string): void {
  if (mirror.delete(name)) {
    for (const listener of listeners) listener();
  }
}

export function listWebMcpMirror(): WebMcpMirrorEntry[] {
  return [...mirror.values()];
}

export function subscribeWebMcpMirror(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isWebMcpSupported(): boolean {
  return typeof document !== "undefined" && "modelContext" in document;
}
