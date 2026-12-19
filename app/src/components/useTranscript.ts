import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/AppContext";
import { getText, splitSentences, Lang } from "@/lib/reader";
import { listPassages, passageParagraphs } from "@/lib/readingPack";
import type { ReadPara } from "@/components/Reader";
import type { Kind } from "@/lib/listening";

export type FlatSentence = { ord: number; pi: number; si: number; text: string; translation?: { text: string; lang: string; evidence: string } | null };
export type Transcript = { kind: Kind; id: string; lang: Lang; title: string; subtitle: string | null; unreviewed: boolean; paras: ReadPara[]; flat: FlatSentence[]; packId?: string };

/** The reading content reused as a listening transcript: a pack passage or an imported text. Nothing is copied into a second database. */
export function useTranscript(kind: Kind, id: string | undefined, pack: string | undefined): Transcript | null | undefined {
  const { state } = useApp();
  const [t, setT] = useState<Transcript | null | undefined>(undefined);
  useEffect(() => {
    if (state.status !== "ready" || !id) return;
    let live = true;
    void (async () => {
      let r: Transcript | null = null;
      if (kind === "pack") {
        const pk = state.reading.find((x) => x.manifest.packId === pack);
        const p = pk ? (await listPassages(pk.db, pk.manifest)).find((x) => x.id === id) : undefined;
        if (pk && p) {
          const ps = await passageParagraphs(pk.db, p.id);
          const paras: ReadPara[] = ps.map((sents, i) => ({ key: String(i), start: sents[0].ord, sentences: sents.map((x) => ({ text: x.text + (p.lang === "en" ? " " : ""), translation: x.translation })) }));
          r = { kind, id: p.id, lang: p.lang, title: p.title, subtitle: p.titleAlt ?? p.summary, unreviewed: p.reviewedBy.startsWith("UNREVIEWED"), paras, flat: flatten(paras), packId: p.packId };
        }
      } else {
        const tx = await getText(state.user, id);
        if (tx) {
          const paras: ReadPara[] = tx.body.split("\n").filter((l) => l.trim()).map((p, i) => ({ key: String(i), start: i, sentences: splitSentences(p).map((x) => ({ text: x })) }));
          r = { kind, id: tx.id, lang: tx.language_code, title: tx.title, subtitle: null, unreviewed: false, paras, flat: flatten(paras) };
        }
      }
      if (live) setT(r);
    })();
    return () => { live = false; };
  }, [state, kind, id, pack]);
  return t;
}
function flatten(paras: ReadPara[]): FlatSentence[] {
  const out: FlatSentence[] = [];
  paras.forEach((p, pi) => p.sentences.forEach((s, si) => out.push({ ord: out.length, pi, si, text: s.text.trim(), translation: s.translation })));
  return out;
}
export const useFlat = (t: Transcript | null | undefined) => useMemo(() => t?.flat ?? [], [t]);
