// What the admin panel and the admin API read and write on this server
// (ADR 0020), and the stores of the full delete of an Account. Apart from
// instance.ts: the Catalog instance imports that file.
import { join } from 'node:path';
import { version } from '../../../package.json';
import { catalog } from '../catalog/instance';
import { politeFetch } from '../catalog/sources';
import { sourceCodeUrl } from '../source-code';
import { createWatchLog, type WatchLog } from '../catalog/watch';
import type { DeleteDeps } from './account-data';
import type { AdminDeps } from './admin';
import { createAdminStore, type AdminStore } from './admin-store';
import { openFile } from './migrate';
import { accessRequestStore, accountStore, authDeps, coverPhotoStore, emailSignInDeps, experimentalSettings, hiddenStore, guestStore, giftCheckStore, libraryDatabase, libraryStore, profileStore, pushSubscriptions, roleStore, sharingService, publishingService } from './instance';
import { accessRequests, legalFacts, settings } from './settings';
import type { InventaireFetch } from './inventaire';
import { createInventaireLinks, type InventaireLinks } from './inventaire-link';
import { secretBox } from './secret-box';

// Development only, with CATALOG_SOURCES=recorded (E2E): the fake Inventaire,
// over the recorded answers, so no edit reaches the real one. The check is on
// import.meta.env.DEV, fixed at build time: a built server never holds the fake.
const fakeFetch =
  import.meta.env.DEV && process.env.CATALOG_SOURCES === 'recorded'
    ? (await import('./inventaire.fake')).fakeInventaire([], (await import('../catalog/recorded.fake')).recordedFetch().fetch).fetch
    : undefined;

let adminStore: AdminStore | undefined;
let watchLog: WatchLog | undefined;
let inventaire: { fetch: InventaireFetch; links: InventaireLinks } | undefined;

// The run log of the nightly watch, in the Catalog file: opened after the Catalog, which runs its steps.
function watch(): WatchLog {
  catalog();
  watchLog ??= createWatchLog(openFile(join(process.env.DATA_DIR ?? 'data', 'catalog.sqlite')));
  return watchLog;
}

// Every store of the full delete (account-data.ts `forgetAccount`): "Delete my
// account", the Admin delete and the delete of an inactive Account.
export async function deleteDeps(): Promise<DeleteDeps> {
  const { store, oauth } = await authDeps();
  return {
    accounts: accountStore(),
    library: libraryStore(),
    sharing: await sharingService(),
    publishing: await publishingService(),
    auth: store,
    revoke: (did) => oauth.revoke(did),
    catalog: catalog(),
    push: pushSubscriptions(),
    experimental: experimentalSettings(),
    profiles: profileStore(),
    hidden: hiddenStore(),
    guests: guestStore(),
    giftChecks: giftCheckStore(),
    photos: coverPhotoStore(),
  };
}

export async function adminDeps(): Promise<AdminDeps> {
  // The store, the limits, the mail and the origin of the instance, as sign-in has them.
  const { store, codes, sendMail, site } = await emailSignInDeps();
  adminStore ??= createAdminStore(libraryDatabase());
  const { appOrigin, sessionKey } = settings();
  inventaire ??= {
    // Its own queue, one call a second, as the Catalog asks the sources.
    fetch: fakeFetch ?? politeFetch(`Atomes/${version} (+${appOrigin ?? sourceCodeUrl})`),
    links: createInventaireLinks(libraryDatabase(), secretBox(sessionKey)),
  };
  return {
    store,
    roles: roleStore(),
    accounts: accountStore(),
    admin: adminStore,
    catalog: catalog(),
    site,
    sendMail,
    limits: codes,
    contact: legalFacts(process.env).contact,
    deletion: await deleteDeps(),
    watch: watch(),
    inventaire,
    ...(accessRequests(process.env) && { requests: accessRequestStore() }),
  };
}
