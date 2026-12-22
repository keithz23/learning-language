// The five providers behind one interface. Swapping one changes no task, context or screen code.
import { CONTRACTS } from "./tasks.ts";
import { cloudUrl, lanUrl } from "./urls.ts";
import { AiError, type AiProvider, type Capabilities, type GenRequest, type GenResult, type ProviderStatus } from "./types.ts";

export const disabledProvider: AiProvider = {
  id: "disabled", endpoint: null, model: null, capabilities: { execution: "none", structuredOutput: "none", cancellation: true, reportsUsage: false, perRequestFee: false },
  status: async () => ({ state: "off", detail: "AI is off. Every lesson, review and explanation works without it.", model: null }),
  generate: async () => { throw new AiError("disabled", "AI is off."); },
};

/** Deterministic: the same request always gives the same text. For tests and for looking at the flow; its answers are visibly placeholders, not teaching. */
export type MockScript = { text?: string; delayMs?: number; error?: AiError; finish?: GenResult["finish"]; ignoreAbort?: boolean };
export function mockProvider(script: MockScript = {}): AiProvider & { calls: GenRequest[] } {
  const calls: GenRequest[] = [];
  return {
    id: "mock", endpoint: null, model: "mock-1", calls, capabilities: { execution: "device", structuredOutput: "schema", cancellation: true, reportsUsage: false, perRequestFee: false },
    status: async () => ({ state: "ready", detail: "Built-in test provider. No model runs; answers are fixed placeholders.", model: "mock-1" }),
    generate: async (r) => {
      calls.push(r);
      if (script.delayMs) await new Promise<void>((res, rej) => {
        const t = setTimeout(res, script.delayMs);
        if (!script.ignoreAbort) r.signal.addEventListener("abort", () => { clearTimeout(t); rej(new AiError("cancelled", "Cancelled.")); });
      });
      if (script.error) throw script.error;
      return { text: script.text ?? mockText(r), model: "mock-1", usage: null, finish: script.finish ?? "stop" };
    },
  };
}
function mockText(r: GenRequest): string {
  const u = JSON.parse(r.user), i = u.input ?? {}, zh = r.system.includes("繁體中文"), id = u.references?.[0]?.id as string | undefined;
  const vi = "Đây là câu trả lời mẫu của bộ thử nghiệm, không phải lời giải thích thật.", w = i.word ?? i.target ?? (zh ? "學習" : "study");
  const ex = [{ text: zh ? `我在用「${w}」這個詞。` : `This sample sentence uses ${w}.`, vi }], refs = id ? [id] : [];
  const out: Record<string, unknown> = {
    explain_vocabulary: { meaning_vi: vi, usage_vi: vi, examples: ex, refs }, explain_grammar: { summary_vi: vi, points_vi: [vi], examples: ex, refs },
    explain_answer: { correct_answer: i.expected?.[0] ?? "", why_vi: vi, tip_vi: vi, refs }, explain_dictation: { words: (i.missed ?? []).slice(0, 6).map((word: string) => ({ word, why_vi: vi })), tip_vi: vi },
    generate_examples: { examples: ex }, writing_feedback: { good_vi: vi, issues: [] }, suggest_practice: { suggestions: [{ ref: i.available?.[0] ?? "", reason_vi: vi }] }, roleplay_turn: { reply: zh ? "好的，謝謝你。" : "Sure, thank you.", reply_vi: vi },
  };
  const task = (Object.keys(CONTRACTS) as Array<keyof typeof CONTRACTS>).find((t) => CONTRACTS[t].schema === r.schema);
  return JSON.stringify(task ? out[task] : {});
}

// --- on-device ---
/** What an in-app inference engine must offer. No engine is linked into this app yet, so `runtime` is null in every current build. */
export interface DeviceRuntime {
  readonly name: string;
  load(modelPath: string, o: { contextTokens: number }): Promise<void>;
  complete(r: GenRequest): Promise<Omit<GenResult, "model">>;
  unload(): Promise<void>;
}
export type InstalledModelRef = { key: string; path: string; contextTokens: number; runtime: string };
export function deviceProvider(runtime: DeviceRuntime | null, model: InstalledModelRef | null): AiProvider & { release(): Promise<void> } {
  let loaded: Promise<void> | null = null;
  const status = async (): Promise<ProviderStatus> =>
    !runtime ? { state: "runtime-missing", detail: "This build has no on-device model engine.", model: model?.key ?? null }
    : !model ? { state: "model-missing", detail: "Import a model first.", model: null }
    : model.runtime !== runtime.name ? { state: "unavailable", detail: `This model needs ${model.runtime}; this build has ${runtime.name}.`, model: model.key }
    : { state: "ready", detail: "Runs on this phone.", model: model.key };
  return {
    id: "device", endpoint: null, model: model?.key ?? null, capabilities: { execution: "device", structuredOutput: "schema", cancellation: true, reportsUsage: true, perRequestFee: false }, status,
    generate: async (r) => {
      const st = await status();
      if (st.state !== "ready") throw new AiError("unavailable", st.detail);
      loaded ??= runtime!.load(model!.path, { contextTokens: model!.contextTokens }).catch((e) => { loaded = null; throw new AiError("provider-error", `The model could not be loaded: ${String(e?.message ?? e)}`); });
      await loaded;
      if (r.signal.aborted) throw new AiError("cancelled", "Cancelled.");
      return { ...(await runtime!.complete(r)), model: model!.key };
    },
    release: async () => { if (loaded) { loaded = null; await runtime!.unload(); } },
  };
}

