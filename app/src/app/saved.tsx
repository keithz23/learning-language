import React, { useCallback, useState } from "react";
import { FlatList, Pressable, Text, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";
import { useApp } from "@/lib/AppContext";
import { listSaved, SavedWord } from "@/lib/userDb";
import { resolveRef } from "@/lib/contentDb";
import { Chip, s } from "@/lib/ui";

type Row = SavedWord & {
  status2: "active" | "redirected" | "unavailable" | "no-pack";
  target: string | null;
};

export default function Saved() {
  const { state } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<Row[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      if (state.status === "loading" || state.status === "error") return;
      void (async () => {
        const list = await listSaved(state.user);
        const out: Row[] = [];
        for (const w of list) {
          if (state.status !== "ready") {
            out.push({ ...w, status2: "no-pack", target: null });
            continue;
          }
          const r = await resolveRef(state.content, w.contentRef);
          out.push({ ...w, status2: r.status, target: r.id });
        }
        setRows(out);
      })();
    }, [state]),
  );

  return (
    <View style={s.screen}>
      <FlatList
        data={rows ?? []}
        keyExtractor={(r) => r.id}
        ListEmptyComponent={
          <Text style={s.muted}>
            {rows
              ? "No saved words yet. Open a word and tap “Save word”."
              : "Loading…"}
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable
            style={s.row}
            disabled={!item.target}
            onPress={() =>
              item.target &&
              router.push({
                pathname: "/word/[id]",
                params: { id: item.target },
              })
            }
          >
            <Text style={s.lemma}>
              {item.snapshot.lemma}
              {item.snapshot.readings[0]
                ? `  ${item.snapshot.readings[0]}`
                : ""}
            </Text>
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                marginVertical: 4,
              }}
            >
              <Chip text={item.lang === "zh" ? "中文" : "English"} />
              {item.snapshot.level ? <Chip text={item.snapshot.level} /> : null}
              {item.status2 === "redirected" ? (
                <Chip text="moved in current pack" />
              ) : null}
              {item.status2 === "unavailable" ? (
                <Chip text="not in current pack" />
              ) : null}
              {item.status2 === "no-pack" ? (
                <Chip text="no pack imported" />
              ) : null}
            </View>
            <Text style={s.muted} numberOfLines={2}>
              {item.snapshot.glosses.join("; ")}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}
