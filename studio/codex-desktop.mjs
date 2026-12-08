// Desktop turns can be routed through an environment that cannot call the Mac's local hook.
import { glob, open, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const root = join(homedir(), '.codex', 'sessions');
// Interrupted desktop turns may never write a closing record. Stop holding the light after
// ten minutes without any updates. A turn that writes again is picked up on the next scan.
const maxIdle = 10 * 60 * 1000;
const scans = new Map();
const desktopSessions = new Set();
export const isDesktopSession = (id) => desktopSessions.has(id);

async function read(handle, position, length) {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, position);
  return buffer.subarray(0, bytesRead).toString();
}

// Scan backwards for the latest event. A single tool response can be larger than a read block.
async function latestTurnState(handle, from, end, active) {
  const event = /(?:^|\n)\{"timestamp":"[^"]+",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted)"/g;
  for (let offset = end; offset > from;) {
    const start = Math.max(from, offset - 524288);
    const chunk = await read(handle, start, Math.min(end, offset + 128) - start);
    const last = [...chunk.matchAll(event)].at(-1);
    if (last) return last[1] === 'task_started';
    offset = start;
  }
  return active;
}

export function watchDesktopTurns(change) {
  async function scan() {
    const now = Date.now();
    try {
      for await (const path of glob('*/*/*/rollout-*.jsonl', { cwd: root })) {
        const file = join(root, path);
        try {
          const { size, mtimeMs } = await stat(file);
          const previous = scans.get(file);
          if (now - mtimeMs > maxIdle) {
            if (previous?.active) change('done', previous.id, true);
            scans.delete(file);
            continue;
          }
          if (previous?.size === size) continue;
          const handle = await open(file);
          try {
            let entry = previous;
            if (!entry || size < entry.size) {
              const first = (await read(handle, 0, Math.min(size, 262144))).split('\n')[0];
              const { payload } = JSON.parse(first);
              const id = payload.originator === 'Codex Desktop' && typeof payload.source === 'string' ? payload.id : null;
              if (id) desktopSessions.add(id);
              entry = { id, size: 0, active: undefined };
            }
            if (entry.id) {
              const from = Math.max(0, entry.size - 128);
              const active = await latestTurnState(handle, from, size, entry.active);
              if (!!active !== entry.active) change(active ? 'working' : 'done', entry.id, entry.active === undefined && !active);
              entry.active = !!active;
            }
            entry.size = size;
            scans.set(file, entry);
          } finally { await handle.close(); }
        } catch (error) {
          if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) console.error('Desktop light:', error.message);
        }
      }
    } catch (error) {
      console.error('Desktop light:', error.message);
    } finally {
      setTimeout(scan, 2000);
    }
  }
  void scan();
}
