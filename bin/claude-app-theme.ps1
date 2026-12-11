# claude-app-theme.ps1 - make a profile's OWN Claude Desktop build paint your /backdrop theme over the WHOLE window
# (sidebar and top bar included) in every session, instead of only behind the chat of the session that ran the command.
#   claude-app-theme <profile> [-Status] [-Remove]
# How it works: a small, verified addition is placed at the top of the app's launcher script inside that profile's own unpacked build
# (the build created by claude-app-unpack). It watches the theme file the backdrop-themes mod saves and paints it behind the window.
# Safety: only a profile's own unpacked build is ever changed (never the shared install or the Windows package); the new archive is verified
# before anything is swapped and a failed swap is rolled back; a pristine copy of the original app.asar is kept (app.asar.orig-kit);
# an unexpected Claude version (anchor not found) is left untouched; creating the file  <profile folder>\theme\disable  switches it off.
param([Parameter(Position = 0)][string]$Profile, [string]$AppDir, [switch]$Remove, [switch]$Status, [switch]$Quiet)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$RegistryPath = if ($env:CLAUDE_PROFILES_REGISTRY) { $env:CLAUDE_PROFILES_REGISTRY } else { Join-Path $env:USERPROFILE '.claude-profiles\registry.json' }
function Say($m) { if (-not $Quiet) { Write-Host $m } }

$cs = @'
using System;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Security.Cryptography;

public static class KitAsar
{
    const string BEGIN = "/*KIT-THEME-BEGIN*/";
    const string ANCHOR = "require(\"./index.pre.js\");";

    static string Hex(byte[] b) { var sb = new StringBuilder(b.Length * 2); foreach (var x in b) sb.Append(x.ToString("x2")); return sb.ToString(); }
    static string Sha(byte[] b) { using (var h = SHA256.Create()) { return Hex(h.ComputeHash(b)); } }
    static string ShaStr(string s) { return Sha(Encoding.UTF8.GetBytes(s)); }
    static void ReadFull(Stream s, byte[] buf) { int n = 0; while (n < buf.Length) { int r = s.Read(buf, n, buf.Length - n); if (r <= 0) throw new Exception("unexpected end of file"); n += r; } }
    static long IndexOf(byte[] hay, byte[] needle, long start)
    {
        byte f = needle[0]; long last = hay.Length - needle.Length;
        for (long i = start; i <= last; i++) { if (hay[i] != f) continue; int j = 1; for (; j < needle.Length; j++) if (hay[i + j] != needle[j]) break; if (j == needle.Length) return i; }
        return -1;
    }
    class Hdr { public string Json; public long DataStart; public long FileLen; }
    static Hdr Read(string path)
    {
        using (var fs = File.OpenRead(path))
        {
            var sz = new byte[8]; ReadFull(fs, sz); int hs = BitConverter.ToInt32(sz, 4);
            var hb = new byte[hs]; ReadFull(fs, hb); int sl = BitConverter.ToInt32(hb, 4);
            return new Hdr { Json = Encoding.UTF8.GetString(hb, 8, sl), DataStart = 8 + hs, FileLen = fs.Length };
        }
    }
    static byte[] ReadRange(string path, long pos, int len)
    {
        using (var fs = File.OpenRead(path)) { fs.Seek(pos, SeekOrigin.Begin); var b = new byte[len]; ReadFull(fs, b); return b; }
    }
    static void FindEntry(string json, out int start, out int end)
    {
        const string key = "\"launcher.js\":{";
        int i = json.IndexOf(key, StringComparison.Ordinal);
        if (i < 0 || json.IndexOf(key, i + 1, StringComparison.Ordinal) >= 0) throw new Exception("the launcher script entry was not found exactly once in this Claude build");
        start = i + key.Length - 1; int depth = 0;
        for (int k = start; k < json.Length; k++) { char c = json[k]; if (c == '{') depth++; else if (c == '}') { depth--; if (depth == 0) { end = k + 1; return; } } }
        throw new Exception("malformed archive header");
    }
    static void Rm(string f) { try { File.Delete(f); } catch { } }

    static string ReadLauncher(string asar, Hdr h, string entry)
    {
        if (entry.Contains("\"unpacked\"")) throw new Exception("the launcher script is stored unpacked in this Claude build");
        long size = long.Parse(Regex.Match(entry, "\"size\":(\\d+)").Groups[1].Value);
        long off = long.Parse(Regex.Match(entry, "\"offset\":\"(\\d+)\"").Groups[1].Value);
        return Encoding.UTF8.GetString(ReadRange(asar, h.DataStart + off, (int)size));
    }

    public static string Status(string appDir)
    {
        string asar = Path.Combine(appDir, "resources", "app.asar");
        var h = Read(asar); int s, e; FindEntry(h.Json, out s, out e);
        string src = ReadLauncher(asar, h, h.Json.Substring(s, e - s));
        return src.Contains(BEGIN) ? "applied" : (src.Contains(ANCHOR) ? "not applied" : "unsupported version");
    }

