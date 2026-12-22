// AI settings and diagnostics. A test bench for the provider layer, not a tutor: it runs fixed tasks with bounded input and shows everything that happened.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { DEVICE_RUNTIME, hasNetworkPermission, knowledgeDeps, openAiStore, providerFor } from "@/lib/ai/appDeps";
import { assembleContext, learnerPart, type AssembledContext, type RefItem, type TaskId } from "@/lib/ai/context";
import { retrieve, type KnowledgeQuery } from "@/lib/ai/knowledge";
import { importModel, listModels, removeModel, type InstalledModel } from "@/lib/ai/modelStore";
import { modelKey } from "@/lib/ai/models";
import { loadAiPrefs, saveAiPrefs, type AiPrefs } from "@/lib/ai/prefs";
import { blockedReason, localDay, previewRequest, runTask, type AiResponse } from "@/lib/ai/service";
import type { AiStore } from "@/lib/ai/store";
import type { TaskInputs } from "@/lib/ai/tasks";
import { executionText, leavesDevice, type Lang, type ProviderId, type ProviderStatus } from "@/lib/ai/types";
import { lanUrl } from "@/lib/ai/urls";
import { useApp } from "@/lib/AppContext";
import { listConcepts } from "@/lib/grammarPacks";
import { learnerContext } from "@/lib/learnerContext";
import { useUi } from "@/lib/theme";
import { Button, Segmented } from "@/lib/ui";

type Bench = "explain_vocabulary" | "explain_grammar" | "generate_examples" | "writing_feedback" | "suggest_practice";
const ASK: Record<Bench, { label: string; hint: string; sample: Record<Lang, string> }> = {
  explain_vocabulary: { label: "Word", hint: "A word to explain", sample: { en: "weather", zh: "方便" } },
  explain_grammar: { label: "Grammar", hint: "A grammar question", sample: { en: "When do I use a or an?", zh: "什麼時候用「了」？" } },
  generate_examples: { label: "Examples", hint: "A word to use in sentences", sample: { en: "weather", zh: "捷運" } },
  writing_feedback: { label: "Writing", hint: "One or two sentences to check", sample: { en: "Yesterday I go to the market.", zh: "我有三個書。" } },
  suggest_practice: { label: "Practice", hint: "", sample: { en: "", zh: "" } },
};
const TRUST = { dictionary: "Dictionary", reviewed: "Reviewed lesson", draft: "Unreviewed draft" } as const;
const GB = (n: number) => `${(n / 1e9).toFixed(2)} GB`;
type Prepared = { task: Bench; input: any; ctx: AssembledContext; missing: string[] };

