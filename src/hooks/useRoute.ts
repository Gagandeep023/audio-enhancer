import { useCallback, useEffect, useState } from 'react';

/**
 * The paths this app answers to.
 *
 * Transcription and pitch correction both need a file before they can do
 * anything, so their routes land on the picker with that intent already
 * chosen rather than on an empty panel. Speech needs nothing, so it opens
 * directly.
 */
export const ROUTES = {
  '/': { view: 'upload', intent: 'enhance' },
  '/enhance': { view: 'upload', intent: 'enhance' },
  '/transcribe': { view: 'upload', intent: 'transcribe' },
  '/pitch': { view: 'upload', intent: 'pitch' },
  '/speak': { view: 'speak', intent: 'enhance' },
  '/record': { view: 'record', intent: 'enhance' },
} as const;

export type RoutePath = keyof typeof ROUTES;

export const ROUTE_TITLES: Record<RoutePath, string> = {
  '/': 'Audio Enhancer · remove background noise and make quiet audio loud and clear',
  '/enhance': 'Clean up audio · Audio Enhancer',
  '/transcribe': 'Transcribe audio to text, in your browser · Audio Enhancer',
  '/pitch': 'Correct the pitch of a vocal · Audio Enhancer',
  '/speak': 'Text to speech in 28 voices · Audio Enhancer',
  '/record': 'Record and clean up your voice · Audio Enhancer',
};

const normalise = (pathname: string): RoutePath => {
  // Trailing slashes are the same page; anything unknown is the home page
  // rather than a 404, since every route here is just a starting point.
  const trimmed = pathname.replace(/\/+$/, '') || '/';
  return (trimmed in ROUTES ? trimmed : '/') as RoutePath;
};

export interface Router {
  path: RoutePath;
  /** Pushes a new path, or replaces when the view changed for another reason. */
  go: (path: RoutePath, replace?: boolean) => void;
}

export function useRoute(): Router {
  const [path, setPath] = useState<RoutePath>(() =>
    typeof window === 'undefined' ? '/' : normalise(window.location.pathname),
  );

  useEffect(() => {
    // Back and forward have to move the app, not just the address bar.
    const onPop = () => setPath(normalise(window.location.pathname));
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    document.title = ROUTE_TITLES[path];
  }, [path]);

  const go = useCallback((next: RoutePath, replace = false) => {
    if (normalise(window.location.pathname) !== next) {
      window.history[replace ? 'replaceState' : 'pushState']({}, '', next);
    }
    setPath(next);
  }, []);

  return { path, go };
}
