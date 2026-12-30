import { useSettingsStore } from "../store/settings";
import { zh } from "./zh";
import { en } from "./en";
import { ru } from "./ru";

export type Translations = typeof zh & {
  settings: Omit<typeof zh.settings, "language"> & {
    // Russian is an additional locale option; English and Chinese dictionaries
    // remain valid translation objects without having to define this label.
    language: typeof zh.settings.language & { ru?: string };
  };
};
export type ResolvedLocale = "zh" | "en" | "ru";

/** Resolve a persisted language setting to a supported UI locale. */
export function resolveLocale(lang: string): ResolvedLocale {
  if (lang === "zh") return "zh";
  if (lang === "ru") return "ru";
  if (lang === "en") return "en";
  if (typeof navigator !== "undefined") {
    const browserLanguage = navigator.language.toLowerCase();
    if (browserLanguage.startsWith("zh")) return "zh";
    if (browserLanguage.startsWith("ru")) return "ru";
    return "en";
  }
  return "ru";
}

export function getResolvedLocale(): ResolvedLocale {
  return resolveLocale(useSettingsStore.getState().system.language);
}

export function getT(): Translations {
  const lang = getResolvedLocale();
  return (lang === "zh" ? zh : lang === "ru" ? ru : en) as Translations;
}

export function useResolvedLocale(): ResolvedLocale {
  const language = useSettingsStore((s) => s.system.language);
  return resolveLocale(language);
}

export function useT(): Translations {
  const lang = useResolvedLocale();
  return lang === "zh" ? zh : lang === "ru" ? ru : en;
}
