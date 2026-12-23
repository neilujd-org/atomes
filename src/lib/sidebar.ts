// The desktop sidebar, open or collapsed to its icons (ATO-259), kept on the
// device. CSS does the layout (AppShell): `data-sidebar="collapsed"` on <html>.
import { keptChoice } from './kept-choice';

export const sidebarStates = ['open', 'collapsed'] as const;
export type SidebarState = (typeof sidebarStates)[number];

export const sidebarKey = 'atomes:sidebar';

export const { save: saveSidebar } = keptChoice(sidebarKey, sidebarStates, 'open');

export function applySidebar(doc: Document, state: SidebarState): void {
  if (state === 'collapsed') doc.documentElement.dataset.sidebar = 'collapsed';
  else delete doc.documentElement.dataset.sidebar;
}

// Inlined in <head> by AppShell, so a collapsed sidebar is collapsed at first
// paint and the page does not shift. It cannot import this module.
export const sidebarBootScript = `try{if(localStorage.getItem(${JSON.stringify(sidebarKey)})==="collapsed")document.documentElement.dataset.sidebar="collapsed"}catch(e){}`;
