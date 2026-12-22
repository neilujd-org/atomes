// What the admin panel and the admin API read and write on this server
// (ADR 0020), and the stores of the full delete of an Account. Apart from
// instance.ts: the Catalog instance imports that file.
import { join } from 'node:path';
import { catalog } from '../catalog/instance';
import { createWatchLog, type WatchLog } from '../catalog/watch';
import type { DeleteDeps } from './account-data';
import type { AdminDeps } from './admin';
import { createAdminStore, type AdminStore } from './admin-store';
import { openFile } from './migrate';
import { accessRequestStore, accountStore, authDeps, coverPhotoStore, emailSignInDeps, experimentalSettings, hiddenStore, guestStore, giftCheckStore, libraryDatabase, libraryStore, profileStore, pushSubscriptions, roleStore, sharingService, publishingService } from './instance';
import { accessRequests, legalFacts } from './settings';

let adminStore: AdminStore | undefined;
let watchLog: WatchLog | undefined;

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
    ...(accessRequests(process.env) && { requests: accessRequestStore() }),
  };
}
