// utils/pslist-wrapper.mjs
import psList from 'ps-list';
import { enrichProcesses } from './posix-processes.mjs';
import { listLinuxProcesses } from './linux-process-snapshot.mjs';

export function createProcessReader({ platform = process.platform, listProcesses = psList,
  readProcfs = listLinuxProcesses, enrich = enrichProcesses, clock = Date.now } = {}) {
  let cache = null;
  let lastFetch = 0;
  let inflight = null;
  let procfsFallback = false;

  return async function getProcesses() {
    const now = clock();
    if (cache && now - lastFetch < 1000) return cache;
    if (inflight) return inflight;

    inflight = (async () => {
      let rows;
      if (procfsFallback) rows = await readProcfs();
      else {
        try { rows = await listProcesses(); }
        catch (error) {
          if (platform !== 'linux') throw error;
          rows = await readProcfs();
          // Keep a working provider for this session instead of invoking an
          // unsupported ps command on every poll. A restart retries ps-list.
          procfsFallback = true;
        }
      }
      const list = await enrich(rows, platform);
      cache = list;
      lastFetch = clock();
      return list;
    })();

    try {
      return await inflight;
    } finally {
      inflight = null;
    }
  };
}

export const getProcesses = createProcessReader();
