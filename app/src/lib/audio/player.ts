// Sentence-level audio player over the single native engine. One sequencer, two sources: platform TTS or a local audio clip (a whole
// file per sentence, or a segment of a passage file). Synchronisation is per sentence: TTS gives no reliable word timing, so none is
// invented. Pure logic with injected native + scheduler, tested in Node with a fake.
import type { AudioNative, Lang } from "./types.ts";

export type Clip = { path: string; startMs?: number; endMs?: number };
export type Item = { ord: number; text: string; clip?: Clip | null };
export type PlayerState = "idle" | "playing" | "paused" | "ended" | "unavailable";
export type Repeat = { mode: "off" } | { mode: "one" } | { mode: "range"; a: number; b: number };
export type PlayerEvent = { state: PlayerState; index: number; reason?: string };
export type Scheduler = { every(ms: number, fn: () => void): () => void };
export type PlayerConfig = { lang: Lang; tag: string; voiceName?: string | null; rate: number; scheduler?: Scheduler };

export const RATES = [0.6, 0.75, 1, 1.25, 1.5];
export const defaultScheduler: Scheduler = { every: (ms, fn) => { const h = setInterval(fn, ms); return () => clearInterval(h); } };

export class SentencePlayer {
  state: PlayerState = "idle";
  index = 0;
  repeat: Repeat = { mode: "off" };
  reason: string | undefined;
  private items: Item[] = [];
  private epoch = 0;
  private continuous = true;
  private cancelPoll: (() => void) | null = null;
  private subs = new Set<(e: PlayerEvent) => void>();
  private unsub: Array<() => void> = [];
  private current: { kind: "tts" | "file"; id: string } | null = null;

  private native: AudioNative;
  cfg: PlayerConfig;
  private pausedFile = false;

  constructor(native: AudioNative, cfg: PlayerConfig) {
    this.native = native;
    this.cfg = cfg;
    this.unsub.push(native.on("onTtsDone", (e) => this.onDone("tts", e?.id)));
    this.unsub.push(native.on("onTtsError", (e) => this.onFail("tts", e?.id, `speech engine error ${e?.code ?? ""}`.trim())));
    this.unsub.push(native.on("onPlayerDone", () => this.onDone("file", this.current?.id)));
    this.unsub.push(native.on("onPlayerError", () => this.onFail("file", this.current?.id, "audio file could not be played")));
  }

  subscribe(fn: (e: PlayerEvent) => void): () => void { this.subs.add(fn); return () => { this.subs.delete(fn); }; }
  private emit(): void { const e = { state: this.state, index: this.index, reason: this.reason }; this.subs.forEach((f) => f(e)); }
  private set(state: PlayerState, reason?: string): void { this.state = state; this.reason = reason; this.emit(); }

  setItems(items: Item[]): void { this.items = items; if (this.index >= items.length) this.index = Math.max(0, items.length - 1); }
  get length(): number { return this.items.length; }
  setVoice(tag: string, voiceName: string | null): void { this.cfg.tag = tag; this.cfg.voiceName = voiceName; }

  /** Start at `index`. continuous: go on to the following sentences; otherwise play this one sentence (and repeat it when repeat is "one"). */
  async playFrom(index: number, continuous = true): Promise<void> {
    if (!this.items.length) return;
    this.halt();
    this.continuous = continuous;
    this.index = Math.max(0, Math.min(index, this.items.length - 1));
    await this.start();
  }
  async playSentence(index: number): Promise<void> { return this.playFrom(index, false); }

  private halt(): void { this.epoch++; this.cancelPoll?.(); this.cancelPoll = null; this.current = null; }

