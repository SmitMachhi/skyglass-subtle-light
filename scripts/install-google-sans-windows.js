const fs = require("fs");
const path = require("path");
const https = require("https");
const crypto = require("crypto");
const { spawnSync } = require("child_process");

if (process.platform !== "win32") {
  throw new Error(`This installer only supports Windows (got ${process.platform})`);
}
if (!process.env.LOCALAPPDATA) {
  throw new Error("LOCALAPPDATA environment variable is not set");
}

const FONTS_DIR = path.join(
  process.env.LOCALAPPDATA,
  "Microsoft",
  "Windows",
  "Fonts"
);

const QUERIES = [
  "Google+Sans:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500;1,600;1,700",
  "Google+Sans+Text:ital,wght@0,400;0,500;0,700;1,400;1,500;1,700",
  "Google+Sans+Code:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500;1,600;1,700",
  "Google+Sans+Flex:wght@400;500;600;700",
];

const EXPECTED_SPECS = [
  { family: "Google Sans", weights: [400, 500, 600, 700], styles: ["Normal", "Italic"] },
  { family: "Google Sans Text", weights: [400, 500, 700], styles: ["Normal", "Italic"] },
  { family: "Google Sans Code", weights: [400, 500, 600, 700], styles: ["Normal", "Italic"] },
  { family: "Google Sans Flex", weights: [400, 500, 600, 700], styles: ["Normal"] },
];

const EXPECTED_COUNT = EXPECTED_SPECS.reduce(
  (acc, s) => acc + s.weights.length * s.styles.length,
  0
);

const EXPECTED_FULL_NAMES = new Set();
for (const spec of EXPECTED_SPECS) {
  for (const w of spec.weights) {
    const wName = w === 400 ? "" : w === 500 ? "Medium" : w === 600 ? "SemiBold" : "Bold";
    for (const st of spec.styles) {
      const sName = st === "Italic" ? "Italic" : "";
      const suffix = [wName, sName].filter(Boolean).join(" ") || "Regular";
      const fullName =
        w === 500 || w === 600
          ? `${spec.family} ${wName}${sName ? " " + sName : ""}`
          : `${spec.family} ${suffix}`;
      EXPECTED_FULL_NAMES.add(fullName);
    }
  }
}

