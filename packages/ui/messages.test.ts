import { afterEach, expect, test } from 'vitest';
import {
  en,
  es,
  formatMessage,
  getActiveCatalog,
  messagesFor,
  resolveCatalog,
  supportedLanguages,
} from './src/messages.js';
import { acceptUserPreferences, subscribeUserPreferences } from './src/user-preferences.js';

afterEach(() => {
  acceptUserPreferences({
    revision: 0,
    reopenLastTabOnLaunch: false,
    autoFetchInterval: 0,
    language: 'system',
    repoPreferences: {},
    initialized: false,
    warning: null,
  });
});

test.each([
  [['es-MX', 'en-US'], 'es', 'Abrir un repositorio'],
  [['en-GB', 'es'], 'en', 'Open a repository'],
  [['bad_tag', 'fr-CA', 'es-ES'], 'es', 'Abrir un repositorio'],
  [['ja-JP'], 'en', 'Open a repository'],
  [[], 'en', 'Open a repository'],
])('selects a bundled welcome catalog for %j', (languages, language, action) => {
  const result = messagesFor(languages as string[]);
  expect(result.language).toBe(language);
  expect(result.messages.openRepository).toBe(action);
});

test('English and Spanish catalogs maintain 100% key and placeholder parity', () => {
  const enKeys = Object.keys(en).sort();
  const esKeys = Object.keys(es).sort();
  expect(esKeys).toEqual(enKeys);
  expect(supportedLanguages).toEqual(['en', 'es']);

  const placeholderPattern = /\{([a-zA-Z0-9_]+)\}/g;
  for (const key of enKeys as (keyof typeof en)[]) {
    expect(en[key].trim().length, `en.${key} must be non-empty`).toBeGreaterThan(0);
    expect(es[key].trim().length, `es.${key} must be non-empty`).toBeGreaterThan(0);
    const enPlaceholders = [...en[key].matchAll(placeholderPattern)].map((m) => m[1]).sort();
    const esPlaceholders = [...es[key].matchAll(placeholderPattern)].map((m) => m[1]).sort();
    expect(esPlaceholders, `placeholders for ${key}`).toEqual(enPlaceholders);
  }
});

test('resolveCatalog honors explicit language overrides and system fallback', () => {
  expect(resolveCatalog('en', ['es-MX']).language).toBe('en');
  expect(resolveCatalog('es', ['en-US']).language).toBe('es');
  expect(resolveCatalog('system', ['es-AR', 'en-US']).language).toBe('es');
  expect(resolveCatalog('system', ['en-US', 'es-ES']).language).toBe('en');
  expect(resolveCatalog('system', ['de-DE']).language).toBe('en');
});

test('formatMessage substitutes placeholders and leaves unknown tokens untouched', () => {
  expect(formatMessage(en.autoFetchEveryMinutes, { minutes: 15 })).toBe('Every 15 minutes');
  expect(formatMessage(es.autoFetchEveryMinutes, { minutes: 15 })).toBe('Cada 15 minutos');
  expect(formatMessage(en.trackedFileActionsTitle, { path: 'src/app.ts' })).toBe(
    'Actions for src/app.ts',
  );
  expect(formatMessage('Hello {name} {missing}', { name: 'World' })).toBe('Hello World {missing}');
});

test('acceptUserPreferences switches active catalog live and notifies listeners', () => {
  let notifications = 0;
  const unsubscribe = subscribeUserPreferences(() => {
    notifications++;
  });
  try {
    acceptUserPreferences({
      revision: 1,
      reopenLastTabOnLaunch: false,
      autoFetchInterval: 0,
      language: 'es',
      repoPreferences: {},
      initialized: true,
      warning: null,
    });
    expect(notifications).toBe(1);
    expect(getActiveCatalog().language).toBe('es');
    expect(getActiveCatalog().messages.preferencesTitle).toBe('Preferencias');

    acceptUserPreferences({
      revision: 2,
      reopenLastTabOnLaunch: false,
      autoFetchInterval: 0,
      language: 'en',
      repoPreferences: {},
      initialized: true,
      warning: null,
    });
    expect(notifications).toBe(2);
    expect(getActiveCatalog().language).toBe('en');
    expect(getActiveCatalog().messages.preferencesTitle).toBe('Preferences');
  } finally {
    unsubscribe();
  }
});