export default function AiScreen() {
  const { c, s } = useUi();
  const { state } = useApp();
  const ready = state.status === "ready" ? state : null;
  const [prefs, setPrefs] = useState<AiPrefs | null>(null);
  const [net, setNet] = useState(false);
  const [store, setStore] = useState<AiStore | null>(null);
  const [models, setModels] = useState<{ models: InstalledModel[]; issues: string[] }>({ models: [], issues: [] });
  const [usage, setUsage] = useState({ requests: 0, inputTokens: 0, outputTokens: 0, saved: 0 });
  const [status, setStatus] = useState<ProviderStatus | null>(null);
  const [server, setServer] = useState({ baseUrl: "", model: "" });
  const [lang, setLang] = useState<Lang>("en");
  const [task, setTask] = useState<Bench>("explain_vocabulary");
  const [text, setText] = useState(ASK.explain_vocabulary.sample.en);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [result, setResult] = useState<AiResponse<TaskId> | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const run = useRef<AbortController | null>(null), imp = useRef<AbortController | null>(null);
  useEffect(() => () => { run.current?.abort(); imp.current?.abort(); }, []); // leaving the screen stops the work

  const refreshUsage = useCallback(async (st: AiStore) => setUsage({ ...(await st.usage(localDay(new Date()))), saved: (await st.list(200)).length }), []);
  const user = ready?.user;
  useFocusEffect(useCallback(() => {
    if (!user) return;
    void (async () => {
      try {
        const p = await loadAiPrefs(user), st = await openAiStore();
        setNet(await hasNetworkPermission()); setServer(p.server); setStore(st); setModels(await listModels()); await refreshUsage(st); setPrefs(p);
      } catch (e: any) { setMessage(String(e?.message ?? e)); }
    })();
  }, [user, refreshUsage]));
  if (!ready || !prefs) return <View style={[s.screen, { justifyContent: "center" }]}>{message ? <Text style={s.err}>{message}</Text> : <ActivityIndicator color={c.primary} />}</View>;

  const provider = providerFor(prefs, models.models), blocked = blockedReason(prefs, provider, net);
  const save = async (patch: Partial<AiPrefs>) => { setStatus(null); setPrepared(null); setResult(null); setPrefs(await saveAiPrefs(ready.user, { ...prefs, ...patch })); };
  const checkStatus = async () => { setStatus(null); setStatus(blocked ? { state: "unavailable", detail: blocked.message, model: provider.model } : await provider.status()); };
  const agree = () => {
    const url = lanUrl(server.baseUrl);
    if (!url || !server.model.trim()) { setFormError("Enter an address on your own network, such as http://192.168.1.20:11434, and a model name."); return; }
    Alert.alert("Send data to this computer?", `Each AI request will send the text shown in the preview to ${url}. The connection is not encrypted, so use it only on a network you trust. Grammar and practice requests can include up to 3 of your past mistakes, your lesson level, daily minutes and target date. Recordings, notes, saved words and review history are never sent.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Allow", onPress: () => { setFormError(null); void save({ server: { baseUrl: server.baseUrl.trim(), model: server.model.trim() }, consentUrl: url, localOnly: false }); } },
    ]);
  };
  const prepare = async (): Promise<Prepared> => {
    const deps = knowledgeDeps(ready.content, ready.reading), typed = text.trim(), concepts = task === "explain_grammar" || task === "suggest_practice" ? await listConcepts(lang) : [];
    const learner = await learnerContext(ready.user, lang, new Date());
    // One at a time: each lookup opens and closes the pack. Also written without `await` inside an object literal, which came out undefined in the Hermes release build (2026-12-22).
    const queries: KnowledgeQuery[] = task === "suggest_practice" ? concepts.slice(0, 5).map((x) => ({ conceptId: x.id })) : [task === "explain_vocabulary" || task === "generate_examples" ? { words: [typed] } : {}];
    const items: RefItem[] = [], missing: string[] = [];
    for (const q of queries) { const r = await retrieve(lang, q, deps); items.push(...r.items); missing.push(...r.missing); }
    const ctx = assembleContext({ lang, items, learner: learnerPart(task, learner), includeDrafts: prefs.includeDrafts, maxChars: prefs.maxContextChars });
    const input: { [K in Bench]: TaskInputs[K] } = {
      explain_vocabulary: { word: typed }, explain_grammar: { question: typed }, generate_examples: { target: typed, count: 3 },
      writing_feedback: { prompt: "Free writing", text: typed }, suggest_practice: { available: ctx.items.map((i) => i.handle) },
    };
    return { task, input: input[task], ctx, missing };
  };
  const guard = async (f: () => Promise<void>) => { setMessage(null); try { await f(); } catch (e: any) { setMessage(String(e?.message ?? e)); } };
  const usable = (p: Prepared) => (p.task !== "suggest_practice" || p.ctx.items.length > 0 ? null : "No reviewed grammar lessons are installed, so there is nothing to suggest from.");
  const preview = () => guard(async () => { setResult(null); setPrepared(await prepare()); });
  const start = () => guard(async () => {
    if (!text.trim() && task !== "suggest_practice") { setMessage("Type something first."); return; }
    const p = await prepare(), why = usable(p);
    setPrepared(p); setResult(null);
    if (why) { setMessage(why); return; }
    const ctl = new AbortController(); run.current = ctl; setBusy(true);
    try { setResult(await runTask({ task: p.task, input: p.input, ctx: p.ctx, prefs, provider, store, networkBuild: net, signal: ctl.signal })); if (store) await refreshUsage(store); }
    finally { setBusy(false); run.current = null; }
  });
  const addModel = () => guard(async () => {
    const ctl = new AbortController(); imp.current = ctl; setImporting("Choose the manifest and the .gguf file");
    try {
      let shown = 0;
      const r = await importModel({ runtime: DEVICE_RUNTIME?.name ?? null, signal: ctl.signal, onProgress: (step, n, total) => { const pct = Math.floor((n / total) * 100); if (step === "verify") setImporting("Checking the file"); else if (pct !== shown) { shown = pct; setImporting(`Copying: ${pct}%`); } } });
      if (r) { setModels(await listModels()); setMessage([`Imported ${r.manifest.displayName}.`, ...r.warnings].join(" ")); }
    } finally { setImporting(null); imp.current = null; }
  });
  const dropModel = (m: InstalledModel) => Alert.alert(`Remove ${m.manifest.displayName}?`, `This frees ${GB(m.manifest.artifact.bytes)}. Your learning data is not affected.`, [
    { text: "Cancel", style: "cancel" },
    { text: "Remove", style: "destructive", onPress: () => void guard(async () => { removeModel(m.manifest); if (prefs.deviceModel === modelKey(m.manifest)) await save({ deviceModel: null }); setModels(await listModels()); }) },
  ]);
  const clear = () => Alert.alert("Clear AI answers?", "Every saved AI answer on this phone is deleted. Your learning data and today's request count stay.", [
    { text: "Cancel", style: "cancel" }, { text: "Clear", style: "destructive", onPress: () => void guard(async () => { if (store) { await store.clear(); await refreshUsage(store); setResult(null); } }) },
  ]);
  const pick = (t: Bench, l: Lang) => { setTask(t); setLang(l); setText(ASK[t].sample[l]); setPrepared(null); setResult(null); };
  const pv = prepared && previewRequest(prepared.task, prepared.input, prepared.ctx);

  return (
    <ScrollView style={s.screen} contentContainerStyle={{ paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
      <Text style={s.muted}>A test bench for optional AI help. AI answers are not reviewed and never change your progress, review schedule, mistakes or goals.</Text>
      <Text style={s.section}>AI</Text>
      <Segmented label="AI" value={prefs.enabled ? "on" : "off"} onChange={(v) => void save({ enabled: v === "on" })} options={[{ value: "off", label: "Off" }, { value: "on", label: "On" }]} />
      {prefs.enabled ? <>
        <Text style={s.section}>Provider</Text>
        <Segmented<ProviderId> label="AI provider" value={prefs.provider} onChange={(v) => void save({ provider: v })} options={[{ value: "mock", label: "Test" }, { value: "device", label: "This phone" }, { value: "local-server", label: "My computer" }]} />
        <Text style={[s.muted, { marginTop: 8 }]}>If the provider you choose cannot run, nothing else is used instead. Internet AI services cannot be set up in this version.</Text>
        {prefs.provider === "local-server" ? net ? (
          <View style={[s.card, { marginTop: 12 }]}>
            <Text style={s.p}>Address on your network</Text>
            <TextInput style={s.input} value={server.baseUrl} onChangeText={(t) => setServer({ ...server, baseUrl: t })} placeholder="http://192.168.1.20:11434" placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false} keyboardType="url" accessibilityLabel="Server address" />
            <Text style={[s.p, { marginTop: 8 }]}>Model name</Text>
            <TextInput style={s.input} value={server.model} onChangeText={(t) => setServer({ ...server, model: t })} placeholder="qwen3.5:2b" placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Model name" />
            <Text style={[s.muted, { marginTop: 8 }]}>{prefs.consentUrl ? `You allowed sending to ${prefs.consentUrl}.` : "Nothing is sent until you allow this address."}</Text>
            {formError ? <Text accessibilityLiveRegion="polite" style={s.err}>{formError}</Text> : null}
            <Button label="Save and allow" onPress={agree} />
            {prefs.consentUrl ? <Button kind="plain" label="Stop allowing" onPress={() => void save({ consentUrl: null, localOnly: true })} /> : null}
          </View>
        ) : <Text style={[s.p, { marginTop: 8 }]}>This build has no network permission, so it cannot reach a computer. A separate AI network build is needed.</Text> : null}
        {prefs.provider === "device" ? (
          <View style={[s.card, { marginTop: 12 }]}>
            <Text style={s.p}>{DEVICE_RUNTIME ? `Engine: ${DEVICE_RUNTIME.name}` : "This build has no on-device model engine yet. You can import and manage model files, but not run them."}</Text>
            {models.models.map((m) => { const k = modelKey(m.manifest); return (
              <View key={k} style={s.row}>
                <Text style={s.h2}>{m.manifest.displayName}</Text>
                <Text style={s.muted}>{`${m.manifest.modelVersion} · ${m.manifest.quantization} · ${GB(m.manifest.artifact.bytes)} · ${m.manifest.license.spdx}\nFrom ${m.manifest.source.repo}`}</Text>
                {prefs.deviceModel === k ? <Text style={s.muted}>Selected</Text> : <Button kind="plain" label={`Use ${m.manifest.displayName}`} onPress={() => void save({ deviceModel: k })} />}
                <Button kind="plain" label={`Remove ${m.manifest.displayName}`} onPress={() => dropModel(m)} />
              </View>); })}
            {models.issues.map((i) => <Text key={i} style={s.err}>{i}</Text>)}
            {importing ? <><Text accessibilityLiveRegion="polite" style={[s.p, { marginTop: 8 }]}>{importing}</Text><Button kind="plain" label="Cancel import" onPress={() => imp.current?.abort()} /></> : <Button kind="plain" label="Import a model" onPress={addModel} />}
            {message ? <Text accessibilityLiveRegion="polite" style={[s.p, { marginTop: 8 }]}>{message}</Text> : null}
          </View>
        ) : null}
        {prefs.provider !== "disabled" ? <>
          <View style={[s.card, { marginTop: 12 }]}>
            <Text style={s.h2}>{executionText[provider.capabilities.execution]}</Text>
            <Text style={s.muted}>{leavesDevice(provider.capabilities.execution) ? `Sends to: ${provider.endpoint ?? "no address set"}` : "Sends to: nowhere"}</Text>
            <Text style={s.muted}>{`Structured answers: ${provider.capabilities.structuredOutput === "schema" ? "enforced" : "requested"} · Can cancel: ${provider.capabilities.cancellation ? "yes" : "no"} · Reports tokens: ${provider.capabilities.reportsUsage ? "yes" : "no"}`}</Text>
            <Text style={s.muted}>{provider.capabilities.perRequestFee ? "This service can charge for each request." : "No per-request fee. It still uses battery, memory and storage on the device that runs it."}</Text>
            {status ? <Text accessibilityLiveRegion="polite" style={[s.p, { marginTop: 8 }]}>{`${status.state === "ready" ? "Ready" : "Not ready"}: ${status.detail}${status.model ? ` Model: ${status.model}.` : ""}`}</Text> : null}
            <Button kind="plain" label="Check status" onPress={() => void guard(checkStatus)} />
          </View>
          <Text style={s.section}>Limits</Text>
          <Text style={[s.muted, { marginBottom: 6 }]}>Stop waiting after</Text>
          <Segmented label="Timeout" value={prefs.timeoutSec} onChange={(timeoutSec) => void save({ timeoutSec })} options={[30, 60, 180].map((n) => ({ value: n, label: `${n} s` }))} />
          <Text style={[s.muted, { marginTop: 12, marginBottom: 6 }]}>Requests per day</Text>
          <Segmented label="Requests per day" value={prefs.dailyLimit} onChange={(dailyLimit) => void save({ dailyLimit })} options={[{ value: 10, label: "10" }, { value: 50, label: "50" }, { value: 0, label: "No limit" }]} />
          <Text style={[s.muted, { marginTop: 12, marginBottom: 6 }]}>Longest reference text sent</Text>
          <Segmented label="Longest reference text" value={prefs.maxContextChars} onChange={(maxContextChars) => void save({ maxContextChars })} options={[2000, 6000, 12000].map((n) => ({ value: n, label: `${n / 1000}k` }))} />
          <Text style={[s.muted, { marginTop: 12, marginBottom: 6 }]}>Unreviewed drafts as reference</Text>
          <Segmented label="Unreviewed drafts" value={prefs.includeDrafts ? "yes" : "no"} onChange={(v) => void save({ includeDrafts: v === "yes" })} options={[{ value: "no", label: "Leave out" }, { value: "yes", label: "Use, labelled" }]} />
          <Text style={s.section}>Test a task</Text>
          <Segmented label="Language" value={lang} onChange={(l) => pick(task, l)} options={[{ value: "en", label: "English" }, { value: "zh", label: "繁體中文" }]} />
          <View style={{ height: 8 }} />
          <View accessibilityRole="radiogroup" accessibilityLabel="Task" style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {(Object.keys(ASK) as Bench[]).map((t) => (
              <Pressable key={t} accessibilityRole="radio" accessibilityState={{ checked: t === task }} accessibilityLabel={ASK[t].label} onPress={() => pick(t, lang)}
                style={{ minHeight: 44, justifyContent: "center", paddingHorizontal: 16, borderRadius: 999, backgroundColor: t === task ? c.primary : c.chip }}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: t === task ? c.onPrimary : c.text }}>{ASK[t].label}</Text>
              </Pressable>))}
          </View>
          {ASK[task].hint ? <TextInput style={[s.input, { marginTop: 10 }]} value={text} onChangeText={(t) => { setText(t); setPrepared(null); }} maxLength={300} accessibilityLabel={ASK[task].hint} placeholder={ASK[task].hint} placeholderTextColor={c.muted} /> : null}
          <Button kind="plain" label="Preview what is used" onPress={() => void preview()} disabled={busy} />
          {busy ? <><ActivityIndicator style={{ marginTop: 12 }} color={c.primary} /><Button kind="plain" label="Cancel" onPress={() => run.current?.abort()} /></> : <Button label="Run" onPress={() => void start()} disabled={!!blocked} />}
          {blocked ? <Text style={s.err}>{blocked.message}</Text> : null}
        </> : null}
      </> : null}
      {message && prefs.provider !== "device" ? <Text accessibilityLiveRegion="polite" style={[s.p, { marginTop: 12 }]}>{message}</Text> : null}
      {result ? (
        <View style={[s.card, { marginTop: 12 }]}>
          <Text accessibilityLiveRegion="polite" style={s.h2}>{result.status === "ok" ? "Answer" : "No answer"}</Text>
          {result.status === "ok" ? <Text style={[s.muted, { color: c.accent, fontWeight: "600" }]}>{result.label}</Text> : <Text style={s.p}>{result.error?.message}</Text>}
          {result.status === "ok" && result.usedDrafts ? <Text style={s.err}>Based on lesson drafts that nobody has reviewed yet.</Text> : null}
          {result.data ? <Lines v={result.data} source={(h) => prepared?.ctx.items.find((i) => i.handle === h)?.title ?? h} /> : null}
          {result.warnings.map((w) => <Text key={w} style={s.err}>{w}</Text>)}
          {result.problems.map((w) => <Text key={w} style={s.err}>{w}</Text>)}
          <Text style={[s.muted, { marginTop: 8 }]}>{[`Checks: ${result.validation === "valid" ? "passed" : result.validation === "invalid" ? "failed" : "not run"}`, `Time: ${(result.latencyMs / 1000).toFixed(1)} s${result.cached ? " (saved answer)" : ""}`, `Model: ${result.model?.split("/").pop() ?? "none"}`,
            `Tokens: ${result.usage ? `${result.usage.inputTokens} in, ${result.usage.outputTokens} out` : "not reported"}`, result.cost.kind === "no-request-fee" ? "Fee: none for this request" : result.cost.kind === "unknown" ? "Fee: unknown" : `Estimated fee: ${result.cost.amount} ${result.cost.currency}`].join("\n")}</Text>
        </View>
      ) : null}
      {prepared && pv ? (
        <View style={s.card}>
          <Text style={s.h2}>What is used</Text>
          <Text style={s.muted}>{`${pv.characters} characters. ${executionText[provider.capabilities.execution]}.`}</Text>
          {pv.items.map((i) => <Text key={i.ref} style={s.p}>{`${TRUST[i.trust]}: ${i.title}`}</Text>)}
          {!pv.items.length ? <Text style={s.p}>No reference material</Text> : null}
          {pv.dropped.length ? <Text style={s.muted}>{`Left out: ${pv.dropped.filter((d) => d.why === "draft").length} unreviewed drafts, ${pv.dropped.filter((d) => d.why === "limit").length} over the size limit.`}</Text> : null}
          {prepared.missing.length ? <Text style={s.muted}>{`Not in your packs: ${prepared.missing.map((m) => m.replace(/^\w+:/, "")).join(", ")}`}</Text> : null}
          <Text style={[s.muted, { marginTop: 8 }]}>Exact text</Text>
          <Text selectable style={[s.muted, { fontSize: 12 }]}>{`${pv.system}\n\n${pv.user}`}</Text>
        </View>
      ) : null}
      <Text style={s.section}>Saved on this phone</Text>
      <Text style={s.muted}>{`${usage.saved} saved AI answers. Today: ${usage.requests} requests${usage.inputTokens + usage.outputTokens ? `, ${usage.inputTokens} tokens in, ${usage.outputTokens} out` : ""}. Your questions are not saved, only a fingerprint of them.`}</Text>
      <Segmented label="Save answers" value={prefs.keepHistory ? "on" : "off"} onChange={(v) => void save({ keepHistory: v === "on" })} options={[{ value: "on", label: "Save answers" }, { value: "off", label: "Do not save" }]} />
      <Button kind="plain" label="Clear AI answers" onPress={clear} disabled={usage.saved === 0} />
    </ScrollView>
  );
}

const NAME: Record<string, string> = { meaning_vi: "Nghĩa", usage_vi: "Cách dùng", summary_vi: "Tóm tắt", points_vi: "Điểm chính", examples: "Ví dụ", good_vi: "Điểm tốt", issues: "Cần sửa", suggestions: "Gợi ý", refs: "Nguồn" };
/** Plain rendering of a validated answer. */
function Lines({ v, source }: { v: object; source: (handle: string) => string }) {
  const { s } = useUi();
  const flat = (x: any, k: string): string => (typeof x === "string" ? (k === "refs" || k === "ref" ? source(x) : x) : Object.entries(x).map(([n, y]) => flat(y, n)).join("\n"));
  return <>{Object.entries(v).map(([k, x]) => (Array.isArray(x) && !x.length ? null : <View key={k} style={{ marginTop: 8 }}><Text style={s.muted}>{NAME[k] ?? k}</Text>{(Array.isArray(x) ? x : [x]).map((y, i) => <Text key={i} selectable style={s.p}>{flat(y, k)}</Text>)}</View>))}</>;
}
