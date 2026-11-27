import { createContext, type ReactNode, useContext } from "react";

export type Messages = Record<string, string>;
export type LocaleMessages = Record<string, Partial<Messages>>;

type LocaleContextValue = {
  locale?: string | undefined;
  messages: LocaleMessages;
};

const NO_MESSAGES: LocaleMessages = {};
const LocaleContext = createContext<LocaleContextValue>({ messages: NO_MESSAGES });

function formatNumber(value: number, locale?: string) {
  return locale ? new Intl.NumberFormat(locale).format(value) : String(value);
}

export interface LocaleProviderProps {
  locale: string;
  messages?: LocaleMessages | undefined;
  children: ReactNode;
}

export function useMessages<T extends Messages>(
  namespace: string,
  defaults: T,
  labels?: Partial<T>,
) {
  const { locale, messages } = useContext(LocaleContext);
  const provided = messages[namespace];
  const labelsKey = labels ? JSON.stringify(labels) : "";
  const stableLabels = labelsKey ? (JSON.parse(labelsKey) as Partial<T>) : undefined;

  return (key: keyof T & string, values?: Record<string, string | number>) => {
    const template = stableLabels?.[key] ?? provided?.[key] ?? defaults[key] ?? key;
    if (!values) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => {
      const value = values[name];
      if (value === undefined) return match;
      return typeof value === "number" ? formatNumber(value, locale) : value;
    });
  };
}
