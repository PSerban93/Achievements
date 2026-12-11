import fs from 'node:fs/promises';
import path from 'node:path';

function clockTicksFromAuxv(bytes, wordSize) {
  if (!Buffer.isBuffer(bytes) || ![4, 8].includes(wordSize)) return null;
  for (let offset = 0; offset + wordSize * 2 <= bytes.length; offset += wordSize * 2) {
    const type = wordSize === 8 ? Number(bytes.readBigUInt64LE(offset)) : bytes.readUInt32LE(offset);
    if (type === 0) break;
    if (type !== 17) continue; // AT_CLKTCK: clock ticks per second.
    const value = wordSize === 8 ? Number(bytes.readBigUInt64LE(offset + wordSize)) : bytes.readUInt32LE(offset + wordSize);
    return Number.isSafeInteger(value) && value > 0 && value <= 1e7 ? value : null;
  }
  return null;
}

// Readable procfs entries are the fallback when ps is absent or has incompatible
// flags (for example Android's ps). No shell, FFI or extra packages are needed.
export async function listLinuxProcesses({ io = fs, root = '/proc', wordSize = ['ia32', 'arm'].includes(process.arch) ? 4 : 8 } = {}) {
  const [entries, globalStat, auxv] = await Promise.all([
    io.readdir(root),
    io.readFile(path.join(root, 'stat'), 'utf8').catch(() => ''),
    io.readFile(path.join(root, 'self/auxv')).catch(() => null),
  ]);
  const bootSeconds = Number(/^btime\s+(\d+)\s*$/m.exec(globalStat)?.[1]);
  const ticksPerSecond = clockTicksFromAuxv(auxv, wordSize);
  const ids = entries.filter(name => /^[1-9]\d*$/.test(name));
  const rows = [];
  let index = 0;
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, async () => {
    while (index < ids.length) {
      const id = ids[index++], pid = Number(id), directory = path.join(root, id);
      try {
        const [stat, status, cmdline, executable, cwd] = await Promise.all([
          io.readFile(path.join(directory, 'stat'), 'utf8'),
          io.readFile(path.join(directory, 'status'), 'utf8').catch(() => ''),
          io.readFile(path.join(directory, 'cmdline'), 'utf8').catch(() => ''),
          io.readlink(path.join(directory, 'exe')).catch(() => ''),
          io.readlink(path.join(directory, 'cwd')).catch(() => ''),
        ]);
        const opening = stat.indexOf('('), closing = stat.lastIndexOf(')');
        if (Number(stat.slice(0, opening).trim()) !== pid || opening < 0 || closing < opening) continue;
        const fields = stat.slice(closing + 1).trim().split(/\s+/);
        if (fields.length < 20 || ['Z', 'X', 'x'].includes(fields[0])) continue;
        const args = cmdline.split('\0').filter(Boolean);
        const executablePath = executable.replace(/\s+\(deleted\)$/, '');
        const name = executablePath ? path.basename(executablePath) : stat.slice(opening + 1, closing);
        if (!name) continue;
        const uidMatch = /^Uid:\s*(\d+)/m.exec(status);
        const row = { pid, ppid: Number(fields[1]) || 0, name, path: executablePath, cwd,
          cmd: args.map(arg => JSON.stringify(arg)).join(' '), ...(uidMatch ? { uid: Number(uidMatch[1]) } : {}) };
        const startTicks = Number(fields[19]);
        if (Number.isFinite(bootSeconds) && ticksPerSecond && Number.isSafeInteger(startTicks) && startTicks >= 0) {
          const startTime = new Date((bootSeconds + startTicks / ticksPerSecond) * 1000);
          if (Number.isFinite(startTime.getTime())) row.startTime = startTime;
        }
        rows.push(row);
      } catch {
        // Processes can exit or become unreadable during enumeration.
      }
    }
  }));
  // Do not publish an unavailable procfs as an empty snapshot: that would look
  // like every game stopped and could end playtime sessions incorrectly.
  if (!rows.length) throw new Error('No readable process entries in procfs');
  return rows.sort((a, b) => a.pid - b.pid);
}
