import { Stack } from "expo-router";
import { AppProvider } from "@/lib/AppContext";

export default function Layout() {
  return (
    <AppProvider>
      <Stack>
        <Stack.Screen name="index" options={{ title: "Dictionary" }} />
        <Stack.Screen
          name="import"
          options={{ title: "Import dictionary pack" }}
        />
        <Stack.Screen name="saved" options={{ title: "Saved words" }} />
        <Stack.Screen name="word/[id]" options={{ title: "Word" }} />
        <Stack.Screen name="q/[term]" options={{ headerShown: false }} />
      </Stack>
    </AppProvider>
  );
}
