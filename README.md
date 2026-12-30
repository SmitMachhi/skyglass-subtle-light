# Skyglass Subtle Light

I wanted a light version of [Skyglass Subtle](https://t3themes.com/themes/skyglass-subtle/) for T3 Code.

You get warm off-white surfaces (`#f6f5f0`) and light frosted glass instead of the dark chrome, while the dithered sky art fades into the background and drifts at a third of the original speed. Replies cap at `66ch` with `1.58` line height, and tool-call rows sit softer than prose.

## Install

1. Download [skyglass-subtle-light.json](https://raw.githubusercontent.com/SmitMachhi/skyglass-subtle-light/main/skyglass-subtle-light.json).
2. In T3 Code, open Settings > Themes > Import theme and choose the file.
3. Set appearance to Light.

## Google Sans on Windows

I mapped `Google Sans` to headings, `Google Sans Text` to prose, `Google Sans Flex` to UI controls, and `Google Sans Code` to code. Without those fonts, T3 Code uses your system fonts.

Run this on Windows to install all 26 files for your account:

```powershell
node scripts/install-google-sans-windows.js
```

Google Fonts ships a `STAT` table inside these static files that breaks weight grouping in Windows DirectWrite. The script drops that table before registering the fonts in `HKCU`.

## Credits

- [Skyglass Subtle](https://t3themes.com/themes/skyglass-subtle/) by d3oxy
- Original Skyglass by valenxi0
