# Skyglass Subtle Light

Light mode remix of [Skyglass Subtle](https://t3themes.com/themes/skyglass-subtle/) for T3 Code.

- Canvas uses warm off-white (`#f6f5f0`).
- Composer and popups use light frosted glass.
- Sky-blue dither fades into the canvas at a third of the original speed.
- Prose caps at `66ch` with `1.58` line height.

## Install

1. Download [skyglass-subtle-light.json](https://raw.githubusercontent.com/SmitMachhi/skyglass-subtle-light/main/skyglass-subtle-light.json).
2. Open T3 Code.
3. Go to Settings > Themes > Import theme.
4. Select `skyglass-subtle-light.json`.
5. Set appearance to Light.

## Fonts

The theme maps four Google Sans families:

- Headings: `Google Sans`
- Prose: `Google Sans Text`
- Controls: `Google Sans Flex`
- Code: `Google Sans Code`

Without them, T3 Code uses system UI and monospace defaults.

### Windows install

Run this command to install all 26 font files:

```powershell
node scripts/install-google-sans-windows.js
```

Static Google Fonts files include a `STAT` table that breaks weight grouping in Windows DirectWrite. The script strips that table and registers the fonts in `HKCU`.

## Credits

- [Skyglass Subtle](https://t3themes.com/themes/skyglass-subtle/) by d3oxy
- Original Skyglass by valenxi0
