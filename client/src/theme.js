// Light or dark. A choice made with the toggle is kept on this device; until
// then the system setting decides. The theme is a data attribute on <html>,
// which the colour tokens in styles.css switch on.
import { useCallback, useState } from 'react';

const STORAGE_KEY = 'kaleido.theme';

function systemTheme() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function storedTheme() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'dark' || value === 'light' ? value : null;
  } catch {
    return null; // storage blocked: fall back to the system setting
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
}

/** Runs once before the first render, so the page never flashes the wrong theme. */
export function initTheme() {
  applyTheme(storedTheme() ?? systemTheme());
}

export function useTheme() {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || storedTheme() || systemTheme());

  const toggle = useCallback(() => {
    setTheme((current) => {
      const next = current === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // not saved, but still applied for this visit
      }
      applyTheme(next);
      return next;
    });
  }, []);

  return [theme, toggle];
}