    // string.IsNullOrEmpty(injector) removes the layer. Returns a one-line result; throws (with nothing changed) on any problem.
    public static string Patch(string appDir, string injector)
    {
        string exe = Path.Combine(appDir, "Claude.exe"), asar = Path.Combine(appDir, "resources", "app.asar");
        string asarNew = asar + ".kit-new", asarPrev = asar + ".prev", exeNew = exe + ".kit-new", exePrev = exe + ".prev", bak = asar + ".orig-kit";
        Rm(asarNew); Rm(exeNew);
        if (!File.Exists(asar) && File.Exists(asarPrev)) File.Move(asarPrev, asar);     // an earlier run died between its renames
        if (!File.Exists(exe) && File.Exists(exePrev)) File.Move(exePrev, exe);
        Rm(asarPrev); Rm(exePrev);

        // Once a pristine copy exists every run is rebuilt from it, so applying again never grows the file and removing is an exact restore.
        string baseAsar = File.Exists(bak) ? bak : asar;
        var h = Read(baseAsar); string oldHash = ShaStr(Read(asar).Json);      // the exe records the hash of the CURRENT app.asar
        byte[] exeBuf = File.ReadAllBytes(exe); byte[] oldB = Encoding.ASCII.GetBytes(oldHash);
        long first = IndexOf(exeBuf, oldB, 0);
        if (first < 0) throw new Exception("Claude.exe does not record the integrity hash of app.asar; refusing to change anything");
        if (IndexOf(exeBuf, oldB, first + 1) >= 0) throw new Exception("the integrity hash occurs more than once in Claude.exe; refusing to change anything");

        if (string.IsNullOrEmpty(injector) && baseAsar == bak)
        {
            File.Copy(bak, asarNew, true);
            return Finish(asar, asarNew, asarPrev, exe, exeNew, exePrev, exeBuf, first, ShaStr(Read(bak).Json), oldHash, "removed");
        }
        int es, ee; FindEntry(h.Json, out es, out ee); string entry = h.Json.Substring(es, ee - es);
        string src = ReadLauncher(baseAsar, h, entry);
        src = Regex.Replace(src, @"/\*KIT-THEME-BEGIN\*/[\s\S]*?/\*KIT-THEME-END\*/\s*", "");
        int at = src.IndexOf(ANCHOR, StringComparison.Ordinal);
        if (at < 0) throw new Exception("this Claude version has a launcher script this tool does not recognise; nothing was changed");
        if (!string.IsNullOrEmpty(injector)) src = src.Substring(0, at) + injector.Trim() + "\n" + src.Substring(at);
        byte[] nb = Encoding.UTF8.GetBytes(src);
        if (nb.Length >= 4194304) throw new Exception("patched launcher is unexpectedly large");

        long newOff = h.FileLen - h.DataStart; string hash = Sha(nb);
        string ne = Regex.Replace(entry, "\"size\":\\d+", "\"size\":" + nb.Length);
        ne = Regex.Replace(ne, "\"offset\":\"\\d+\"", "\"offset\":\"" + newOff + "\"");
        ne = Regex.Replace(ne, "\"hash\":\"[0-9a-f]{64}\"", "\"hash\":\"" + hash + "\"");
        ne = Regex.Replace(ne, "\"blocks\":\\[[^\\]]*\\]", "\"blocks\":[\"" + hash + "\"]");
        string newJson = h.Json.Substring(0, es) + ne + h.Json.Substring(ee);
        byte[] jb = Encoding.UTF8.GetBytes(newJson); int pad = (4 - (jb.Length % 4)) % 4;
        byte[] hb = new byte[8 + jb.Length + pad];
        BitConverter.GetBytes(4 + jb.Length + pad).CopyTo(hb, 0); BitConverter.GetBytes(jb.Length).CopyTo(hb, 4); jb.CopyTo(hb, 8);
        byte[] sb = new byte[8]; BitConverter.GetBytes(4).CopyTo(sb, 0); BitConverter.GetBytes(hb.Length).CopyTo(sb, 4);

        using (var inp = File.OpenRead(baseAsar))
        using (var o = File.Create(asarNew))
        {
            o.Write(sb, 0, 8); o.Write(hb, 0, hb.Length);
            inp.Seek(h.DataStart, SeekOrigin.Begin); long left = h.FileLen - h.DataStart; var chunk = new byte[8 * 1024 * 1024];
            while (left > 0) { int n = inp.Read(chunk, 0, (int)Math.Min(chunk.Length, left)); if (n <= 0) throw new Exception("unexpected end of app.asar"); o.Write(chunk, 0, n); left -= n; }
            o.Write(nb, 0, nb.Length);
        }
        // verify the new archive completely before touching the live files
        string newHash = ShaStr(newJson);
        try
        {
            var c = Read(asarNew);
            if (ShaStr(c.Json) != newHash) throw new Exception("self-check failed: header");
            int cs, ce; FindEntry(c.Json, out cs, out ce);
            if (ReadLauncher(asarNew, c, c.Json.Substring(cs, ce - cs)) != src) throw new Exception("self-check failed: launcher content");
            if (c.Json.Substring(0, cs) != h.Json.Substring(0, es) || c.Json.Substring(ce) != h.Json.Substring(ee)) throw new Exception("self-check failed: other files changed");
            if (c.FileLen != c.DataStart + (h.FileLen - h.DataStart) + nb.Length) throw new Exception("self-check failed: size");
        }
        catch { Rm(asarNew); throw; }

        if (!File.Exists(bak)) File.Copy(asar, bak);                                        // pristine copy of the original, made once (baseAsar is still app.asar here)
        return Finish(asar, asarNew, asarPrev, exe, exeNew, exePrev, exeBuf, first, newHash, oldHash, string.IsNullOrEmpty(injector) ? "removed" : "applied");
    }

