// The single door to AI. Order: permission checks -> size limit -> cache -> daily limit -> provider (timeout, cancel) -> validation -> cache.
// It returns an envelope and never throws, so a caller can always fall back to the built-in explanation. It has no access to the learner database.
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import type { AssembledContext, TaskId } from "./context.ts";
import type { AiPrefs } from "./prefs.ts";
import type { AiStore } from "./store.ts";
import { buildPrompt, CONTRACTS, validateOutput, type TaskInputs, type TaskOutputs } from "./tasks.ts";
import { AiError, leavesDevice, type AiErrorCode, type AiProvider, type Execution, type Lang, type ProviderId, type Usage } from "./types.ts";

export const ENVELOPE_VERSION = 1;
export const AI_LABEL = "AI-generated. Not reviewed by a teacher and can be wrong.";
/** Prices are supplied by the caller with a source and date. The app ships none, because prices change and a stale number would be a false claim. */
export type Pricing = { inputPerMillion: number; outputPerMillion: number; currency: string; source: string; asOf: string };
export type AiResponse<T extends TaskId> = {
  version: typeof ENVELOPE_VERSION; task: T; lang: Lang; status: "ok" | "error";
  provider: ProviderId; model: string | null; execution: Execution;
  data: TaskOutputs[T] | null; validation: "valid" | "invalid" | "not-run"; problems: string[]; warnings: string[];
  error: { code: AiErrorCode; message: string } | null;
  /** Stable ids given to the model, and whether any of them was an unreviewed draft. */
  contextRefs: string[]; usedDrafts: boolean;
  label: typeof AI_LABEL; cached: boolean; latencyMs: number; usage: Usage | null;
  cost: { kind: "no-request-fee" } | { kind: "unknown" } | { kind: "estimate"; amount: number; currency: string; source: string; asOf: string };
};
export type RunOptions<T extends TaskId> = {
  task: T; input: TaskInputs[T]; ctx: AssembledContext; prefs: AiPrefs; provider: AiProvider; store: AiStore | null;
  /** True only in a build that has network permission. */
  networkBuild: boolean;
  /** The caller showed the preview and the fee warning for THIS request. Needed for cloud only. */
  feeConfirmed?: boolean; pricing?: Pricing | null; signal?: AbortSignal; now?: () => Date; skipCache?: boolean;
};
export const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const inFlight = new Map<string, Promise<AiResponse<any>>>();

/** Why this provider may not run now, or null. There is no fallback to another provider: the caller sees the reason instead. */
export function blockedReason(prefs: AiPrefs, p: AiProvider, networkBuild: boolean, feeConfirmed = false): AiError | null {
  if (!prefs.enabled || p.id === "disabled") return new AiError("disabled", "AI is off.");
  if (p.id !== prefs.provider) return new AiError("not-configured", "This provider is not the one you selected.");
  if (!leavesDevice(p.capabilities.execution)) return null;
  if (!networkBuild) return new AiError("no-network-build", "This build has no network permission, so it cannot reach a server.");
  if (prefs.localOnly) return new AiError("local-only", "Phone-only mode is on, so nothing may be sent off this phone.");
  if (!p.endpoint) return new AiError("not-configured", "No valid address is set.");
  if (prefs.consentUrl !== p.endpoint) return new AiError("consent-required", "You have not agreed to send data to this address.");
  if (p.capabilities.perRequestFee && !feeConfirmed) return new AiError("fee-not-confirmed", "This service can charge for each request. Confirm this request first.");
  return null;
}
export const requestKey = (o: { provider: ProviderId; endpoint: string; model: string; system: string; user: string; max: number }) => bytesToHex(sha256(utf8ToBytes(JSON.stringify([ENVELOPE_VERSION, o.provider, o.endpoint, o.model, o.system, o.user, o.max]))));

