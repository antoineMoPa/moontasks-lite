// A server started from the desktop launcher or a GUI app has no LANG: its shells would run in
// the C locale, where zsh prints ⌘ as <E2><8C><98> and readline drops accented letters.

const FALLBACK_UTF8_LOCALE = "en_US.UTF-8";

function isUtf8Locale(locale: string | undefined): boolean {
  return !!locale && /utf-?8/i.test(locale);
}

/**
 * The env with a UTF-8 character set, the person's own when they set one. An LC_ALL that names
 * another set is the person's choice and stays as is.
 */
export function addUtf8LocaleToEnv(env: Record<string, string>): Record<string, string> {
  if (env.LC_ALL) return env;
  const ctype = env.LC_CTYPE || env.LANG;
  if (isUtf8Locale(ctype)) return env;
  const withLocale: Record<string, string> = { ...env, LC_CTYPE: FALLBACK_UTF8_LOCALE };
  if (!env.LANG) withLocale.LANG = FALLBACK_UTF8_LOCALE;
  return withLocale;
}
