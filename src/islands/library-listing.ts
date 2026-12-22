// The reading of the Library that the Home and Library screens share: the
// reader's records (and their Labels, for the Library), with the Catalog
// Editions of their books. A fresh listing (src/lib/space/fresh-listing.ts)
// shows the copy on this device and the device Editions first, with no wait
// for the network, then the store's answer when it differs. A screen whose
// numbers need no Catalog facts (Statistics) draws the records first, and the
// facts when they come (`waitForCatalog: false`).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Edition } from '../lib/catalog/catalog';
import { reportNetwork, reportWaiting } from '../lib/connection';
import { loadPhotos } from '../lib/library/cover-photo';
import { listGoals, type Goal } from '../lib/library/goal';
import { listLabels, type Label } from '../lib/library/label';
import { loadLibrary, waitingCount } from '../lib/library/library';
import type { Library } from '../lib/library/model';
import type { Saved } from '../lib/library/records';
import { isNetworkFailure } from '../lib/network';
import { freshListing } from '../lib/space/fresh-listing';
import { spaceErrorMessage, type Space } from '../lib/space/queued-store';
import { toast } from '../lib/toast';

// Where a screen reads from: the reader's Library store and the Catalog.
export interface ListingSources {
  // Undefined when signed out.
  open(): Promise<Space | undefined>;
  // The Editions of `isbns`; `updated` gets newer ones found after (device.ts).
  editions(isbns: string[], updated?: (editions: Map<string, Edition>) => void): Promise<Map<string, Edition>>;
}

export interface Listed {
  library: Library;
  // Empty unless the screen asks for Labels.
  labels: Saved<Label>[];
  // The Reading Goals; empty unless the screen asks for them (Statistics).
  goals: Saved<Goal>[];
}

export interface LibraryListing {
  // Undefined until the first read.
  read: Listed | undefined;
  // In place of the books when there are none to show (signed out, or the first read failed).
  message: string | undefined;
  // Catalog answers kept for this visit, so an offline reload keeps the titles.
  editions: Map<string, Edition>;
  // The Catalog has answered for the books of the first read.
  catalogReady: boolean;
  space: Space | undefined;
  // After a save: the Catalog's new answers (Move to Series), then the store again.
  refresh: (moved?: Edition[]) => Promise<void>;
}

export function useLibraryListing(
  sources: ListingSources,
  { labels = false, goals = false, waitForCatalog = true }: { labels?: boolean; goals?: boolean; waitForCatalog?: boolean } = {},
): LibraryListing {
  const [read, setRead] = useState<Listed>();
  const [catalogReady, setCatalogReady] = useState(false);
  const [message, setMessage] = useState<string>();
  const editions = useRef(new Map<string, Edition>());
  const loaded = useRef(false);
  const space = useRef<Space | undefined>(undefined);
  const listing = useRef<{ refresh: () => Promise<void> } | undefined>(undefined);

  useEffect(() => {
    // No network: the connection status says it, and the listing tries again.
    function fail(error: unknown) {
      const network = isNetworkFailure(error);
      if (network) reportNetwork(false);
      if (!loaded.current) setMessage(spaceErrorMessage(error));
      else if (!network) toast(spaceErrorMessage(error), { error: true });
    }

    async function start() {
      const own = await sources.open();
      // No session: the gate (AppShell) is sending the visitor to the sign-in screen.
      if (!own) return;
      space.current = own;
      // `from` reads the store, or with `own.onDevice()` only the copy on this device.
      const read = async (from: Space, onDevice: boolean) => {
        const none = { records: [], stale: false };
        // The Cover Photos come from the server: not in the first read from this device.
        const [records, listed, goalsListed, photos] = await Promise.all([
          loadLibrary(from),
          labels ? listLabels(from) : none,
          goals ? listGoals(from) : none,
          onDevice ? undefined : loadPhotos(),
        ]);
        records.library.photos = photos;
        if (waitForCatalog) await askCatalog(records.library);
        return {
          library: records.library,
          labels: listed.records,
          goals: goalsListed.records,
          stale: records.stale || listed.stale || goalsListed.stale,
          onDevice,
          waiting: await waitingCount(own),
        };
      };
      // What the screen shows, to draw it again only when the store's answer differs.
      let drawn: string | undefined;
      listing.current = freshListing(
        () => read(own, false),
        (fresh) => {
          // Stale: the store did not answer, so this is the copy on this device.
          // The copy shown before the store answers says nothing of the network.
          if (!fresh.onDevice) reportNetwork(!fresh.stale);
          reportWaiting(fresh.waiting);
          loaded.current = true;
          setMessage(undefined);
          const next = JSON.stringify([fresh.library, fresh.labels, fresh.goals, [...(fresh.library.photos ?? [])]]);
          if (next === drawn) return;
          drawn = next;
          setRead({ library: fresh.library, labels: fresh.labels, goals: fresh.goals });
          if (waitForCatalog) setCatalogReady(true);
          else
            void askCatalog(fresh.library)
              .catch(fail)
              .finally(() => {
                setCatalogReady(true);
                setRead((shown) => shown && { ...shown });
              });
        },
        fail,
        { early: () => read(own.onDevice(), true) },
      );
      await listing.current.refresh();
    }

    // The Editions of the Copies and Reading Statuses, when not asked yet. One
    // the Catalog cannot answer for now shows its ISBN, and is asked again on
    // the next read. Newer Editions found after show when they come.
    async function askCatalog(library: Library) {
      const isbns = [...library.copies, ...library.readingStatuses].map(({ value }) => value.isbn);
      const unknown = isbns.filter((isbn) => !editions.current.has(isbn));
      const updated = (newer: Map<string, Edition>) => {
        for (const [isbn, edition] of newer) editions.current.set(isbn, edition);
        setRead((shown) => shown && { ...shown });
      };
      for (const [isbn, edition] of await sources.editions(unknown, updated)) editions.current.set(isbn, edition);
    }

    start().catch(fail);
  }, [sources, labels, goals, waitForCatalog]);

  const refresh = async (moved: Edition[] = []) => {
    for (const edition of moved) editions.current.set(edition.isbn, edition);
    // The records may not change, but the moved Editions show.
    if (moved.length > 0) setRead((shown) => shown && { ...shown });
    await listing.current?.refresh();
  };

  return { read, message, editions: editions.current, catalogReady, space: space.current, refresh };
}
