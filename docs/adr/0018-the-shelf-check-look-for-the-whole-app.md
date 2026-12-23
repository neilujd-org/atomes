# The Shelf Check look for the whole app, in both themes

Status: accepted (2026-11-17). Replaces the Linear-based rules for surfaces in `docs/design/ui-direction.md` (2026-11-04). Built in milestone "M10 · One look", tokens in CORE-121. Amended (2026-12-23, ATO-256): the ownership colours change meaning, and the Book page drops its moving glow (see "Amendment").

The Shelf Check result screen (CORE-120) brought a new look: soft glows behind the content, text and fills as levels of ink, filled buttons with large corners, chips and cards. It was always dark, and its two colours (green, orange) were for that screen only. The rest of the app kept the Linear rules: quiet chrome, cobalt "never a fill", outlined primary actions. Two looks in one app read as two apps. Decision (grilling of 2026-11-15, follow-up of 2026-11-17): **every screen takes the Shelf Check look, in light and in dark.**

## What changes

- **Both themes, always.** Every screen follows the Appearance setting, the Shelf Check result screen too: it is no longer always dark. In light it uses the app's ground and ink; green and orange text take darker shades so they stay readable; glows show at half strength. In dark it uses the app's dark ground and ink.
- **One set of tokens.** Every value a screen needs is a token in `src/styles/theme.css`: corners, type sizes, space, button and icon-button sizes (phone and desktop), alpha levels of ink for text, lines and fills, glows (gradient stops, padding, blur), motion durations and easing, `--font-tech`. A screen types no raw px, hex or alpha; `tokens.test.ts` checks the M10 screens and shared stylesheets, `theme.test.ts` the contrast of each colour token.
- **High contrast moves the new levels too.** `--contrast` already moves secondary text and lines toward ink; it now moves the text levels, the lines and the ownership text of the one look the same way.
- **Cobalt fills the main action.** The "cobalt, never a fill" rule goes: the one main action of a screen is filled cobalt, in light text (CORE-122). A screen shows at most one.
- **Green and orange answer ownership, wherever it is answered** (colours amended in 2026-12, see "Amendment"). Green: the reader does not own the book (or a Volume is Missing). Orange: they own it. They move from "Shelf Check only" to every place that answers ownership (the Book page glow, Series page spines, counts and glow, the "not owned" mark in the Library, To Buy's glow and "Not owned" mark), and nowhere else. The one exception: the orange ground of the Staging, Preview and Local app icons, which live outside the app.

## What stays

- The frame: sidebar, view header, panel and tab bar (Q13). Desktop lists and toolbar rows stay dense: `--row` does not change (Q12).
- The canvas colours (`--ground`, `--ink`, `--accent`…) and the derivation of secondary text, lines and inactive controls from `--contrast`.
- Danger (muted red) and caution (yellow) keep their roles.
- The camera views keep their own, unthemed colours: the picture sets the light.

## Rejected

- **Keep the Shelf Check screen always dark.** It was the one screen that ignored Appearance; a reader in light mode met a black screen in the middle of a light app.
- **Give the Shelf Check screen its own dark ground and ink** (`#0e0f0c`, `#f3f1ea`, as CORE-120 had). The difference to the app's dark canvas is a few steps of lightness; one ground and one ink let every screen use the same text and fill levels.
- **Make the levels a generator** (as Linear did for themes). The canvas pairs stay the source; the levels are fixed shares of ink, so the tuned canvas colours do not move.

## Consequences

- Each screen ticket of M10 moves its screen onto the tokens and the shared parts (CORE-122) and drops its raw values.
- The Sign-in Code email copies cobalt, ink and ground as hex (`src/lib/server/mail-html.ts`); M10 does not change those values.
- `ui-direction.md` holds the token table and the rules; this record holds the reasons.

## Amendment (2026-12-23, ATO-256): green owned, amber not owned, a still Top wash

Most people expect green to mean "I have it"; these colours said the opposite. On the Book page the answer was colour only, in a glow that moved without end (three drifting blobs, a breathing halo, rings). Decision (design review of ATO-256, colour set A "Got it / Gap", background 3 "Top wash"):

- **Green says the reader owns the book; amber says it is a gap they do not own.** The tokens keep their names and roles (`--owned`, `--not-owned` and their text and deep shades); only their values change. Owned is a mint green, not owned an amber (`theme.test.ts` checks the hue of each and keeps both 45° of hue or more from cobalt and from the danger red). Every place listed above keeps its role and takes the new colours through the tokens.
- **Never colour only.** The "Not owned" chip has a plus (a book to get); the Shelf Check answer pill has a check in a circle when the reader owns it and a plus when they do not. The Book page says the answer in words under the authors: a chip "In your Library" (green, check) or "Not owned" (amber, plus).
- **The Book page has a still Top wash.** One soft radial gradient in the page tone behind the title, faded out before the first section; it fades in once on arrival, and with reduced motion it is there at once. It replaces the blobs, the halo and the rings on this page. The Shelf Check result, the Series page, To Buy and the other glowing screens keep their glows (`src/styles/glow.css`), in the new colours.
- The orange ground of the Staging, Preview and Local app icons does not change: it is not an ownership colour and lives outside the app.

Rejected: an ownership colour with no hue (ink for owned, or for not owned): a Shelf Check answer must read in one look in a shop. Plum and teal: no meaning a reader already knows.
