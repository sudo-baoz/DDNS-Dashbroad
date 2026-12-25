# PulseDNS Design System

A dense, quiet control surface. Color carries state; everything else is neutral. The one expressive element is the update path on the Overview.

## Tokens

Defined once as CSS variables in `src/app/globals.css`, for light and dark. `tailwind.config.js` gives them class names. Do not use raw colors in components.

| Group | Classes | Use |
|---|---|---|
| Surfaces | `canvas`, `sidebar`, `surface`, `raised`, `hover` | Page, navigation, panels, overlays, pointer feedback |
| Lines | `line`, `line-strong`, `control` | Dividers, overlay edges, input borders (3:1 against the surface) |
| Text | `fg`, `fg-2`, `fg-3` | Primary, secondary, captions. All reach 4.5:1 |
| Action | `primary`, `primary-hover`, `primary-text` | One main action per view, links, focus ring |
| State | `ok`, `warn`, `bad`, each with `-text` | Fills and icons; the `-text` variant for words |
| Charts | `--chart-unchanged`, `--chart-updated`, `--chart-failed` | Results of runs, always in this order |

State is never shown by color alone: `StatusIndicator` and `StatusIcon` add an icon with its own shape, and text or a screen reader label.

## Type and shape

- **Geist** for text, **Geist Mono** for addresses, host names and tokens. Both are served by the app; there is no CDN.
- Sizes: 12, 13, 14 (body), 16, 20, 26 and 30 px, defined in rem so they follow the browser's text size. Sentence case everywhere.
- Radii: 6 px small controls, 8 px controls, 10 px panels, 14 px dialogs. Only overlays have a shadow.

## Layout

| Width | Navigation | Lists |
|---|---|---|
| From 1024 px | Sidebar, 236 px or collapsed to 68 px | Tables |
| 768 to 1023 px | Bottom bar and "More" sheet | Tables |
| Below 768 px | Bottom bar and "More" sheet | Cards; filters move into a sheet |

Breakpoints are in rem, so a larger browser font gets the layout of a narrower window. On touch layouts, targets are at least 44 px high.

## Components

| File in `src/components/` | Contains |
|---|---|
| `ui/button.tsx` | `Button`, `IconButton`, `CopyButton` |
| `ui/form.tsx` | `Field` (label, hint and error, linked for screen readers) and all inputs |
| `ui/display.tsx` | `Panel`, `PageHeader`, `StatusIndicator`, `Badge`, `QueryView` (loading, error and empty states), `Time`, `Private` |
| `ui/data.tsx` | `DataTable`, `FilterBar`, `Pagination`, `Segmented`, `DateRangePicker` |
| `ui/overlay.tsx` | `Modal`, `SideDrawer`, `BottomSheet`, `ConfirmDialog`, `Popover`, `DropdownMenu`, `Tooltip` |
| `ui/toast.tsx` | `useToast` |
| `charts/charts.tsx` | `ActivityChart`, `LineChart`, `Sparkline`, `HistoryBar`, plain HTML and SVG |

Rules worth knowing:

- Dialogs use the native `<dialog>` element and menus the Popover API. Focus trapping, `Esc` and stacking come from the browser.
- Wrap anything that may contain an address in `Private` or `mask()`, or privacy mode will leak it.
- Use `Time` for times. It follows the timezone from Settings.
- Every chart has a table behind "Show table".
- Destructive actions go through `ConfirmDialog` and name what will be lost.

## Motion

150 ms for hover and state, 160 to 260 ms for overlays and the sidebar. Motion shows what changed and nothing loops, except the dashes on the active update path and loading placeholders. `prefers-reduced-motion` turns all of it off.