const UA = "Mozilla/5.0";
const REQUEST_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function fetchBuffer(url, depth = 0) {
  if (depth > MAX_REDIRECTS) {
    return Promise.reject(new Error(`Too many redirects (${MAX_REDIRECTS}) fetching ${url}`));
  }
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { "User-Agent": UA } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        const nextUrl = new URL(res.headers.location, url).toString();
        return resolve(fetchBuffer(nextUrl, depth + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${url}`));
      }
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => resolve(Buffer.concat(chunks)));
    });
    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      req.destroy(new Error(`Timeout after ${REQUEST_TIMEOUT_MS}ms fetching ${url}`));
    });
    req.on("error", reject);
  });
}

function readTtfNames(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) throw new Error("TTF buffer too small");
  const sig = buf.readUInt32BE(0);
  if (sig !== 0x00010000) {
    throw new Error(`Invalid TrueType signature: 0x${sig.toString(16)}`);
  }
  const numTables = buf.readUInt16BE(4);
  if (12 + numTables * 16 > buf.length) throw new Error("Truncated SFNT table directory");
  let nameOff = 0;
  let nameLen = 0;
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = buf.subarray(off, off + 4).toString("ascii");
    if (tag === "name") {
      nameOff = buf.readUInt32BE(off + 8);
      nameLen = buf.readUInt32BE(off + 12);
      break;
    }
  }
  if (!nameOff || nameOff + 6 > buf.length || nameOff + nameLen > buf.length) {
    throw new Error("Missing or truncated OpenType name table");
  }
  const names = {};
  const count = buf.readUInt16BE(nameOff + 2);
  const strOff = nameOff + buf.readUInt16BE(nameOff + 4);
  if (nameOff + 6 + count * 12 > buf.length) {
    throw new Error("Truncated OpenType name records");
  }
  for (let i = 0; i < count; i++) {
    const rec = nameOff + 6 + i * 12;
    const pid = buf.readUInt16BE(rec);
    const nid = buf.readUInt16BE(rec + 6);
    const len = buf.readUInt16BE(rec + 8);
    const o = buf.readUInt16BE(rec + 10);
    if (pid === 3 && [1, 2, 4, 6, 16, 17].includes(nid)) {
      if (strOff + o + len > buf.length) throw new Error("Truncated OpenType name string");
      const raw = buf.subarray(strOff + o, strOff + o + len);
      let s = "";
      for (let j = 0; j < raw.length; j += 2) {
        s += String.fromCharCode(raw.readUInt16BE(j));
      }
      names[nid] = s;
    }
  }
  return names;
}

function sfntChecksum(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i += 4) {
    sum = (sum + buf.readUInt32BE(i)) >>> 0;
  }
  return sum;
}

function stripStatTable(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) throw new Error("TTF buffer too small");
  const sig = buf.readUInt32BE(0);
  if (sig !== 0x00010000) {
    throw new Error(`Invalid TrueType signature: 0x${sig.toString(16)}`);
  }
  const numTables = buf.readUInt16BE(4);
  if (12 + numTables * 16 > buf.length) throw new Error("Truncated SFNT table directory");
  const kept = [];
  let hadStat = false;
  let hasDsig = false;
  for (let i = 0; i < numTables; i++) {
    const off = 12 + i * 16;
    const tag = buf.subarray(off, off + 4).toString("ascii");
    const tOff = buf.readUInt32BE(off + 8);
    const tLen = buf.readUInt32BE(off + 12);
    if (tOff + tLen > buf.length) throw new Error(`Truncated table ${tag}`);
    if (tag === "DSIG") {
      hasDsig = true;
    }
    if (tag === "STAT") {
      hadStat = true;
      continue;
    }
    const data = Buffer.from(buf.subarray(tOff, tOff + tLen));
    if (tag === "head") {
      if (data.length < 12) throw new Error("Invalid head table length");
      data.writeUInt32BE(0, 8);
    }
    kept.push({ tag, data });
  }
  if (!hadStat) {
    return { buf, hadStat: false };
  }
  if (hasDsig) {
    throw new Error("Refusing to strip STAT from a font containing a DSIG table");
  }
  kept.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));

  const n = kept.length;
  const entrySelector = Math.floor(Math.log2(n));
  const searchRange = (1 << entrySelector) * 16;
  const rangeShift = n * 16 - searchRange;
  const headerSize = 12 + n * 16;

  const paddedTables = kept.map((t) => {
    const padLen = (t.data.length + 3) & ~3;
    const padded = Buffer.alloc(padLen);
    t.data.copy(padded);
    return {
      tag: t.tag,
      length: t.data.length,
      padded,
      checksum: sfntChecksum(padded),
    };
  });

  const totalSize =
    headerSize + paddedTables.reduce((acc, t) => acc + t.padded.length, 0);
  const out = Buffer.alloc(totalSize);
  out.writeUInt32BE(0x00010000, 0);
  out.writeUInt16BE(n, 4);
  out.writeUInt16BE(searchRange, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(rangeShift, 10);

  let dataOff = headerSize;
  let headOff = -1;
  paddedTables.forEach((t, i) => {
    const dirOff = 12 + i * 16;
    out.write(t.tag, dirOff, 4, "ascii");
    out.writeUInt32BE(t.checksum, dirOff + 4);
    out.writeUInt32BE(dataOff, dirOff + 8);
    out.writeUInt32BE(t.length, dirOff + 12);
    t.padded.copy(out, dataOff);
    if (t.tag === "head") headOff = dataOff;
    dataOff += t.padded.length;
  });

  if (headOff < 0) throw new Error("Missing head table");
  const wholeSum = sfntChecksum(out);
  out.writeUInt32BE((0xb1b0afba - wholeSum) >>> 0, headOff + 8);

  if (out.readUInt32BE(0) !== 0x00010000) throw new Error("Bad output sfnt signature");
  const verifySum = sfntChecksum(out);
  if (verifySum !== 0xb1b0afba) {
    throw new Error(`head.checkSumAdjustment mismatch: 0x${verifySum.toString(16)}`);
  }
  return { buf: out, hadStat: true };
}

function makeFilename(family, fullName, sep = "_") {
  const famClean = family.replace(/[^A-Za-z0-9]/g, "");
  let stylePart = fullName.startsWith(family)
    ? fullName.slice(family.length).trim()
    : fullName;
  stylePart = stylePart.replace(/[^A-Za-z0-9]/g, "") || "Regular";
  return `${famClean}${sep}${stylePart}.ttf`;
}

function inferFamily(fullName) {
  for (const fam of [
    "Google Sans Text",
    "Google Sans Code",
    "Google Sans Flex",
    "Google Sans",
  ]) {
    if (fullName === fam || fullName.startsWith(fam + " ")) return fam;
  }
  throw new Error(`Cannot infer family for ${fullName}`);
}

const WIN_FONT_CS = `
using System;
using System.Runtime.InteropServices;
public static class WinFontApi {
    [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern int AddFontResourceW(string lpFileName);

    [DllImport("gdi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool RemoveFontResourceW(string lpFileName);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern IntPtr SendMessageTimeoutW(
        IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam,
        uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
}
`;

function runPowerShellEncoded(psScript, envVars = {}) {
  const wrapped = `$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${psScript}`;
  const encoded = Buffer.from(wrapped, "utf16le").toString("base64");
  const res = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    {
      encoding: "utf8",
      timeout: 60000,
      env: { ...process.env, ...envVars },
    }
  );
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`PowerShell failed with exit code ${res.status}`);
  }
  return res.stdout || "";
}

function getExistingRegistryMap() {
  const ps = `
$regPath = 'HKCU:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'
if (-not (Test-Path -LiteralPath $regPath)) { '{}' ; exit 0 }
$out = @{}
$props = Get-ItemProperty -Path $regPath
foreach ($p in $props.PSObject.Properties) {
  if ($p.Name -like 'Google Sans*' -or ([string]$p.Value) -match 'GoogleSans.*\\.ttf$') {
    $out[$p.Name] = [string]$p.Value
  }
}
$out | ConvertTo-Json -Compress
`;
  const raw = runPowerShellEncoded(ps);
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const jsonLine = [...lines].reverse().find((l) => l.startsWith("{"));
  return jsonLine ? JSON.parse(jsonLine) : {};
}

function unloadFontPaths(pathsToUnload) {
  if (pathsToUnload.length === 0) return;
  const ps = `
Add-Type -TypeDefinition @'
${WIN_FONT_CS}
'@
$paths = $env:T3_UNLOAD_PATHS | ConvertFrom-Json
foreach ($p in $paths) {
  $removed = 0
  while ([WinFontApi]::RemoveFontResourceW([string]$p)) { $removed++ }
  Write-Output "UNLOAD $([System.IO.Path]::GetFileName([string]$p)) (removed=$removed)"
}
$result = [UIntPtr]::Zero
$sent = [WinFontApi]::SendMessageTimeoutW([IntPtr]0xFFFF, 0x001D, [IntPtr]0, [IntPtr]0, 2, 1000, [ref]$result)
if ($sent -eq [IntPtr]::Zero) { Write-Output "WARN: WM_FONTCHANGE broadcast timed out" }
`;
  runPowerShellEncoded(ps, { T3_UNLOAD_PATHS: JSON.stringify(pathsToUnload) });
}

function atomicWrite(destPath, buf) {
  const tmpPath = `${destPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

async function loadFonts() {
  const existing = fs.existsSync(FONTS_DIR)
    ? fs.readdirSync(FONTS_DIR).filter((f) => /^GoogleSans.*\.ttf$/i.test(f))
    : [];
  const byFullName = new Map();
  for (const file of existing) {
    const fullPath = path.join(FONTS_DIR, file);
    try {
      const buf = fs.readFileSync(fullPath);
      const names = readTtfNames(buf);
      const fullName = names[4];
      if (!fullName || !EXPECTED_FULL_NAMES.has(fullName)) continue;
      // Validate SFNT structure (catches truncated cached fonts with valid name table)
      stripStatTable(buf);
      if (!byFullName.has(fullName)) {
        byFullName.set(fullName, {
          family: inferFamily(fullName),
          fullName,
          buf,
          sourcePath: fullPath,
        });
      }
    } catch (err) {
      console.warn(`SKIP corrupt/unreadable font ${file}: ${err.message}`);
    }
  }

  if (byFullName.size === EXPECTED_COUNT) {
    console.log(`Reusing ${EXPECTED_COUNT} valid Google Sans TTFs from local Fonts dir.`);
    return Array.from(byFullName.values()).sort((a, b) =>
      a.fullName.localeCompare(b.fullName)
    );
  }

  console.log(
    `Found ${byFullName.size}/${EXPECTED_COUNT} valid local TTFs; fetching all ${EXPECTED_COUNT} from Google Fonts...`
  );
  const list = [];
  const seen = new Set();
  for (const q of QUERIES) {
    const cssBuf = await fetchBuffer(`https://fonts.googleapis.com/css2?family=${q}`);
    const blocks = cssBuf.toString("utf8").split("@font-face").slice(1);
    if (blocks.length === 0) throw new Error(`No @font-face blocks returned for ${q}`);
    for (const b of blocks) {
      const fam = b.match(/font-family:\s*'([^']+)'/)?.[1];
      const url = b.match(/url\(\s*['"]?([^)'"]+)['"]?\s*\)/)?.[1]?.trim();
      if (!fam || !url) throw new Error(`Malformed @font-face block for ${q}`);
      const buf = await fetchBuffer(url);
      if (buf.length < 12 || buf.readUInt32BE(0) !== 0x00010000) {
        throw new Error(`Downloaded asset is not a valid TrueType font: ${url}`);
      }
      const names = readTtfNames(buf);
      const fullName = names[4];
      if (!fullName || !EXPECTED_FULL_NAMES.has(fullName) || seen.has(fullName)) {
        throw new Error(`Unexpected or duplicate Full Font Name: ${fullName}`);
      }
      const inferred = inferFamily(fullName);
      if (inferred !== fam) {
        throw new Error(`Family mismatch for ${fullName}: CSS=${fam}, inferred=${inferred}`);
      }
      seen.add(fullName);
      list.push({ family: inferred, fullName, buf, sourcePath: null });
    }
  }
  return list.sort((a, b) => a.fullName.localeCompare(b.fullName));
}

async function main() {
  fs.mkdirSync(FONTS_DIR, { recursive: true });

  // Sweep stray GoogleSans*.tmp files left by interrupted runs
  for (const f of fs.readdirSync(FONTS_DIR)) {
    if (/^GoogleSans.*\.tmp$/i.test(f)) {
      try {
        fs.unlinkSync(path.join(FONTS_DIR, f));
        console.log(`SWEEP stale temp ${f}`);
      } catch (err) {
        console.warn(`WARN: could not remove stale temp ${f}: ${err.message}`);
      }
    }
  }

  const fonts = await loadFonts();
  if (fonts.length !== EXPECTED_COUNT) {
    throw new Error(`Expected ${EXPECTED_COUNT} font faces, got ${fonts.length}`);
  }

  const existingReg = getExistingRegistryMap();
  const existingRegLower = new Map();
  for (const [k, v] of Object.entries(existingReg)) {
    existingRegLower.set(k.toLowerCase(), v);
  }

  const manifest = [];
  const toWrite = [];
  const activeFileNames = new Set();
  let strippedCount = 0;

  for (const f of fonts) {
    const { buf: cleanBuf, hadStat } = stripStatTable(f.buf);
    if (hadStat) strippedCount++;
    const primaryName = makeFilename(f.family, f.fullName, "_");
    const destPath = path.join(FONTS_DIR, primaryName);
    const regName = `${f.fullName} (TrueType)`;
    const desiredHash = sha256(cleanBuf);
    let needsWrite = true;

    if (fs.existsSync(destPath)) {
      try {
        if (sha256(fs.readFileSync(destPath)) === desiredHash) {
          needsWrite = false;
        }
      } catch {
        needsWrite = true;
      }
    }

    const existingVal = existingRegLower.get(regName.toLowerCase());
    const needsReg =
      !existingVal ||
      path.resolve(existingVal).toLowerCase() !== path.resolve(destPath).toLowerCase();

    if (needsWrite) {
      toWrite.push({ f, cleanBuf, destPath, primaryName, hadStat });
    } else {
      console.log(`KEEP  ${f.fullName} -> ${primaryName} (unchanged${needsReg ? ", will re-reg" : ""})`);
    }

    activeFileNames.add(primaryName.toLowerCase());
    manifest.push({
      family: f.family,
      fullName: f.fullName,
      regName,
      path: destPath,
      needsReg,
      needsWrite,
    });
  }

  if (toWrite.length > 0) {
    unloadFontPaths(toWrite.map((x) => x.destPath));
    for (const item of toWrite) {
      let targetPath = item.destPath;
      let usedAlt = false;
      try {
        atomicWrite(targetPath, item.cleanBuf);
      } catch (err) {
        if (err.code === "EBUSY" || err.code === "EPERM" || err.code === "EACCES") {
          const altName = makeFilename(item.f.family, item.f.fullName, "-");
          targetPath = path.join(FONTS_DIR, altName);
          atomicWrite(targetPath, item.cleanBuf);
          usedAlt = true;
          activeFileNames.delete(item.primaryName.toLowerCase());
          activeFileNames.add(altName.toLowerCase());
          const m = manifest.find((x) => x.fullName === item.f.fullName);
          m.path = targetPath;
          m.needsReg = true;
        } else {
          throw err;
        }
      }
      console.log(
        `WRITE ${item.f.fullName} -> ${path.basename(targetPath)} (STAT_stripped=${item.hadStat}, bytes=${item.cleanBuf.length}${usedAlt ? ", ALT" : ""})`
      );
    }
  }
  console.log(`STAT stripped on ${strippedCount}/${EXPECTED_COUNT} sources; wrote ${toWrite.length} file(s).`);

  // Clean up orphaned GoogleSans*.ttf files not in the manifest (warn if locked)
  const orphans = fs
    .readdirSync(FONTS_DIR)
    .filter((f) => /^GoogleSans.*\.ttf$/i.test(f) && !activeFileNames.has(f.toLowerCase()))
    .map((f) => path.join(FONTS_DIR, f));
  if (orphans.length > 0) {
    unloadFontPaths(orphans);
    for (const p of orphans) {
      try {
        fs.unlinkSync(p);
        console.log(`PRUNE orphan file ${path.basename(p)}`);
      } catch (err) {
        console.warn(`WARN: could not delete locked orphan ${path.basename(p)}: ${err.message}`);
      }
    }
  }

  // Register missing/changed HKCU entries, prune stale entries, and verify GDI + WPF/DirectWrite
  const verifyPs = `
$regPath = 'HKCU:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Fonts'
$fontsDir = [System.IO.Path]::GetFullPath($env:T3_FONTS_DIR).TrimEnd('\\') + '\\'
if (-not (Test-Path -LiteralPath $regPath)) { New-Item -Path $regPath -Force | Out-Null }

Add-Type -TypeDefinition @'
${WIN_FONT_CS}
'@

$items = $env:T3_FONT_MANIFEST | ConvertFrom-Json
$validRegNames = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
$changedAny = $false
foreach ($item in $items) {
  [void]$validRegNames.Add([string]$item.regName)
  if (-not (Test-Path -LiteralPath $item.path)) { throw "Missing font file: $($item.path)" }
  if ($item.needsReg -or $item.needsWrite) {
    Set-ItemProperty -Path $regPath -Name $item.regName -Value $item.path -Type String
    $res = [WinFontApi]::AddFontResourceW([string]$item.path)
    if ($res -lt 1) { throw "AddFontResourceW failed ($res) for $($item.path)" }
    Write-Output "REG   $($item.regName) -> $($item.path) (AddFontResourceW=$res)"
    $changedAny = $true
  }
}

$props = Get-ItemProperty -Path $regPath
foreach ($p in $props.PSObject.Properties) {
  $isGoogle = ($p.Name -like 'Google Sans*') -or (([string]$p.Value) -match 'GoogleSans.*\\.ttf$')
  if ($isGoogle -and -not $validRegNames.Contains($p.Name)) {
    Remove-ItemProperty -Path $regPath -Name $p.Name
    Write-Output "PRUNE stale registry value $($p.Name)"
    $changedAny = $true
  }
}

if ($changedAny) {
  $result = [UIntPtr]::Zero
  $sent = [WinFontApi]::SendMessageTimeoutW([IntPtr]0xFFFF, 0x001D, [IntPtr]0, [IntPtr]0, 2, 1000, [ref]$result)
  if ($sent -eq [IntPtr]::Zero) { Write-Output "WARN: WM_FONTCHANGE broadcast timed out" }
}

# Verify exact 1:1 disk vs HKCU count and all paths inside FONTS_DIR
$diskCount = @(Get-ChildItem -LiteralPath $env:T3_FONTS_DIR -Filter 'GoogleSans*.ttf').Count
$regEntries = @((Get-ItemProperty -Path $regPath).PSObject.Properties | Where-Object { $_.Name -like 'Google Sans*' -or ([string]$_.Value) -match 'GoogleSans.*\\.ttf$' })
$regCount = $regEntries.Count
foreach ($e in $regEntries) {
  $fullVal = [System.IO.Path]::GetFullPath([string]$e.Value)
  if (-not $fullVal.StartsWith($fontsDir, [System.StringComparison]::OrdinalIgnoreCase)) {
    throw "Registry entry $($e.Name) points outside FONTS_DIR: $fullVal"
  }
  if (-not (Test-Path -LiteralPath $fullVal)) {
    throw "Dangling registry entry $($e.Name) -> $fullVal"
  }
}
if ($diskCount -ne ${EXPECTED_COUNT} -or $regCount -ne ${EXPECTED_COUNT}) {
  throw "Expected ${EXPECTED_COUNT} disk & reg entries (disk=$diskCount, reg=$regCount)"
}
Write-Output "HYGIENE_OK: disk=$diskCount reg=$regCount orphans=0"

# Verify GDI families
Add-Type -AssemblyName System.Drawing
$gdiFound = (New-Object System.Drawing.Text.InstalledFontCollection).Families |
  Where-Object { $_.Name -match '^Google Sans' } |
  Select-Object -ExpandProperty Name | Sort-Object -Unique
foreach ($req in @('Google Sans', 'Google Sans Text', 'Google Sans Code', 'Google Sans Flex')) {
  if ($gdiFound -notcontains $req) { throw "Missing GDI family: $req" }
}
foreach ($bad in @('Google Sans Text Text', 'Google Sans Code Proportional')) {
  if ($gdiFound -contains $bad) { throw "Bad GDI family present: $bad" }
}
Write-Output "GDI_OK: $($gdiFound -join ', ')"

# Verify exact WPF/DirectWrite typeface coverage (no synthetic Oblique counted)
Add-Type -AssemblyName PresentationCore
$specs = $env:T3_FONT_SPECS | ConvertFrom-Json
$wpfAll = [System.Windows.Media.Fonts]::SystemFontFamilies | Where-Object { $_.Source -match '^Google Sans' } | Sort-Object Source
$wpfNames = @($wpfAll | ForEach-Object { $_.Source })
foreach ($bad in @('Google Sans Text Text', 'Google Sans Code Proportional')) {
  if ($wpfNames -contains $bad) { throw "Bad WPF family present: $bad" }
}
foreach ($spec in $specs) {
  $fam = $wpfAll | Where-Object { $_.Source -eq $spec.family } | Select-Object -First 1
  if (-not $fam) { throw "Missing WPF family: $($spec.family)" }
  $actual = @{}
  foreach ($tf in $fam.GetTypefaces()) {
    if ($tf.Style -eq [System.Windows.FontStyles]::Oblique) { continue }
    $key = "$($tf.Weight.ToOpenTypeWeight())/$($tf.Style)"
    $actual[$key] = $true
  }
  $expectedKeys = @()
  foreach ($w in $spec.weights) {
    foreach ($st in $spec.styles) {
      $k = "$w/$st"
      $expectedKeys += $k
      if (-not $actual.ContainsKey($k)) { throw "Missing WPF face $k in $($spec.family)" }
    }
  }
  if ($actual.Count -ne $expectedKeys.Count) {
    throw "Unexpected face count in $($spec.family): got $($actual.Count), expected $($expectedKeys.Count)"
  }
  Write-Output "WPF_OK: $($spec.family) ($($expectedKeys.Count)/$($expectedKeys.Count)) -> $($expectedKeys -join ', ')"
}
Write-Output "VERIFY_OK: All 4 Google Sans families (26 faces) verified clean."
`;
  runPowerShellEncoded(verifyPs, {
    T3_FONT_MANIFEST: JSON.stringify(manifest),
    T3_FONT_SPECS: JSON.stringify(EXPECTED_SPECS),
    T3_FONTS_DIR: FONTS_DIR,
  });
}

main().catch((err) => {
  console.error("ERROR:", err.message);
  process.exit(1);
});
