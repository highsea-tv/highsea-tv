# Color

Color values are listed in [direction.md › Color](../brand/direction.md#color). This document defines what each role means, how roles combine, and the contrast rules every theme must pass.

## Semantic roles

Components reference **roles**, never raw values. A theme is a set of values for these roles.

| Group | Roles | Use |
| --- | --- | --- |
| Canvas | `bg` | The app background; scrims over artwork fade to it |
| Surfaces | `s1`–`s4` | Elevation by tone: cards and panels on `s1`, raised controls `s2`–`s3`, popovers `s4`. See [elevation](elevation.md) |
| Lines | `line`, `line-strong` | Hairlines between rows; borders on controls, dividers between regions |
| Text | `text`, `text-2`, `text-3` | Primary (titles, values), secondary (body), tertiary (metadata ≥ 12px only) |
| Accent | `accent`, `accent-2`, `accent-soft` | Brand accent; its darker sibling; a 13% tint for selected backgrounds |
| Accent pairs | `accent-text`; `accent-fill` + `on-accent` | Accent used as text on `bg`/`s1`; solid fill with its label color |
| Status | `success`, `warning`, `danger`, `info`, `incoming` | State only, never decoration |
| Danger pair | `danger-fill` + `on-danger` | Destructive buttons |
| Focus | `focus` | Focus ring on web and admin. The TV ring is `text`; see [TV](platforms/tv.md#focus-appearance) |

### Fill and text tokens are separate

The accent never doubles as a fill under arbitrary text. Every filled control has its own fill token and a matching label token (`accent-fill` + `on-accent`, `danger-fill` + `on-danger`). Accent used as text has its own token (`accent-text`). This means:

- a theme can change the accent without breaking button labels;
- the contrast audit can check each pairing on its own.

v0.1 of the explorations failed here: labels sat directly on a bright accent and were hard to read.

## The accent

Bone is a warm off-white. It marks:

- the **active destination** (nav item, tab);
- **selection** (chosen row, chip, toggle on);
- the **primary action** (one per view, as `accent-fill`);
- **in-progress state** (the downloading bar; the Downloading badge is `incoming`, the owner's purple, since HT-149).

It does **not** mark headings, decoration or icons at rest.

Because Bone is close to white, the accent never carries focus on its own. Focus uses a ring, scale and motion (see [principles](principles.md#3-focus-is-never-in-doubt)).

## Status colors

| Role | Meaning | Examples |
| --- | --- | --- |
| `success` | Done, healthy, or working as intended | Seeding, imported, indexer healthy, subtitle synced |
| `warning` | Needs attention but isn't broken | Stalled, cutoff unmet, backing off, low disk |
| `danger` | Failed, or destructive | Download failed, indexer down, delete |
| `info` | Neutral process or information | Importing, renaming, scheduled |
| `incoming` | On its way to the library, not here yet (purple; the owner's word of 2026-12-01, HT-146) | Every Downloading badge: a title's, a film's, an episode's and a download's, and a release's Grabbed (HT-149) |
| `accent` | Actively progressing | A download's progress bar |
| *(none)* | Waiting, inactive | Queued: a plain `s3` badge with `text-2` |

**Status is never color alone.** Badges always pair a dot with a text label, and progress bars sit beside a percentage. See [accessibility](accessibility.md).

**Badge recipe:**
- a pill on a tinted background;
- a dot in the status color;
- a label in the status color mixed into `text`, at 72% (52% for danger).

The mix keeps hues recognizable while holding Lc ≥ 60. Measured on the reference board: Lc 68–69.

**Strong badge** (HT-149, the owner's word of 2026-12-01: "make the labels stronger"), for a state that has to read at a glance across a row, such as a title's library mark on Discover's cards and a filmography:
- a solid fill, `badge-<status>-fill`: the status color, lightened (OKLCH lightness, in 0.0025 steps) only as far as its label reaches the badges' minimum plus one Lc (61, or 76 in high contrast); a status color that already passes keeps its value;
- the label in `on-badge`, the theme's `bg`, as `on-accent` is; no dot, since the fill carries the tone and the words say the state;
- not over artwork, where a badge stays glass with a colored dot.

| Theme | `on-badge` | success fill | incoming fill | danger fill | warning fill | info fill | Lc (WCAG ratio) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Default | `#0b0b0c` | `#7cc4a0` | `#bca5e7` | `#f79494` | `#dcb06a` | `#92b3d9` | 63.9 (9.61), 61.1 (9.06), 61.0 (9.01), 64.8 (9.80), 61.0 (9.06) |
| OLED black | `#000000` | `#7cc4a0` | `#bca5e7` | `#f79494` | `#dcb06a` | `#92b3d9` | 64.2 (10.26), 61.3 (9.67), 61.3 (9.62), 65.1 (10.46), 61.3 (9.67) |
| High contrast | `#0b0b0c` | `#92dbb6` | `#d9c1ff` | `#ffbab9` | `#f2c57e` | `#adcff6` | 76.2 (12.21), 76.1 (12.20), 75.9 (12.16), 76.3 (12.24), 76.1 (12.21) |

A strong badge with a control `size` takes that button size's height, corner, inset and label, so it can stand in a button's place: on a card, Add and the three library marks share a slot, 30 tall with an 8 corner and 13px text by pointer.

## Data visualization

- **Series order:** `accent`, `accent-2`, `info`, `warning`. For example, storage by media type is Movies, TV, Music, Downloads. Add `success` and `danger` only when the series *means* that state.
- **Charts:**
  - lines at 1.5–2px;
  - area fills fade from the series color at about 30% to transparent;
  - a secondary series is drawn dashed in `text-3`.

  These follow the board's network chart.
- **Gridlines:** use `line`. Axis labels use the mono caption style in `text-3`.

## Contrast policy

*(Moved here from brief §7.1, unchanged.)*

Every theme, built-in or custom, must pass these checks against its rendered colors. Translucent fills and gradients are measured as rendered, and each gradient stop is checked.

| Role | APCA Lc minimum | Also |
| --- | --- | --- |
| Primary text (titles, values) | 75 (90 preferred) | WCAG 2 ≥ 4.5:1 |
| Secondary text | 70 | |
| Tertiary text (metadata, captions) | 50 | Never used for anything the user must read to act |
| Accent used as text | 60 | |
| Button labels (primary, destructive) | 75 | Weight ≥ 600; on-fill color is its own token |
| Badges (tinted and strong) | 60 | |
| A chosen segment's label | 45 | WCAG 2 ≥ 4.5:1 |
| A field's edge, a chosen segment, the focus ring | | WCAG 2 ≥ 3:1, non-text ([controls](controls.md#contrast)) |

- **Method:** APCA (0.0.98G) is the gate, with the WCAG 2 ratio reported alongside. Measure each pairing over the backdrop it actually sits on. The reference board's audit does this live.
- **Automated audit:** `auditTheme()` in `@highsea-tv/tokens` checks every built-in and custom theme. Text roles are measured on `bg` through `s3` (`s4` carries `text` only; see [elevation](elevation.md#elevation-is-tone-first-shadow-second)), accent text on `bg` and `s1`, and buttons and badges on `s1`. The weakest surface decides.
- **Default theme results:**
  - text Lc 96;
  - text-2 72;
  - text-3 52;
  - accent text 78;
  - primary button 91;
  - destructive button 87;
  - badges 68–69.

## Built-in themes

The theme engine (`@highsea-tv/tokens`) ships three built-in themes. All three pass the contrast policy.

| Theme | Rule |
| --- | --- |
| **Default** | The locked Abyss Neutral (Bone) values |
| **OLED black** | `bg` is `#000000`. Surfaces step up from about `#0b0b0c` so cards still separate. Everything else is unchanged |
| **High contrast** | `text-2` (`#dedee1`) and `text-3` (`#d2d2d5`) meet Lc 75 on every surface. `line-strong` is 30% white. Badge labels take a 40% status share (30% for danger), so they reach Lc 75. Focus rings are 1.5× wider |

## Custom themes and server branding

- **Owner overrides:** the server owner can set an accent and a logo, which clients inherit. A theme is a partial override of the roles above.
- **Validation:** custom themes are checked against the contrast policy before saving. On failure, the editor offers the nearest passing value for the role, found by moving toward `text` or toward `bg`.
- **Generated values:** the accent pairs (`accent-text`, `accent-fill`, `on-accent`) are generated from a chosen accent, unless they are overridden explicitly.
- **Status colors are not themeable.** Their meanings must stay stable across servers.