    static string Finish(string asar, string asarNew, string asarPrev, string exe, string exeNew, string exePrev, byte[] exeBuf, long first, string newHash, string oldHash, string verb)
    {
        Encoding.ASCII.GetBytes(newHash).CopyTo(exeBuf, first);
        File.WriteAllBytes(exeNew, exeBuf);
        var undo = new System.Collections.Generic.List<Action>();
        try
        {
            File.Move(asar, asarPrev); undo.Add(delegate { File.Move(asarPrev, asar); });
            File.Move(asarNew, asar); undo.Add(delegate { File.Move(asar, asarNew); });
            File.Move(exe, exePrev); undo.Add(delegate { File.Move(exePrev, exe); });
            File.Move(exeNew, exe);
        }
        catch
        {
            undo.Reverse(); foreach (var u in undo) { try { u(); } catch { } }
            Rm(exeNew); throw;
        }
        Rm(asarPrev); Rm(exePrev);     // a process may still hold the old image for a moment; the next run removes it
        return verb + " (" + oldHash.Substring(0, 12) + " -> " + newHash.Substring(0, 12) + ")";
    }
}
'@

try {
    if (-not $AppDir) {
        if (-not $Profile) { throw 'usage: claude-app-theme <profile> [-Status] [-Remove]   (profile names: claude-desktop-profile list)' }
        if (-not (Test-Path $RegistryPath)) { throw "profile registry not found: $RegistryPath" }
        $reg = Get-Content $RegistryPath -Raw -Encoding UTF8 | ConvertFrom-Json
        $e = $reg.profiles.PSObject.Properties[$Profile]
        if (-not $e) { throw "profile '$Profile' is not registered (known: $(($reg.profiles.PSObject.Properties.Name) -join ', '))" }
        $exe = [string]$e.Value.desktop_exe
        if (-not $exe -or -not (Test-Path $exe)) { throw "profile '$Profile' has no build of its own yet. Run:  claude-app-unpack $Profile" }
        $AppDir = Split-Path -Parent $exe
    }
    $AppDir = (Resolve-Path $AppDir).Path.TrimEnd('\')
    # only a profile's own unpacked build may be changed
    if ($AppDir -match '\\AnthropicClaude\\' -or $AppDir -match '\\WindowsApps\\' -or $AppDir -notmatch '\\App-[\d.]+\\app$') { throw "refusing to change '$AppDir': only a profile's own unpacked build (folder App-<version>\app) is ever modified" }
    # a copy left under its .prev name by an interrupted earlier run counts as present: the patcher puts it back before doing anything else
    foreach ($f in 'Claude.exe', 'resources\app.asar') { if (-not ((Test-Path (Join-Path $AppDir $f)) -or (Test-Path (Join-Path $AppDir ($f + '.prev'))))) { throw "not a Claude Desktop build: $f is missing in $AppDir" } }
    Add-Type -TypeDefinition $cs -Language CSharp

    if ($Status) { Say ("app theme layer in {0}: {1}" -f $AppDir, [KitAsar]::Status($AppDir)); exit 0 }

    $running = @(Get-CimInstance Win32_Process -Filter "Name='claude.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -and ($_.ExecutablePath -ieq (Join-Path $AppDir 'Claude.exe')) })
    if ($running.Count -gt 0) { throw "this build is running. Close the profile's Claude window first, then run this again." }

    $inj = $null
    if (-not $Remove) {
        $injFile = Join-Path $PSScriptRoot 'app-theme\injector.js'
        if (-not (Test-Path $injFile)) { throw "injector file missing: $injFile" }
        $inj = [IO.File]::ReadAllText($injFile, (New-Object Text.UTF8Encoding($false)))
    }
    $res = [KitAsar]::Patch($AppDir, $inj)
    Say ("app theme layer {0}: {1}" -f $res, $AppDir)
    exit 0
} catch {
    $m = $_.Exception.Message
    if ($_.Exception.InnerException) { $m = $_.Exception.InnerException.Message }
    Write-Host "app theme layer NOT changed: $m"
    exit 1
}