  private async start(): Promise<void> {
    const item = this.items[this.index];
    const ep = this.epoch;
    const id = `${ep}:${this.index}`;
    this.set("playing");
    if (item.clip) {
      this.current = { kind: "file", id };
      try {
        const c = item.clip;
        await this.native.playFile(c.path, this.cfg.rate, c.startMs ?? 0);
        if (ep !== this.epoch) return;
        if (c.endMs !== undefined) {
          // A segment of a passage file: finish when the position reaches its end.
          this.cancelPoll = (this.cfg.scheduler ?? defaultScheduler).every(60, async () => {
            if (ep !== this.epoch) return;
            const st = await this.native.playerStatus();
            if (ep === this.epoch && (st.positionMs >= c.endMs! || !st.active)) { this.cancelPoll?.(); this.cancelPoll = null; await this.native.playerPause(); this.onDone("file", id); }
          });
        }
      } catch (e: any) {
        if (ep === this.epoch) this.fail(`audio file could not be played: ${e?.message ?? e}`);
      }
      return;
    }
    this.current = { kind: "tts", id };
    const r = await this.native.ttsSpeak(id, item.text, this.cfg.tag, this.cfg.voiceName ?? null, this.cfg.rate, this.cfg.lang === "zh");
    if (ep !== this.epoch) return;
    if (r !== "ok") this.fail(r === "no-voice" ? "no voice for this language" : r === "unavailable" ? "no speech engine" : "speech failed");
  }

  private fail(reason: string): void { this.halt(); this.set("unavailable", reason); }
  private onFail(kind: "tts" | "file", id: string | undefined, reason: string): void { if (this.current && this.current.kind === kind && this.current.id === id) this.fail(reason); }

  private onDone(kind: "tts" | "file", id: string | undefined): void {
    if (!this.current || this.current.kind !== kind || this.current.id !== id) return; // a stale event from a sentence we already left
    this.cancelPoll?.(); this.cancelPoll = null;
    const next = this.nextIndex();
    if (next === null) { this.halt(); this.set("ended"); return; }
    this.index = next;
    this.halt();
    void this.start();
  }

  private nextIndex(): number | null {
    const r = this.repeat, last = this.items.length - 1;
    if (r.mode === "one") return this.index;
    if (!this.continuous && r.mode !== "range") return null;
    if (r.mode === "range") return this.index >= r.b ? r.a : this.index + 1;
    return this.index >= last ? null : this.index + 1;
  }

  async pause(): Promise<void> {
    if (this.state !== "playing") return;
    const kind = this.current?.kind;
    if (kind === "file") { this.cancelPoll?.(); await this.native.playerPause(); this.epoch++; this.pausedFile = true; }
    else { this.halt(); await this.native.ttsStop(); this.pausedFile = false; } // TTS cannot pause: resume speaks the sentence again from its start
    this.set("paused");
  }
  async resume(): Promise<void> {
    if (this.state !== "paused") return;
    if (this.pausedFile && this.items[this.index]?.clip && this.items[this.index].clip!.endMs === undefined) { this.pausedFile = false; this.epoch++; const ep = this.epoch; this.current = { kind: "file", id: `${ep}:${this.index}` }; await this.native.playerResume(); this.set("playing"); return; }
    this.pausedFile = false;
    this.halt();
    await this.start();
  }
  async stop(): Promise<void> {
    this.halt(); await this.native.ttsStop(); await this.native.playerStop(); this.pausedFile = false;
    if (this.state !== "idle") this.set("idle");
  }
  async replay(): Promise<void> { return this.playFrom(this.index, this.continuous); }
  async next(): Promise<void> { return this.playFrom(Math.min(this.index + 1, this.items.length - 1), this.continuous); }
  async previous(): Promise<void> { return this.playFrom(Math.max(this.index - 1, 0), this.continuous); }

  setRepeat(r: Repeat): void {
    if (r.mode === "range") { const a = Math.max(0, Math.min(r.a, r.b)), b = Math.min(this.items.length - 1, Math.max(r.a, r.b)); this.repeat = { mode: "range", a, b }; }
    else this.repeat = r;
  }

  /** Change speed. A sentence already being spoken restarts at the new speed (the platform cannot change it mid-utterance); a playing file changes at once. */
  async setRate(rate: number): Promise<void> {
    this.cfg.rate = rate;
    if (this.state !== "playing") return;
    if (this.current?.kind === "file") await this.native.playerSetRate(rate);
    else await this.playFrom(this.index, this.continuous);
  }

  dispose(): void { this.halt(); this.unsub.forEach((u) => u()); this.unsub = []; this.subs.clear(); void this.native.ttsStop(); void this.native.playerStop(); }
}
