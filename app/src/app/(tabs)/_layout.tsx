import React from "react";
import { Redirect, Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useApp } from "@/lib/AppContext";
import { useUi } from "@/lib/theme";

const icon = (name: React.ComponentProps<typeof Ionicons>["name"]) =>
  ({ color, size }: { color: unknown; size: number }) => <Ionicons name={name} color={color as string} size={size} />;

export default function TabsLayout() {
  const { settings } = useApp();
  const { c } = useUi();
  if (settings && !settings.onboarded) return <Redirect href={"/onboarding" as any} />;
  return (
    <Tabs screenOptions={{
      headerStyle: { backgroundColor: c.bg }, headerTintColor: c.text, headerShadowVisible: false,
      tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.muted,
      tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.line },
      tabBarLabelStyle: { fontSize: 12 },
      tabBarAllowFontScaling: false, // five labels share one row: at 2.0x system font they were cut ("Searc…")
    }}>
      <Tabs.Screen name="index" options={{ title: "Home", headerShown: false, tabBarIcon: icon("home-outline") }} />
      <Tabs.Screen name="search" options={{ title: "Search", tabBarIcon: icon("search-outline") }} />
      <Tabs.Screen name="study" options={{ title: "Study", tabBarIcon: icon("albums-outline") }} />
      <Tabs.Screen name="read" options={{ title: "Read", tabBarIcon: icon("book-outline") }} />
      <Tabs.Screen name="library" options={{ title: "Library", tabBarIcon: icon("bookmarks-outline") }} />
    </Tabs>
  );
}
