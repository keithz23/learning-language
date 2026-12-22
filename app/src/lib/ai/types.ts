// Contracts between the learning app and any AI provider. Pure types: no UI, no database, no network.
// Boundary: a provider turns one bounded prompt into text. It never receives a database handle and nothing it returns can change learning records.
export type Lang = "en" | "zh";
export type ProviderId = "disabled" | "mock" | "device" | "local-server" | "cloud";
/** Where inference runs. "lan" and "cloud" both mean that data leaves this phone. */
export type Execution = "none" | "device" | "lan" | "cloud";
export type Capabilities = {
  execution: Execution;
  /** "schema": the runtime constrains decoding to the JSON schema. "prompt": only asked for in the prompt. Output is validated either way. */
  structuredOutput: "schema" | "prompt" | "none";
  cancellation: boolean;
  reportsUsage: boolean;
  perRequestFee: boolean;
};
export type ProviderState = "ready" | "off" | "not-configured" | "unavailable" | "runtime-missing" | "model-missing";
export type ProviderStatus = { state: ProviderState; detail: string; model: string | null };
export type Usage = { inputTokens: number; outputTokens: number };
export type JsonSchema = {
  type: "object" | "array" | "string" | "boolean";
  properties?: Record<string, JsonSchema>; required?: string[]; additionalProperties?: false;
  items?: JsonSchema; minItems?: number; maxItems?: number; minLength?: number; maxLength?: number;
};
export type GenRequest = { system: string; user: string; schema: JsonSchema; maxOutputTokens: number; signal: AbortSignal };
export type GenResult = {
  text: string; model: string;
  /** Only what the runtime reported. Never estimated here. */
  usage: Usage | null;
  finish: "stop" | "length" | "other";
};
export interface AiProvider {
  readonly id: ProviderId;
  readonly capabilities: Capabilities;
  /** The exact address data is sent to; null when nothing leaves the phone. Consent is compared with this value. */
  readonly endpoint: string | null;
  readonly model: string | null;
  status(signal?: AbortSignal): Promise<ProviderStatus>;
  generate(r: GenRequest): Promise<GenResult>;
}
export type AiErrorCode =
  | "disabled" | "not-configured" | "unavailable" | "local-only" | "no-network-build" | "consent-required" | "fee-not-confirmed"
  | "timeout" | "cancelled" | "context-too-large" | "limit-reached" | "truncated" | "invalid-output" | "provider-error";
export class AiError extends Error {
  code: AiErrorCode;
  constructor(code: AiErrorCode, message: string) { super(message); this.code = code; this.name = "AiError"; }
}
export const leavesDevice = (e: Execution): boolean => e === "lan" || e === "cloud";
export const executionText: Record<Execution, string> = {
  none: "Nothing runs", device: "Runs on this phone. Nothing is sent", lan: "Runs on your own computer. Data leaves this phone over your local network", cloud: "Runs on an internet service. Data leaves this phone",
};
