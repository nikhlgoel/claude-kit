// claude-doctor-json.js - JSON helper for claude-doctor.ps1 (PowerShell 5.1's parser rejects some of these files).
// Usage: node claude-doctor-json.js <command> <args...>
//   valid <file>                         -> "ok" or "BAD <reason>"
//   env-missing <settings>               -> comma list of missing GateGuard env keys
//   plugin-enabled <settings> <id>       -> "true" | "false" | "absent"
//   user-mcp <claude.json>               -> comma list of user-scope MCP server names
//   plugin-paths <installed_plugins.json>-> lines "id|installPath"
//   merge <target> <source>              -> merges ONLY MISSING baseline keys/env/enabledPlugins from source; prints changed keys
const fs = require('fs');
const [cmd, a, b] = process.argv.slice(2);
const read = f => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, ''));
const GG = ['GATEGUARD_BASH_ROUTINE_DISABLED', 'ECC_DISABLED_HOOKS', 'GATEGUARD_EXEMPT_GLOBS'];
const BASELINE = ['hooks', 'effortLevel', 'theme', 'autoCompactEnabled', 'cleanupPeriodDays', 'modelSettings',
  'enableWorkflows', 'skipWorkflowUsageWarning', 'includeCoAuthoredBy', 'inputNeededNotifEnabled',
  'switchModelsOnFlag', 'agentPushNotifEnabled', 'extraKnownMarketplaces'];
try {
  if (cmd === 'valid') { read(a); console.log('ok'); }
  else if (cmd === 'env-missing') { const e = read(a).env || {}; console.log(GG.filter(k => !e[k]).join(',')); }
  else if (cmd === 'plugin-enabled') { const p = (read(a).enabledPlugins || {}); console.log(a && b in p ? String(!!p[b]) : 'absent'); }
  else if (cmd === 'plugin-disable') {
    const j = read(a); j.enabledPlugins = j.enabledPlugins || {};
    if (j.enabledPlugins[b] !== false) { j.enabledPlugins[b] = false; fs.writeFileSync(a, JSON.stringify(j, null, 2) + '\n'); console.log('changed'); } else console.log('unchanged');
  }
  else if (cmd === 'gg-hooks') {   // gg-hooks <settings> [fix]: GateGuard hook ids that must stay disabled
    const homeS = require('path').join(require('os').homedir(), '.claude', 'settings.json');
    try { if (!((read(homeS).env || {}).GATEGUARD_BASH_ROUTINE_DISABLED)) { console.log(''); process.exit(0); } } catch { console.log(''); process.exit(0); }
    const need = ['pre:powershell:gateguard-fact-force', 'pre:edit-write:gateguard-fact-force'];
    const j = read(a); j.env = j.env || {};
    const have = new Set((j.env.ECC_DISABLED_HOOKS || '').split(',').map(s => s.trim()).filter(Boolean));
    const miss = need.filter(x => !have.has(x));
    if (miss.length && b === 'fix') { miss.forEach(x => have.add(x)); j.env.ECC_DISABLED_HOOKS = [...have].join(','); fs.writeFileSync(a, JSON.stringify(j, null, 2) + '\n'); console.log('fixed ' + miss.join(',')); }
    else console.log(miss.join(','));
  }
  else if (cmd === 'user-mcp') { console.log(Object.keys(read(a).mcpServers || {}).join(',')); }
  else if (cmd === 'plugin-paths') {
    const j = read(a);
    for (const [id, arr] of Object.entries(j.plugins || {})) for (const i of arr) console.log(id + '|' + i.installPath);
  }
  else if (cmd === 'merge') {
    const t = read(a), s = read(b), changed = [];
    for (const k of BASELINE) if (t[k] === undefined && s[k] !== undefined) { t[k] = s[k]; changed.push(k); }
    t.env = t.env || {};
    for (const [k, v] of Object.entries(s.env || {})) if (t.env[k] === undefined) { t.env[k] = v; changed.push('env.' + k); }
    t.enabledPlugins = t.enabledPlugins || {};
    for (const [k, v] of Object.entries(s.enabledPlugins || {})) if (t.enabledPlugins[k] === undefined) { t.enabledPlugins[k] = v; changed.push('plugin.' + k); }
    if (changed.length) fs.writeFileSync(a, JSON.stringify(t, null, 2) + '\n');
    console.log(changed.join(','));
  }
  else { console.log('BAD unknown command'); process.exit(2); }
} catch (e) { console.log('BAD ' + e.message); process.exit(1); }
