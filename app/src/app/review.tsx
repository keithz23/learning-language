import React, { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useApp } from "@/lib/AppContext";
import { endSession, ensureCards, getCardState, getQueue, previewIntervals, QueueCard, rateCard, Rating, startSession, undoReview } from "@/lib/cards";
import { formatInterval, prefsFor, startOfLocalDay, uuid4 } from "@/lib/logic";
import { resolveRef } from "@/lib/contentDb";
import { definitionsFor } from "@/lib/learn";
import { useUi } from "@/lib/theme";
import { Button } from "@/lib/ui";

const REQUEUE_WITHIN_MS = 30 * 60000; // cards that come due again within the session are shown again
const BUTTONS: { r: Rating; label: string }[] = [{ r: 1, label: "Again" }, { r: 2, label: "Hard" }, { r: 3, label: "Good" }, { r: 4, label: "Easy" }];

type Done = { eventId: string; card: QueueCard; requeued: boolean; rating: Rating };

export default function Review() {
  const { deck } = useLocalSearchParams<{ deck: string }>();
  const { state, settings } = useApp();
  const { c, s } = useUi();
  const router = useRouter();
  const top = useSafeAreaInsets().top;
  const [queue, setQueue] = useState<QueueCard[] | null>(null);
  const [pos, setPos] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [eventId, setEventId] = useState(uuid4());
  const [last, setLast] = useState<Done | null>(null);
  const [counts, setCounts] = useState<Record<Rating, number>>({ 1: 0, 2: 0, 3: 0, 4: 0 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const session = useRef<{ id: string; start: Date } | null>(null);

  useEffect(() => {
    if (state.status === "loading" || state.status === "error" || !settings) return;
    void (async () => {
      const now = new Date();
      const lang = settings.mode;
      const deckId = deck && deck !== "all" ? deck : null;
      await ensureCards(state.user, lang, deckId, now);
      setQueue(await getQueue(state.user, { lang, deckId, now, dayStart: startOfLocalDay(now), newLimit: prefsFor(settings, lang).newPerDay }));
      session.current = { id: await startSession(state.user, lang, now), start: now };
    })().catch((e) => setError(String(e?.message ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const close = useCallback(async () => {
    if (state.status !== "loading" && state.status !== "error" && session.current) {
      await endSession(state.user, session.current.id, session.current.start, new Date()).catch(() => {});
      session.current = null;
    }
    router.back();
  }, [state, router]);

  const card = queue && pos < queue.length ? queue[pos] : null;
  // English definitions come from the installed dictionary (sense.definition), so cards saved before they existed show them too.
  const [defs, setDefs] = useState<string[]>([]);
  const cardRef = card?.contentRef ?? null;
  useEffect(() => {
    let live = true;
    setDefs([]);
    if (!cardRef || state.status !== "ready") return;
    (async () => {
      const r = await resolveRef(state.content, cardRef);
      if (!r.id) return;
      const m = await definitionsFor(state.content, [r.id]);
      if (live) setDefs((m.get(r.id) ?? []).slice(0, 2));
    })().catch(() => {});
    return () => { live = false; };
  }, [cardRef, state]);
  const finished = queue != null && !card;
  useEffect(() => {
    if (finished && session.current && state.status !== "loading" && state.status !== "error") {
      void endSession(state.user, session.current.id, session.current.start, new Date()).catch(() => {});
      session.current = null;
    }
  }, [finished, state]);

  const rate = async (rating: Rating) => {
    if (busy || !card || state.status === "loading" || state.status === "error") return;
    setBusy(true);
    try {
      const now = new Date();
      const res = await rateCard(state.user, { cardId: card.id, rating, now, eventId });
      const again = res.due.getTime() - now.getTime() < REQUEUE_WITHIN_MS;
      let q = queue!;
      if (res.status === "applied" && again) q = [...q, { ...card, stateJson: res.stateJson, isNew: false }];
      if (res.status === "applied") setCounts((x) => ({ ...x, [rating]: x[rating] + 1 }));
      setQueue(q);
      setLast({ eventId, card, requeued: res.status === "applied" && again, rating });
      setPos(pos + 1);
      setRevealed(false);
      setEventId(uuid4());
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const undo = async () => {
    if (busy || !last || state.status === "loading" || state.status === "error") return;
    setBusy(true);
    try {
      if (await undoReview(state.user, { eventId: last.eventId, now: new Date() })) {
        const fresh = await getCardState(state.user, last.card.id);
        let q = queue!;
        if (last.requeued) q = q.slice(0, -1);
        q = q.map((x, i) => (i === pos - 1 && fresh ? { ...x, stateJson: fresh } : x));
        setQueue(q);
        setCounts((x) => ({ ...x, [last.rating]: Math.max(0, x[last.rating] - 1) }));
        setPos(pos - 1);
        setRevealed(false);
        setEventId(uuid4());
        setLast(null);
      }
    } catch (e: any) {
      setError(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };
  const editNote = async () => {
    if (!card || state.status !== "ready") return;
    const r = await resolveRef(state.content, card.contentRef);
    if (r.id) router.push({ pathname: "/word/[id]", params: { id: r.id } });
  };

  const header = (
    <View style={{ flexDirection: "row", alignItems: "center", paddingTop: top + 8, paddingHorizontal: 8 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Close review" onPress={close} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="close" size={26} color={c.muted} />
      </Pressable>
      <Text style={[s.muted, { flex: 1, textAlign: "center" }]}>{queue ? `${Math.min(pos + 1, queue.length)} of ${queue.length}` : ""}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel="Undo last rating" disabled={!last || busy} onPress={undo} style={{ width: 48, height: 48, alignItems: "center", justifyContent: "center", opacity: last ? 1 : 0.3 }}>
        <Ionicons name="arrow-undo" size={24} color={c.muted} />
      </Pressable>
    </View>
  );
  if (error)
    return <View style={[s.screen, { paddingTop: top + 24 }]}><Text style={s.h1}>Couldn't continue</Text><Text style={s.err}>{error}</Text><Button label="Close" onPress={() => router.back()} /></View>;
  if (!queue) return <View style={[s.screen, { justifyContent: "center" }]}><ActivityIndicator color={c.primary} /></View>;
  if (finished) {
    const total = counts[1] + counts[2] + counts[3] + counts[4];
    const right = counts[3] + counts[4] + counts[2];
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        {header}
        <View style={{ padding: 20 }}>
          <Text accessibilityLabel="Session complete" style={[s.h1, { fontSize: 28 }]}>{total ? "Session complete" : "Nothing to review"}</Text>
          {total ? (
            <>
              <Text style={s.p}>{total} {total === 1 ? "card" : "cards"} reviewed, {right} remembered.</Text>
              <Text style={[s.muted, { marginTop: 8 }]}>Again {counts[1]} · Hard {counts[2]} · Good {counts[3]} · Easy {counts[4]}</Text>
            </>
          ) : (
            <Text style={s.p}>No cards are due and today's new-card limit is used. Come back later, or save more words.</Text>
          )}
          <Button label="Done" onPress={close} />
        </View>
      </View>
    );
  }
  const now = new Date();
  const prev = revealed ? previewIntervals(card!.stateJson, now) : null;
  const snap = card!.snapshot;
  const hasMeaning = snap.glosses.length > 0 || defs.length > 0 || !!card!.note;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {header}
      <View style={{ height: 4, backgroundColor: c.chip, marginHorizontal: 16, borderRadius: 2 }}>
        <View style={{ height: 4, width: `${(pos / queue.length) * 100}%`, backgroundColor: c.primary, borderRadius: 2 }} />
      </View>
      <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 16 }}>
        <View style={[s.card, { flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 28 }]}>
          <Text style={{ fontSize: 14, color: c.muted, marginBottom: 8 }}>{card!.isNew ? "New card" : "Review"}</Text>
          <Text accessibilityLabel="Card front" style={{ fontSize: card!.lang === "zh" ? 52 : 40, color: c.text, textAlign: "center" }}>{snap.lemma}</Text>
          {snap.level ? <Text style={[s.muted, { marginTop: 6 }]}>{snap.level}</Text> : null}
          {revealed ? (
            <View style={{ marginTop: 20, alignItems: "center", alignSelf: "stretch", borderTopWidth: 1, borderTopColor: c.line, paddingTop: 16 }}>
              {snap.readings.length ? <Text style={{ fontSize: 20, color: c.text, marginBottom: 8 }}>{snap.readings.join(" · ")}</Text> : null}
              {snap.glosses.map((g, i) => <Text key={i} style={[s.p, { textAlign: "center" }]}>{g}</Text>)}
              {defs.length ? (
                <View style={{ marginTop: snap.glosses.length ? 8 : 0, alignSelf: "stretch" }} accessible accessibilityLabel={`English definition: ${defs.join(". ")}`}>
                  <Text style={[s.muted, { textAlign: "center" }]}>English definition</Text>
                  {defs.map((d, i) => <Text key={i} style={[s.p, { textAlign: "center" }]}>{defs.length > 1 ? `${i + 1}. ` : ""}{d}</Text>)}
                </View>
              ) : null}
              {card!.note ? <Text style={[s.p, { textAlign: "center", marginTop: 8, color: c.primary }]}>{card!.note}</Text> : null}
              {!hasMeaning ? <Text style={[s.muted, { textAlign: "center" }]}>No meaning saved for this word yet. Add your own meaning as a note.</Text> : null}
              <Pressable accessibilityRole="button" onPress={editNote} style={{ minHeight: 48, justifyContent: "center" }}>
                <Text style={{ color: c.primary, fontSize: 14 }}>{card!.note ? "Edit note" : "Add a note"}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      </ScrollView>
      <View style={{ padding: 16, paddingTop: 0 }}>
        {!revealed ? (
          <Button label="Show answer" onPress={() => setRevealed(true)} />
        ) : (
          <View style={{ flexDirection: "row", gap: 8 }}>
            {BUTTONS.map(({ r, label }) => (
              <Pressable key={r} accessibilityRole="button" accessibilityLabel={`${label}, next review in ${formatInterval(prev![r].getTime() - now.getTime())}`}
                disabled={busy} onPress={() => rate(r)}
                style={{ flex: 1, minHeight: 64, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: r === 1 ? c.accent : c.primary, backgroundColor: r === 3 ? c.primary : "transparent" }}>
                <Text style={{ fontSize: 15, fontWeight: "600", color: r === 3 ? c.onPrimary : r === 1 ? c.accent : c.primary }}>{label}</Text>
                <Text style={{ fontSize: 12, color: r === 3 ? c.onPrimary : c.muted }}>{formatInterval(prev![r].getTime() - now.getTime())}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </View>
    </View>
  );
}
