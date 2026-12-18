import { Stack } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { AppProvider, useApp } from "@/lib/AppContext";
import { ThemeProvider, useUi } from "@/lib/theme";

function Shell() {
  const { settings } = useApp();
  const { c, dark } = useUi();
  if (!settings)
    return (
      <View
        style={{ flex: 1, backgroundColor: c.bg, justifyContent: "center" }}
      >
        <ActivityIndicator color={c.primary} />
      </View>
    );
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