// --- network (OpenAI-compatible: llama-server, Ollama's /v1, and most cloud services) ---
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "error" }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;
type HttpConfig = { model: string; fetch: FetchLike };
function httpProvider(id: "local-server" | "cloud", capabilities: Capabilities, base: string | null, cfg: HttpConfig, apiKey: string | null): AiProvider {
  const where = id === "cloud" ? "The cloud service" : "The local server";
  const call = async (path: string, signal: AbortSignal | undefined, body?: unknown): Promise<any> => {
    let res;
    try {
      res = await cfg.fetch(`${base}${path}`, { method: body ? "POST" : "GET", headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal, redirect: "error" });
    } catch (e: any) {
      if (signal?.aborted) throw new AiError("cancelled", "Cancelled.");
      throw new AiError("unavailable", `${where} did not answer. Check that it is running and reachable.`); // the raw error can contain the address or key; do not pass it on
    }
    const t = await res.text().catch(() => "");
    if (!res.ok) throw new AiError(res.status === 401 || res.status === 403 ? "not-configured" : "provider-error", `${where} refused the request (HTTP ${res.status}).`); // body omitted: servers may echo the prompt
    try { return JSON.parse(t); } catch { throw new AiError("provider-error", `${where} sent something that is not JSON.`); }
  };
  const missing = !base ? "No valid address is set." : id === "cloud" && !apiKey ? "No API key was entered for this session." : !cfg.model ? "No model name is set." : null;
  return {
    id, capabilities, endpoint: base, model: cfg.model || null,
    status: async (signal) => {
      if (missing) return { state: "not-configured", detail: missing, model: cfg.model || null };
      try {
        const ids = ((await call("/models", signal))?.data ?? []).map((m: any) => String(m?.id ?? ""));
        return ids.includes(cfg.model) ? { state: "ready", detail: `${where} is answering.`, model: cfg.model } : { state: "model-missing", detail: `${where} does not list "${cfg.model}". It offers: ${ids.slice(0, 5).join(", ") || "nothing"}.`, model: cfg.model };
      } catch (e: any) { return { state: "unavailable", detail: String(e?.message ?? e), model: cfg.model }; }
    },
    generate: async (r) => {
      if (missing) throw new AiError("not-configured", missing);
      const d = await call("/chat/completions", r.signal, {
        model: cfg.model, stream: false, temperature: 0, max_tokens: r.maxOutputTokens, messages: [{ role: "system", content: r.system }, { role: "user", content: r.user }],
        response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema: r.schema } },
        ...(id === "local-server" ? { chat_template_kwargs: { enable_thinking: false } } : {}), // hidden reasoning would use up the output limit
      });
      const c = d?.choices?.[0], text = c?.message?.content, u = d?.usage;
      if (typeof text !== "string") throw new AiError("provider-error", `${where} sent an answer without text.`);
      const n = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;
      return { text, model: typeof d.model === "string" ? d.model : cfg.model, usage: n(u?.prompt_tokens) && n(u?.completion_tokens) ? { inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens } : null, finish: c.finish_reason === "stop" ? "stop" : c.finish_reason === "length" ? "length" : "other" };
    },
  };
}
export const localServerProvider = (baseUrl: string, cfg: HttpConfig): AiProvider =>
  httpProvider("local-server", { execution: "lan", structuredOutput: "schema", cancellation: true, reportsUsage: true, perRequestFee: false }, lanUrl(baseUrl), cfg, null);
/** `apiKey` lives in memory for one session: it is not a preference, is never written to disk and never appears in an error. */
export const cloudProvider = (baseUrl: string, cfg: HttpConfig, apiKey: string | null): AiProvider =>
  httpProvider("cloud", { execution: "cloud", structuredOutput: "schema", cancellation: true, reportsUsage: true, perRequestFee: true }, cloudUrl(baseUrl), cfg, apiKey);
