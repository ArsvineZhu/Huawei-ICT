import { useEffect, useState } from "react";

export type ColorSchemePreference = "system" | "light" | "dark";

const STORAGE_KEY = "mingzheng-color-scheme";

function getStoredPreference(): ColorSchemePreference {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark") return raw;
  } catch {
    // Ignore storage unavailability
  }
  return "system";
}

function applyMetaColorScheme(preference: ColorSchemePreference): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = preference === "system" ? "light dark" : preference;
  }
}

export function setColorSchemePreference(next: ColorSchemePreference): void {
  try {
    if (next === "system") {
      localStorage.removeItem(STORAGE_KEY);
    } else {
      localStorage.setItem(STORAGE_KEY, next);
    }
  } catch {
    // Still apply in-memory even if persistence fails
  }
  applyMetaColorScheme(next);
  window.dispatchEvent(new CustomEvent("mingzheng-theme-change", { detail: next }));
}

export function useColorScheme(): {
  preference: ColorSchemePreference;
  systemDark: boolean;
  resolved: "light" | "dark";
  setPreference: (next: ColorSchemePreference) => void;
} {
  const [preference, setPreferenceState] = useState<ColorSchemePreference>(() => getStoredPreference());
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    applyMetaColorScheme(preference);
  }, [preference]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) {
        const synced = getStoredPreference();
        setPreferenceState(synced);
        applyMetaColorScheme(synced);
      }
    };
    const onCustom = (event: Event) => {
      const detail = (event as CustomEvent<ColorSchemePreference>).detail;
      if (detail) setPreferenceState(detail);
    };

    media.addEventListener("change", onMediaChange);
    window.addEventListener("storage", onStorage);
    window.addEventListener("mingzheng-theme-change", onCustom);
    return () => {
      media.removeEventListener("change", onMediaChange);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("mingzheng-theme-change", onCustom);
    };
  }, []);

  const setPreference = (next: ColorSchemePreference) => {
    setPreferenceState(next);
    setColorSchemePreference(next);
  };

  const resolved: "light" | "dark" =
    preference === "system" ? (systemDark ? "dark" : "light") : preference;

  return { preference, systemDark, resolved, setPreference };
}
