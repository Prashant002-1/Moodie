import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

/** The poster the person just tapped, so the film's page can open with it already in place. */
export interface FilmHint { id: number; src: string; title: string }
let hint: FilmHint | null = null;
export const filmHint = (id: number) => hint?.id === id ? hint : null;

let arrived: (() => void) | null = null;
const FILM = /^\/movie\/(\d+)/;

/**
 * Moving between pages is one continuous change instead of a cut: the page that is left fades as the next
 * arrives, the bars stay where they are, and a film's poster travels from where it was tapped to the top
 * of the film's page. Where the browser cannot do this, or the person asked for less motion, links work
 * as they always did.
 */
export function usePageTransitions(enabled: boolean) {
  const navigate = useNavigate();
  const location = useLocation();
  // Where the router is, which is what a link is compared with.
  const here = useRef(location.pathname);
  // The new page is on screen: the browser may now show it.
  useLayoutEffect(() => { here.current = location.pathname; arrived?.(); arrived = null; }, [location.key, location.pathname]);
  useEffect(() => {
    if (!enabled || typeof document.startViewTransition !== 'function') return;
    const calm = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
    const clicked = (event: MouseEvent) => {
      if (calm.matches || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor || anchor.target || anchor.hasAttribute('download') || anchor.origin !== window.location.origin) return;
      // The same page (a tab in the address, a place within it) is not a move between pages.
      if (anchor.pathname === here.current) return;
      // React Router sees the click as handled and leaves the move to us. The link's own onClick still runs.
      event.preventDefault();
      const to = anchor.pathname + anchor.search + anchor.hash;
      const film = FILM.exec(anchor.pathname);
      let tagged: HTMLElement | null = null;
      if (film && !FILM.test(here.current)) {
        const poster = (anchor.matches('.poster') ? anchor : anchor.querySelector('.poster')
          ?? anchor.closest('article, li, .row, .rec, .path, .tile, .memory, .lastnight, .tonightcard, .tonight__ticket')?.querySelector('.poster')) as HTMLElement | null;
        const image = poster?.querySelector('img');
        if (poster && image?.currentSrc) {
          tagged = poster; poster.style.viewTransitionName = 'film-poster';
          hint = { id: Number(film[1]), src: image.currentSrc, title: image.alt.replace(/^Poster for /, '') };
        }
      }
      const root = document.documentElement;
      root.classList.add('moving');
      const done = () => { root.classList.remove('moving'); if (tagged) tagged.style.viewTransitionName = ''; };
      try {
        const transition = document.startViewTransition(() => new Promise<void>(resolve => {
          arrived = resolve;
          navigate(to);
          // A page that takes long to arrive is shown when it does, without holding the screen still.
          window.setTimeout(resolve, 700);
        }));
        transition.finished.then(done, done);
      } catch { done(); navigate(to); }
    };
    document.addEventListener('click', clicked, true);
    return () => document.removeEventListener('click', clicked, true);
  }, [enabled, navigate]);
}
