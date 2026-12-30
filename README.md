# Skyglass Subtle Light

Light mode remix of [Skyglass Subtle](https://t3themes.com/themes/skyglass-subtle/) for T3 Code on warm low-glare alabaster paper (`#f6f5f0`), with faded slow-drifting sky-blue dither, frosted crystal glass, and reading-first Google Sans typography.

## Install

1. Download [`skyglass-subtle-light.json`](https://raw.githubusercontent.com/SmitMachhi/skyglass-subtle-light/main/skyglass-subtle-light.json)
2. Open T3 Code → **Settings → Themes → Import theme** and pick the file
3. Set appearance to **Light** (all light styling is scoped to `:root:not(.dark)` so toggling Dark mode stays readable)

## Optional: Google Sans fonts (Windows)

The theme maps `Google Sans`, `Google Sans Text`, `Google Sans Flex`, and `Google Sans Code` by context and falls back cleanly to `Segoe UI Variable` / `system-ui` / `Cascadia Code` / `SF Mono` if not installed.

On Windows, install all 26 official faces for the current user:

```powershell
node scripts/install-google-sans-windows.js
```

This strips upstream `STAT` tables that mis-group weights in Windows DirectWrite/GDI, registers the fonts per-user in `HKCU`, and verifies the installation.

## Highlights

- All 61 T3 Code color roles tuned for warm low-glare reading and WCAG 2.1 AA/AAA contrast (including frosted glass and non-SVG fallback surfaces)
- 12 lossless `PLTE`-recolored indexed pixel-art PNGs with ~2.5–3× slower drift animations and `prefers-reduced-motion` / `prefers-reduced-transparency` support
- Reading-focused typography: `rem`-scaled sizing (respects T3's text-size setting), `66ch` reading measure, balanced table padding, soft color-only work rows, and logical RTL-safe properties
- Full dark-mode toggle isolation (`:root:not(.dark)`) and T3 native link/chip/footnote/scrollbar compatibility

## Credits

- `d3oxy` for [Skyglass Subtle](https://t3themes.com/themes/skyglass-subtle/)
- `valenxi0` for the original Skyglass
- Light mode remix by [@SmitMachhi](https://github.com/SmitMachhi)
