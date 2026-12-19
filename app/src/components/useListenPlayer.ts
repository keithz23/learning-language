import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/AppContext";
import { native } from "@/lib/audio/platform";
import { chooseVoice, DEFAULT_TAG, VoiceChoice } from "@/lib/audio/voices";
import { Clip, Item, PlayerEvent, Repeat, SentencePlayer } from "@/lib/audio/player";
import { AudioPrefs, DEFAULT_AUDIO, loadAudioPrefs, saveAudioPrefs } from "@/lib/audioPrefs";
import type { Lang } from "@/lib/reader";

export type Speech = { loading: boolean; engine: boolean; choice: VoiceChoice | null; languageStatus: number | undefined; reload: () => void };

/** What the platform speech engine can do for one language, read from the system (voices, installed state, network requirement). */
export function useSpeech(lang: Lang | undefined, wanted: string | null | undefined): Speech {
  const [s, setS] = useState<Omit<Speech, "reload">>({ loading: true, engine: false, choice: null, languageStatus: undefined });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!lang) return;
    let live = true;
    void (async () => {
      const info = await native.ttsInfo().catch(() => ({ available: false }));
      if (!info.available) return live && setS({ loading: false, engine: false, choice: null, languageStatus: undefined });
      const voices = await native.ttsVoices().catch(() => []);
      const choice = chooseVoice(voices, lang, wanted);
      const status = choice.voice ? undefined : await native.ttsLanguageStatus(DEFAULT_TAG[lang]).catch(() => -2);
      if (live) setS({ loading: false, engine: true, choice, languageStatus: status });
    })();
    return () => { live = false; };
  }, [lang, wanted, tick]);
  return { ...s, reload: useCallback(() => setTick((n) => n + 1), []) };
}

export function useAudioPrefs() {
  const { state } = useApp();
  const [prefs, setPrefs] = useState<AudioPrefs>(DEFAULT_AUDIO);
  useEffect(() => { if (state.status === "ready") void loadAudioPrefs(state.user).then(setPrefs); }, [state]);
  const update = useCallback((p: Parameters<typeof saveAudioPrefs>[1]) => {
    setPrefs((cur) => ({ ...cur, ...(p.rate !== undefined ? { rate: p.rate } : {}), ...(p.transcript !== undefined ? { transcript: p.transcript } : {}),
      ...(p.contractions ? { contractions: p.contractions } : {}), ...(p.acceptSimplified !== undefined ? { acceptSimplified: p.acceptSimplified } : {}),
      voice: { en: p.voiceEn !== undefined ? p.voiceEn : cur.voice.en, zh: p.voiceZh !== undefined ? p.voiceZh : cur.voice.zh } }));
    if (state.status === "ready") void saveAudioPrefs(state.user, p);
  }, [state]);
  return { prefs, update };
}

/** One SentencePlayer for a screen: created for the language/voice, stopped when the screen goes away. */
export function usePlayer(lang: Lang | undefined, items: Item[], speech: Speech, rate: number, scheduler?: undefined) {
  const [ev, setEv] = useState<PlayerEvent>({ state: "idle", index: 0 });
  const ref = useRef<SentencePlayer | null>(null);
  const usable = speech.engine && (speech.choice?.voice != null || (speech.languageStatus ?? -2) >= 0);
  const hasClips = items.length > 0 && items.every((i) => i.clip);
  useEffect(() => {
    if (!lang || speech.loading) return;
    const tag = speech.choice?.localeUsed ?? DEFAULT_TAG[lang];
    const p = new SentencePlayer(native, { lang, tag, voiceName: speech.choice?.voice?.name ?? null, rate, scheduler });
    p.setItems(items);
    const un = p.subscribe(setEv);
    ref.current = p;
    return () => { un(); p.dispose(); ref.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, speech.loading, speech.choice?.voice?.name, speech.choice?.localeUsed, items]);
  useEffect(() => { void ref.current?.setRate(rate); }, [rate]);
  const act = useMemo(() => ({
    playFrom: (i: number, continuous = true) => ref.current?.playFrom(i, continuous),
    playSentence: (i: number) => ref.current?.playSentence(i),
    pause: () => ref.current?.pause(), resume: () => ref.current?.resume(), stop: () => ref.current?.stop(),
    next: () => ref.current?.next(), previous: () => ref.current?.previous(), replay: () => ref.current?.replay(),
    setRepeat: (r: Repeat) => { ref.current?.setRepeat(r); },
  }), []);
  return { ev, usable: usable || hasClips, hasClips, act };
}
export type { Clip };

import { clipsForPassage, extractClip } from "@/lib/audioPacks";
import { Availability, chooseClips, LOCALE_PREFERENCE, provenanceText } from "@/lib/audioPack";
import type { Transcript } from "@/components/useTranscript";

/** The sentences to play: an installed audio pack's clip where one exists for a sentence, otherwise the device voice reads the text. */
export function useAudioSource(tr: Transcript | null | undefined): { items: Item[]; availability: Availability; provenance: string; loading: boolean } {
  const [r, setR] = useState<{ items: Item[]; availability: Availability; provenance: string; loading: boolean }>({ items: [], availability: "none", provenance: "", loading: true });
  useEffect(() => {
    if (!tr) return setR({ items: [], availability: "none", provenance: "", loading: tr === undefined });
    let live = true;
    void (async () => {
      const base: Item[] = tr.flat.map((f) => ({ ord: f.ord, text: f.text }));
      if (tr.kind !== "pack") return live && setR({ items: base, availability: "none", provenance: "", loading: false });
      try {
        const rows = await clipsForPassage(tr.id);
        const pick = chooseClips(rows, base.length, LOCALE_PREFERENCE[tr.lang]);
        const items: Item[] = [];
        const used: typeof rows = [];
        for (let i = 0; i < base.length; i++) {
          const c = pick.clips[i];
          if (!c) { items.push(base[i]); continue; }
          const meta = rows.find((x) => x.id === c.id)!;
          try { items.push({ ...base[i], clip: { path: await extractClip(meta), startMs: c.startMs ?? undefined, endMs: c.endMs ?? undefined } }); used.push(meta); }
          catch { items.push(base[i]); } // a clip that fails its hash check is not played
        }
        const availability: Availability = used.length === 0 ? "none" : used.length === base.length ? "full" : "partial";
        if (live) setR({ items, availability, provenance: provenanceText(used), loading: false });
      } catch { if (live) setR({ items: base, availability: "none", provenance: "", loading: false }); }
    })();
    return () => { live = false; };
  }, [tr]);
  return r;
}
