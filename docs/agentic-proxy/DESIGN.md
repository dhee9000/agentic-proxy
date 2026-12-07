# agentic-proxy panel design spec

Applies to every page in `web/panel`. Written 2026-12-07 after reviewing the
stock Management Center and the Oh My CPA demo (`assets/omc-dashboard.png`,
`assets/omc-oauth.png`). Theo's quota chart (`assets/theo-prox-quota-2026-10.png`)
stays the reference for the Quota page.

## What the product is

A private hub that pools a handful of personal AI subscriptions and metered
keys for one person's agents. The audience is the owner, glancing at it a few
times a day: "Which account is draining, is anything broken, what did that
request cost me." It is an instrument panel, not a SaaS marketing site. Every
screen should answer a question in the first second and reward a second look
with detail.

## Identity

- Name: `agentic-proxy`, lowercase, always hyphenated. No logo image.
- Wordmark: Bricolage Grotesque 700, `letter-spacing: -0.02em`, lowercase.
  Load from Google Fonts with `display=swap`; fall back to the UI stack. The
  wordmark is the one typographic flourish in the product.
- Mark: lucide `waypoints` (three nodes joined by a path) in `--primary-color`,
  20px beside the wordmark, 32px on the login page, also the favicon.
- UI type: the existing system stack. Numbers always `font-variant-numeric: tabular-nums`.
- Palette: keep the stock themes (paper light, dark). Primary stays Prussian
  blue `#0e3f66`. Status colours: success `#1b7d52`, warning `#b45309`,
  error `#c43a2c`, quota-medium `#e0aa14`. Do not introduce gradients, glows,
  or a second accent.

## Spacing and sizing (4px grid)

| Token | Value |
| --- | --- |
| Page gutter | 24px desktop, 16px below 768px |
| Page header | 56px tall: title left, actions right, single row |
| Section gap | 24px |
| Card padding | 20px; dense cards 16px |
| Grid gap between cards | 16px |
| Table row | 40px, header 36px, cell padding 0 12px |
| Chip / badge | 24px tall, 8px side padding, radius 6px |
| Control (button, input, select) | 32px tall; primary actions 36px |
| Radius | card 10px, control 6px, pill 9999px |
| Border | 1px `--border-color`; shadows only on floating surfaces |

Type scale: page title 22/28 600; section title 15/20 600; body 13/20 400;
meta 12/16 400 `--text-tertiary`; hero number 28/32 600; KPI number 20/24 600.
Line length under 80 characters for any prose.

## Page anatomy

```
┌ sidebar 236 ┬──────────────────────────────────────────────┐
│ ◇ agentic-proxy │ Title                       [filters] [actions] │  56
│             ├──────────────────────────────────────────────┤
│ Operate     │ ┌ KPI ┐ ┌ KPI ┐ ┌ KPI ┐ ┌ KPI ┐                   │
│  Dashboard  │ └─────┘ └─────┘ └─────┘ └─────┘                   │
│  Playground │ ┌ main chart / table ───────────┐ ┌ side ──┐     │
│ Connect     │ │                               │ │        │     │
│  Providers  │ └───────────────────────────────┘ └────────┘     │
│  Accounts   │ ┌ secondary section ─────────────────────────┐    │
│  Keys       │ └────────────────────────────────────────────┘    │
│  Routing    │                                                   │
│ Observe     │                                                   │
│  Quota      │                                                   │
│  Requests   │                                                   │
│  Insights   │                                                   │
│  Observab.  │                                                   │
│  Logs       │                                                   │
│ Control     │                                                   │
│  Config     │                                                   │
│  System     │                                                   │
└─────────────┴──────────────────────────────────────────────┘
```

Left aligned throughout. KPI cards: label 12px top-left, number 20px, one
line of context below (delta vs previous period or the two inputs that make
the number). No sparkline unless the card is at least 240px wide. Tables over
cards for anything with more than four rows. Filters sit in the page header,
never in a second toolbar, except a search box directly above a long table.

## Capitalization

Title Case for anything that names a thing: page titles, nav labels, section
and card headings, table column headers, tab labels, dialog titles
("ClickHouse Sink", "Routing Plan", "Sessions Audit", "Cache Rate"). Sentence
case for anything that speaks: buttons, hints, empty states, errors, toasts,
tooltips ("Replay spool", "No requests in this period yet."). Product and
proper nouns keep their own casing (ClickHouse, OAuth, Codex, agentic-proxy).
Never all caps.

## Dashboard signature

The stock dashboard's hero is kept as the one memorable element of the page:
the grid wash with its soft radial glow, the title with the breathing live
period dot, the glass panel with the big requests figure, and the LiveWire
pulse line across the bottom with the breathing end point. Below it sits the
dense information layer (period selector with deltas, KPI row, token trend by
model, models and clients, credential quota strip, live sessions). The
stock Meter (severity-toned thin bar) carries success rate and cache rate
inside KPI cards; the stock Sparkline sits beside each provider and model
row. The hero's single page-load reveal is the only non-user-triggered
motion on the page.

## Principles

1. One memorable element per page: the pooled chart on Quota, the token-trend
   area on Dashboard, the request timeline on Requests. Everything else is
   quiet.
2. Structure encodes information: a border means a boundary, a colour means
   a state, a number badge means a count. No decorative eyebrows, dividers,
   or numbered markers unless the content is a sequence.
3. Empty and error states say what to do next in the product's voice:
   "No accounts yet. Add one with Connect." Never a bare "No data".
4. Motion only answers an action (expanding a row, confirming a save). No
   entrance animations.
5. Names come from the user's side: Accounts, not Auth Files; Providers, not
   API Connections; Keys, not Access Keys. Keep the same word from nav to
   button to toast.
6. Guidance is embedded, not pasted. A provider card shows the two or three
   steps to connect it with a deep link to the exact console page, revealed
   on demand, instead of a block of prose.
7. Masked by default: emails and key material render masked unless the
   shared "Show emails" toggle is on.

## Review against the generic default

A first pass would have put a cream background with a serif display and a
clay accent, or dark glass cards with a neon accent. The stock themes already
exist and are neither; keep them and spend the identity budget on one typeface
for the wordmark and on disciplined spacing. The OMC dashboard's information
density is the thing to borrow; its rounded-glass card kit is not.