export async function runTask<T extends TaskId>(o: RunOptions<T>): Promise<AiResponse<T>> {
  const t0 = Date.now(), now = o.now ?? (() => new Date()), cap = o.provider.capabilities;
  const base: AiResponse<T> = {
    version: ENVELOPE_VERSION, task: o.task, lang: o.ctx.lang, status: "error", provider: o.provider.id, model: null, execution: cap.execution, data: null, validation: "not-run", problems: [], warnings: [], error: null,
    contextRefs: o.ctx.items.map((i) => i.ref), usedDrafts: o.ctx.items.some((i) => i.trust === "draft"), label: AI_LABEL, cached: false, latencyMs: 0, usage: null, cost: { kind: cap.perRequestFee ? "unknown" : "no-request-fee" },
  };
  const fail = (code: AiErrorCode, message: string, more: Partial<AiResponse<T>> = {}): AiResponse<T> => ({ ...base, ...more, latencyMs: Date.now() - t0, error: { code, message } });
  const blocked = blockedReason(o.prefs, o.provider, o.networkBuild, o.feeConfirmed);
  if (blocked) return fail(blocked.code, blocked.message);
  if (o.signal?.aborted) return fail("cancelled", "Cancelled.");
  const { system, user } = buildPrompt(o.task, o.input, o.ctx), size = system.length + user.length;
  if (size > o.prefs.maxContextChars + 2500) return fail("context-too-large", `The request is ${size} characters long, over your limit.`); // 2500 = fixed instructions
  const max = Math.min(CONTRACTS[o.task].maxOutputTokens, o.prefs.maxOutputTokens);
  const key = requestKey({ provider: o.provider.id, endpoint: o.provider.endpoint ?? "", model: o.provider.model ?? "", system, user, max });
  if (o.store && !o.skipCache) {
    const hit = await o.store.get(key).catch(() => null);
    if (hit) {
      const v = validateOutput(o.task, o.input, o.ctx, hit.output); // re-checked: the rules may be stricter than when it was stored
      if (v.status === "valid") return { ...base, status: "ok", model: hit.model, data: v.data, validation: "valid", warnings: v.warnings, cached: true, latencyMs: Date.now() - t0, cost: { kind: "no-request-fee" } };
    }
  }
  // Cancelling one of two identical callers must not cancel the other, so only callers without their own signal share a request.
  if (!o.signal && inFlight.has(key)) return inFlight.get(key)! as Promise<AiResponse<T>>;
  const run = (async (): Promise<AiResponse<T>> => {
    const day = localDay(now());
    if (o.store) {
      try {
        if (o.prefs.dailyLimit > 0 && (await o.store.usage(day)).requests >= o.prefs.dailyLimit) return fail("limit-reached", `You reached your limit of ${o.prefs.dailyLimit} AI requests today.`);
        await o.store.countRequest(day); // counted before sending: a request that fails or is cancelled may still have been processed
      } catch { return fail("provider-error", "The request counter could not be read, so nothing was sent."); }
    }
    const ctl = new AbortController();
    let stopped: "timeout" | "cancelled" | null = null, onStop = () => {};
    const stop = (why: "timeout" | "cancelled") => { if (stopped) return; stopped = why; ctl.abort(); onStop(); };
    const onAbort = () => stop("cancelled");
    o.signal?.addEventListener("abort", onAbort);
    const timer = setTimeout(() => stop("timeout"), o.prefs.timeoutSec * 1000);
    try {
      // The race makes sure the caller gets control back even when a provider ignores the abort signal.
      const halted = new Promise<never>((_, rej) => { onStop = () => rej(new AiError(stopped!, stopped === "timeout" ? `No answer within ${o.prefs.timeoutSec} seconds.` : "Cancelled.")); });
      const g = await Promise.race([o.provider.generate({ system, user, schema: CONTRACTS[o.task].schema, maxOutputTokens: max, signal: ctl.signal }), halted]);
      const p = o.pricing, cost: AiResponse<T>["cost"] = !cap.perRequestFee ? { kind: "no-request-fee" } : p && g.usage ? { kind: "estimate", amount: (g.usage.inputTokens * p.inputPerMillion + g.usage.outputTokens * p.outputPerMillion) / 1e6, currency: p.currency, source: p.source, asOf: p.asOf } : { kind: "unknown" };
      const meta = { model: g.model, usage: g.usage, cost };
      if (g.usage && o.store) await o.store.addTokens(day, g.usage.inputTokens, g.usage.outputTokens).catch(() => {});
      if (g.finish === "length") return fail("truncated", "The answer was cut off by the output limit.", meta);
      const v = validateOutput(o.task, o.input, o.ctx, g.text);
      if (v.status === "invalid") return fail("invalid-output", "The answer failed the checks, so it is not shown.", { ...meta, validation: "invalid", problems: v.problems, warnings: v.warnings });
      if (o.store && o.prefs.keepHistory) await o.store.put({ key, task: o.task, lang: o.ctx.lang, provider: o.provider.id, model: g.model, refs: base.contextRefs, output: JSON.stringify(v.data), warnings: v.warnings, createdAt: now().toISOString() }).catch(() => {});
      return { ...base, ...meta, status: "ok", data: v.data, validation: "valid", warnings: v.warnings, latencyMs: Date.now() - t0 };
    } catch (e: any) {
      const err = stopped ? new AiError(stopped, stopped === "timeout" ? `No answer within ${o.prefs.timeoutSec} seconds.` : "Cancelled.") : e instanceof AiError ? e : new AiError("provider-error", "The provider failed.");
      return fail(err.code, err.message);
    } finally { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); }
  })();
  if (o.signal) return run;
  inFlight.set(key, run);
  try { return await run; } finally { inFlight.delete(key); }
}
/** Exactly what would be sent, for the preview. */
export function previewRequest<T extends TaskId>(task: T, input: TaskInputs[T], ctx: AssembledContext) {
  const p = buildPrompt(task, input, ctx);
  return { ...p, characters: p.system.length + p.user.length, items: ctx.items.map((i) => ({ ref: i.ref, title: i.title, trust: i.trust })), dropped: ctx.dropped };
}
