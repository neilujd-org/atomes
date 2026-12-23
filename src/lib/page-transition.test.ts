// @vitest-environment happy-dom
import { runInThisContext } from 'node:vm';
import { describe, expect, test } from 'vitest';
import { fliesHome, pageTransitionScript, sameScreen, transitionDirection, type Trip } from './page-transition';

describe('transitionDirection', () => {
  test.each([
    ['/library', '/book?work=isbn%3A9782723478991', 'forward'],
    ['/library', '/series?isbn=9782723478991', 'forward'],
    ['/series?isbn=9782723478991', '/book?work=isbn%3A9782723478991', 'forward'],
    ['/check', '/book?work=isbn%3A9782723478991', 'forward'],
    ['/book?work=isbn%3A9782723478991', '/library', 'back'],
    ['/book?work=isbn%3A9782723478991', '/series?isbn=9782723478991', 'back'],
    ['/series?isbn=9782723478991', '/', 'back'],
    ['/library', '/to-buy', null],
    ['/', '/settings', null],
    ['/settings', '/settings/display', 'forward'],
    ['/settings/display', '/settings', 'back'],
    ['/settings/display', '/settings/profile', null],
    ['/book?work=a', '/book?work=b', null],
  ] as const)('%s to %s: %s', (from, to, direction) => {
    expect(transitionDirection(from, to)).toBe(direction);
  });
});

describe('fliesHome', () => {
  const trip: Trip = { back: '/library', book: '/book?work=isbn%3A9782723478991', rect: { left: 16, top: 120, width: 96, height: 144 } };

  test('from the Book of the trip to the page it was opened from', () => {
    expect(fliesHome(trip, trip.book, '/library')).toBe(true);
  });

  test('not to another page: no slot to land in', () => {
    expect(fliesHome(trip, trip.book, '/series?isbn=9782723478991')).toBe(false);
    expect(fliesHome(trip, trip.book, '/library?view=list')).toBe(false);
  });

  test('not from another Book', () => {
    expect(fliesHome(trip, '/book?work=isbn%3A9791042021030', '/library')).toBe(false);
  });

  test('not with no trip', () => {
    expect(fliesHome(null, trip.book, '/library')).toBe(false);
  });
});

describe('sameScreen', () => {
  test('two parts of the admin panel, or its filter, are one screen: no transition between them', () => {
    expect(sameScreen('/admin', '/admin?part=invites')).toBe(true);
    expect(sameScreen('/admin?part=log', '/admin?part=accounts&flagged=1')).toBe(true);
  });

  test('two screens, and a Book or a Series to another one, keep their transition', () => {
    expect(sameScreen('/settings', '/admin')).toBe(false);
    expect(sameScreen('/admin?part=log', '/library')).toBe(false);
    expect(sameScreen('/book?work=wd%3AQ1', '/book?work=wd%3AQ2')).toBe(false);
    expect(sameScreen('/series?isbn=9782723478991', '/series?isbn=9782723488525')).toBe(false);
  });
});

test('the inline script runs on its own, with no module around it', () => {
  expect(() => void runInThisContext(pageTransitionScript)).not.toThrow();
  // A navigation with no transition (reduced motion, reload): nothing to do, no error.
  expect(() => {
    dispatchEvent(new Event('pageswap'));
    dispatchEvent(new Event('pagereveal'));
  }).not.toThrow();
});

test('leaving for another site forgets the page before: back on Atomes, no Atomes page came just before', () => {
  // A browser with page transitions; the Library was the page before.
  Object.assign(window, { onpagereveal: null });
  runInThisContext(pageTransitionScript);
  sessionStorage.setItem('atomes-page-from', JSON.stringify('/library'));

  // A navigation to another origin: the browser gives no activation.
  dispatchEvent(Object.assign(new Event('pageswap'), { activation: null, viewTransition: null }));

  expect(sessionStorage.getItem('atomes-page-from')).toBeNull();
});

describe('a link that states its direction (Next and Previous of a Book page)', () => {
  // One installed script for these tests; the one above may run too: it adds the same types.
  Object.assign(window, { onpagereveal: null });
  runInThisContext(pageTransitionScript);

  // A tap on the link, the old page swaps out, the new one reveals.
  function step(link: HTMLAnchorElement | null, to: string, from = '/book?work=a') {
    history.replaceState(null, '', from);
    if (link) {
      document.body.append(link);
      link.addEventListener('click', (event) => event.preventDefault(), { once: true });
      link.click();
    }
    const swapping = { types: new Set<string>() };
    dispatchEvent(Object.assign(new Event('pageswap'), { activation: { entry: { url: new URL(to, location.href).href } }, viewTransition: swapping }));
    link?.remove();
    history.replaceState(null, '', to);
    const revealing = { types: new Set<string>(), finished: Promise.resolve(), skipTransition: () => {} };
    dispatchEvent(Object.assign(new Event('pagereveal'), { viewTransition: revealing }));
    return [...revealing.types];
  }
  const link = (href: string, direction?: string) => {
    const a = document.createElement('a');
    a.href = href;
    if (direction) a.dataset.pageDirection = direction;
    return a;
  };

  test('Next moves the page forward, Previous moves it back', () => {
    expect(step(link('/book?work=b', 'forward'), '/book?work=b')).toEqual(['forward']);
    expect(step(link('/book?work=c', 'back'), '/book?work=c')).toEqual(['back']);
  });

  test('another Book with no stated direction keeps its fade', () => {
    expect(step(link('/book?work=b'), '/book?work=b')).toEqual([]);
  });

  test('the direction holds only for the page of the tapped link', () => {
    // A tapped link whose navigation another one replaced: its direction does not apply.
    expect(step(link('/book?work=b', 'back'), '/book?work=d')).toEqual([]);
    // Then a navigation with no tap (Back of the browser) gets the direction of its depth.
    expect(step(link('/book?work=b', 'back'), '/book?work=b')).toEqual(['back']);
    expect(step(null, '/library')).toEqual(['back']);
    expect(step(null, '/book?work=e', '/library')).toEqual(['forward']);
  });
});
