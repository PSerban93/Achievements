import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// Only the user's readable processes are inspected. Never log their environment
// or retain it: these two names are enough to associate Wine/Proton sessions.
export async function enrichProcesses(list, platform = process.platform, io = fs) {
  if (platform !== 'linux') return list;
  const result = [];
  let index = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (index < list.length) {
      const row = list[index++];
      // ps-list resolves /proc/pid/exe itself. Inspect guest/launcher rows only.
      const guestProcess = /\.exe(?:$|[\s"'])|\bwine(?:64)?(?:-preloader)?\b/i.test([row.name, row.cmd, row.path].filter(Boolean).join(' '));
      const steamProcess = /steamapps[\\/]common[\\/]/i.test(row.path || row.cmd || '');
      if (!guestProcess && !steamProcess) { result.push(row); continue; }
      const root = `/proc/${row.pid}`;
      const [cmd, cwd, rawEnv] = await Promise.all([
        io.readFile(path.join(root, 'cmdline'), 'utf8').catch(() => ''),
        io.readlink(path.join(root, 'cwd')).catch(() => ''),
        io.readFile(path.join(root, 'environ'), 'utf8').catch(() => ''),
      ]);
      const selected = {};
      for (const entry of rawEnv.split('\0')) {
        if (entry.startsWith('WINEPREFIX=')) selected.winePrefix = entry.slice(11);
        else if (entry.startsWith('SteamAppId=')) selected.steamAppId = entry.slice(11);
        else if (entry.startsWith('STEAM_COMPAT_DATA_PATH=')) selected.protonData = entry.slice(23);
      }
      if (!selected.winePrefix && selected.protonData) selected.winePrefix = path.join(selected.protonData, 'pfx');
      delete selected.protonData;
      if (!selected.winePrefix && guestProcess && (row.uid == null || row.uid === process.getuid?.())) selected.winePrefix = path.join(os.homedir(), '.wine');
      if (selected.winePrefix) selected.winePrefix = await io.realpath(selected.winePrefix).catch(() => selected.winePrefix);
      const argv = cmd.split('\0').filter(Boolean);
      const guest = argv.find(arg => /\.exe$/i.test(arg));
      const name = guest ? path.win32.basename(guest) : steamProcess && (row.path || argv[0]) ? path.basename(row.path || argv[0]) : row.name;
      result.push({ ...row, ...selected, name, cwd, cmd: argv.length ? argv.map(arg => JSON.stringify(arg)).join(' ') : row.cmd });
    }
  }));
  return result.sort((a, b) => a.pid - b.pid);
}
