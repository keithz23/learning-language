import { Stack } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { AppProvider, useApp } from "@/lib/AppContext";
import { ThemeProvider, useUi } from "@/lib/theme";
import { InitScreen } from "@/components/InitScreen";

function Shell() {
  const { settings, state } = useApp();
  const { c, dark } = useUi();
  if (!settings)
    return (
      <View
        style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center" }}
      >
        <ActivityIndicator color={c.primary} />
      </View>
    );
  if (state.status === "initializing") return <InitScreen progress={state.progress} />;
  return (
    <>
      <StatusBar style={dark ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: c.bg },
        }}
      >
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        <Stack.Screen name="settings" options={{ title: "Settings" }} />
        <Stack.Screen name="import" options={{ title: "Import dictionary" }} />
        <Stack.Screen name="review" options={{ headerShown: false, gestureEnabled: false }} />
        <Stack.Screen name="credits" options={{ title: "Sources and licenses" }} />
        <Stack.Screen name="text-words" options={{ title: "Words in this text" }} />
        <Stack.Screen name="discover" options={{ title: "Learn" }} />
        <Stack.Screen name="lesson" options={{ title: "Lesson", gestureEnabled: false }} />
        <Stack.Screen name="listen/[id]" options={{ title: "Listen" }} />
        <Stack.Screen name="dictation" options={{ title: "Dictation" }} />
        <Stack.Screen name="grammar/index" options={{ title: "Grammar" }} />
        <Stack.Screen name="grammar/[id]" options={{ title: "Grammar lesson", gestureEnabled: false }} />
        <Stack.Screen name="mistakes" options={{ title: "Mistake Notebook" }} />
        <Stack.Screen name="path" options={{ title: "Learning path" }} />
        <Stack.Screen name="unit/[id]" options={{ title: "Unit" }} />
        <Stack.Screen name="unit-task/[id]" options={{ title: "Task" }} />
        <Stack.Screen name="unit-assess/[id]" options={{ title: "Unit check", gestureEnabled: false }} />
        <Stack.Screen name="goals" options={{ title: "Goals and plan" }} />
        <Stack.Screen name="ai" options={{ title: "AI (experimental)" }} />
        <Stack.Screen name="packs" options={{ title: "Content packs" }} />
        <Stack.Screen name="shadow" options={{ title: "Shadowing" }} />
        <Stack.Screen name="deck/[id]" options={{ title: "Deck" }} />
        <Stack.Screen name="word/[id]" options={{ title: "Word" }} />
        <Stack.Screen name="q/[term]" options={{ title: "Search" }} />
      </Stack>
    </>
  );
}
export default function Layout() {
  return (
    <AppProvider>
      <ThemeProvider>
        <Shell />
      </ThemeProvider>
    </AppProvider>
  );
}
