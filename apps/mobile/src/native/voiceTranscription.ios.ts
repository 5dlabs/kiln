import * as Schema from "effect/Schema";
import type AppleTranscriptionSpec from "@react-native-ai/apple/src/NativeAppleTranscription";
import { File } from "expo-file-system";
// oxlint-disable-next-line eslint/no-restricted-imports -- namespace access avoids Vitest strict-mock errors when tests mock react-native without TurboModuleRegistry
import * as ReactNative from "react-native";

import {
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type PreparedVoiceTranscription,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";

const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);

type NativeAppleTranscriptionApi = typeof AppleTranscriptionSpec;

let cachedAppleTranscription: NativeAppleTranscriptionApi | null | undefined;

function hasAppleTranscriptionTurboModule(): boolean {
  try {
    const registry = (ReactNative as { readonly TurboModuleRegistry?: { readonly get?: unknown } })
      .TurboModuleRegistry;
    if (typeof registry?.get !== "function") return true;
    return (registry.get as (name: string) => unknown)("NativeAppleTranscription") != null;
  } catch {
    return true;
  }
}

async function getAppleTranscription(): Promise<NativeAppleTranscriptionApi | null> {
  if (cachedAppleTranscription !== undefined) return cachedAppleTranscription;
  if (!hasAppleTranscriptionTurboModule()) {
    cachedAppleTranscription = null;
    return null;
  }
  try {
    const loaded = await import("@react-native-ai/apple/src/NativeAppleTranscription");
    cachedAppleTranscription = loaded?.default ?? null;
  } catch {
    cachedAppleTranscription = null;
  }
  return cachedAppleTranscription;
}

/** The user's ordered Language & Region list, then the app locale; the app ships in English only. */
function getPreferredLocales(): string[] {
  let languages: unknown;
  try {
    languages = ReactNative.Settings.get("AppleLanguages");
  } catch {
    languages = undefined;
  }
  const preferred = Array.isArray(languages)
    ? languages.filter(
        (language): language is string => typeof language === "string" && language.length > 0,
      )
    : [];
  return [...new Set([...preferred, Intl.DateTimeFormat().resolvedOptions().locale])];
}

function wrapError(
  code: "preparation-failed" | "transcription-failed",
  message: string,
  cause: unknown,
): VoiceTranscriptionError {
  if (isVoiceTranscriptionError(cause)) {
    return cause;
  }

  return new VoiceTranscriptionError({ code, message, cause });
}

function getNativeErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }

  return typeof error.code === "string" ? error.code : undefined;
}

function getNativeErrorMessage(error: unknown): string | undefined {
  if (typeof error === "string") {
    const trimmed = error.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (
    typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    const trimmed = error.message.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

export async function getLocalVoiceTranscriber(): Promise<VoiceTranscriber | null> {
  const appleTranscription = await getAppleTranscription();
  if (!appleTranscription) return null;
  const locales = getPreferredLocales();
  // Availability is a device and OS check; which languages have a model only `prepare` knows.
  if (!appleTranscription.isAvailable(locales[0]!)) return null;
  return { prepare: (options) => prepareVoiceTranscription(locales, options) };
}

async function prepareVoiceTranscription(
  locales: readonly string[],
  { signal }: VoiceTranscriptionOptions,
): Promise<PreparedVoiceTranscription> {
  throwIfVoiceTranscriptionAborted(signal);
  const appleTranscription = await getAppleTranscription();
  if (!appleTranscription || !appleTranscription.isAvailable(locales[0]!)) {
    throw new VoiceTranscriptionError({
      code: "unavailable",
      message: "Voice transcription requires a supported device with iOS 26 or later.",
    });
  }

  let locale = locales[0]!;
  const model = prepareLocales(locales, signal).then((supported) => {
    locale = supported;
  });
  // Recorder setup can fail before either consumer observes the model.
  void model.catch(() => {});

  async function ready(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    const cancelled = Promise.withResolvers<void>();
    const cancel = () => cancelled.resolve();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await Promise.race([model, cancelled.promise]);
      throwIfVoiceTranscriptionAborted(signal);
      return locale;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  return {
    get locale() {
      return locale;
    },
    start: async (_uri, { signal }) => {
      await ready(signal);
      return null;
    },
    transcribe: async (uri, options) =>
      transcribeVoiceRecording(uri, await ready(options.signal), options),
  };
}

async function prepareLocales(locales: readonly string[], signal: AbortSignal): Promise<string> {
  throwIfVoiceTranscriptionAborted(signal);
  let unsupported: VoiceTranscriptionError | undefined;
  for (const locale of locales) {
    try {
      return await prepareLocale(locale, signal);
    } catch (error) {
      if (!isVoiceTranscriptionError(error) || error.code !== "unsupported-locale") throw error;
      unsupported = error;
    }
  }
  throw unsupported!;
}

async function prepareLocale(locale: string, signal: AbortSignal): Promise<string> {
  try {
    const appleTranscription = await getAppleTranscription();
    if (!appleTranscription) {
      throw new VoiceTranscriptionError({
        code: "unavailable",
        message: "Voice transcription requires a supported device with iOS 26 or later.",
      });
    }
    const supportedLocale = await appleTranscription.prepare(locale);
    throwIfVoiceTranscriptionAborted(signal);
    return supportedLocale;
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    if (getNativeErrorCode(error) === "AppleTranscriptionUnsupportedLocale") {
      throw new VoiceTranscriptionError({
        code: "unsupported-locale",
        message: "Voice transcription does not support any of your languages.",
        cause: error,
      });
    }

    console.warn("[voice-input] iOS speech prepare failed", {
      locale,
      code: getNativeErrorCode(error),
      detail: getNativeErrorMessage(error),
    });
    throw wrapError(
      "preparation-failed",
      "Voice transcription could not prepare this language.",
      error,
    );
  }
}

async function transcribeVoiceRecording(
  uri: string,
  locale: string,
  { signal }: VoiceTranscriptionOptions,
): Promise<string> {
  try {
    throwIfVoiceTranscriptionAborted(signal);
    const appleTranscription = await getAppleTranscription();
    if (!appleTranscription) {
      throw new VoiceTranscriptionError({
        code: "unavailable",
        message: "Voice transcription requires a supported device with iOS 26 or later.",
      });
    }
    const audio = await new File(uri).arrayBuffer();
    throwIfVoiceTranscriptionAborted(signal);
    if (audio.byteLength === 0) {
      throw new VoiceTranscriptionError({
        code: "transcription-failed",
        message: "No audio was captured. Try recording again.",
      });
    }
    const result = await appleTranscription.transcribe(audio, locale);
    throwIfVoiceTranscriptionAborted(signal);
    return result.segments
      .map((segment) => segment.text)
      .join(" ")
      .trim();
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    if (isVoiceTranscriptionError(error)) {
      throw error;
    }
    const detail = getNativeErrorMessage(error);
    console.warn("[voice-input] iOS speech transcription failed", {
      locale,
      uri,
      code: getNativeErrorCode(error),
      detail,
    });
    throw wrapError(
      "transcription-failed",
      detail ? `Voice transcription failed: ${detail}` : "Voice transcription failed.",
      error,
    );
  }
}
