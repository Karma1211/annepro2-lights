// Local light page server. Saves your setup to ../setup.json and your colors to ../my-colors.json,
// and runs the setup on the real keyboard while it is plugged in (keyboard.mjs).
// Run: node studio/serve.mjs   then open http://localhost:4321
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as keyboard from './keyboard.mjs';
import { isDesktopSession, watchDesktopTurns } from './codex-desktop.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 4321;
const files = { '/api/setup': join(here, '..', 'setup.json'), '/api/colors': join(here, '..', 'my-colors.json') };
const types = { '.html': 'text/html', '.js': 'text/javascript' };

const send = (res, code, body, type = 'application/json') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
};

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  try {
    const store = files[pathname];
    if (store && req.method === 'GET') return send(res, 200, await readFile(store).catch(() => 'null'));
    if (store && req.method === 'PUT') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body); // refuse anything that is not JSON
      await writeFile(store, body);
      if (pathname === '/api/setup') keyboard.setSetup(data);
      return send(res, 200, '{"saved":true}');
    }
    if (pathname === '/api/keyboard') {
      // build: when the page's files last changed. An open page reloads itself when this moves.
      const times = await Promise.all((await readdir(here)).map(async (f) => (await stat(join(here, f))).mtimeMs));
      return send(res, 200, JSON.stringify({ ...keyboard.status(), build: Math.max(...times) }));
    }
    if (pathname === '/api/lights' && req.method === 'POST') { // the Lights switch on the page
      keyboard.lights(new URL(req.url, 'http://x').searchParams.get('on') === '1');
      return send(res, 200, '{}');
    }
    if (pathname === '/api/input' && req.method === 'POST') { // a click or Try button on the page
      let body = '';
      for await (const chunk of req) body += chunk;
      keyboard.input(JSON.parse(body));
      return send(res, 200, '{}');
    }
    // The page's picture: every frame the keyboard gets, as it happens (server-sent events).
    if (pathname === '/api/mirror') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      req.on('close', keyboard.watch((frame) => res.write(`data: ${frame}\n\n`)));
      return;
    }
    // Claude Code hooks call this: ?state=working when a session starts on a prompt, ?state=done when it finishes.
    // The body says which session ({ session_id, cwd }), never the prompt.
    if ((pathname === '/api/claude' || pathname === '/api/codex') && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const state = new URL(req.url, 'http://x').searchParams.get('state');
      let who = {};
      try { who = JSON.parse(body) || {}; } catch { /* an older hook without a body */ }
      if (pathname === '/api/codex' && isDesktopSession(who.session_id)) return send(res, 200, '{"skip":1}');
      // The answer is for studio/tools/kblink, which the hook pipes it to: what to send the keyboard over Bluetooth.
      return send(res, 200, JSON.stringify((state === 'working' || state === 'done') && keyboard.assistant(state, who, pathname === '/api/codex' ? 'codex' : 'claude') || { skip: 1 }));
    }
    // Checks of the keyboard's own light engine (it runs the lights when the Mac does not).
    // /api/onboard?t=<clock ms>: the keyboard draws its background at that clock; the answer has its colors next
    // to what this page's code draws. ?key=<light number>: tell its engine a key was pressed (nothing is typed).
    // ?pause=<ms>: stop sending colors for a while, so the keyboard takes over.
    if (pathname === '/api/onboard') {
      const p = new URL(req.url, 'http://x').searchParams;
      if (p.has('key')) { keyboard.simKey(+p.get('key')); return send(res, 200, '{}'); }
      if (p.has('pause')) { keyboard.pause(Math.min(20000, +p.get('pause'))); return send(res, 200, '{}'); }
      if (p.has('detach')) { keyboard.detach(Math.min(120000, +p.get('detach'))); return send(res, 200, '{}'); }
      if (p.has('unplug')) { keyboard.unplug(Math.min(20000, +p.get('unplug'))); return send(res, 200, '{}'); }
      return send(res, 200, JSON.stringify(await keyboard.checkOnboard(+(p.get('t') || 0), p.get('plain') !== '0')));
    }
    // The courier between this server and the keyboard on Bluetooth (studio/tools/kblink.c). Header as for flash mode.
    if (pathname.startsWith('/api/link') && req.headers['x-link'] === 'yes') {
      const p = new URL(req.url, 'http://x').searchParams;
      if (pathname === '/api/link') return send(res, 200, JSON.stringify(keyboard.linkPoll(p.get('caps') === '1', p.get('bt') === '1')));
      if (pathname === '/api/link/key') keyboard.linkKey(+p.get('u'), p.get('d') === '1');
      if (pathname === '/api/link/sent') keyboard.linkSent(p.get('m'));
      if (pathname === '/api/link/kb') keyboard.linkByte(+p.get('b'));
      return send(res, 200, '{}');
    }
    // Checks: any message to the keyboard, as hex (?send=0a3950), and its answer (?answer=1b). Header as for flash mode.
    if (pathname === '/api/raw' && req.method === 'POST' && req.headers['x-raw'] === 'yes') {
      const p = new URL(req.url, 'http://x').searchParams, bytes = (p.get('send') || '').match(/../g).map((h) => parseInt(h, 16));
      return send(res, 200, JSON.stringify(await keyboard.raw(bytes, p.has('answer') ? parseInt(p.get('answer'), 16) : undefined)));
    }
    // flash.sh asks for flash mode here. The header keeps other web pages from doing it.
    if (pathname === '/api/flashmode' && req.method === 'POST' && req.headers['x-flash'] === 'yes') {
      return send(res, 200, JSON.stringify({ sent: keyboard.flashMode() }));
    }
    const file = pathname === '/' ? 'index.html' : pathname.slice(1);
    if (!/^[a-z]+\.(html|js)$/.test(file)) return send(res, 404, 'Not found', 'text/plain');
    send(res, 200, await readFile(join(here, file)), types[extname(file)]);
  } catch (e) {
    send(res, e.code === 'ENOENT' ? 404 : 400, JSON.stringify({ error: e.message }));
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Light page ready: http://localhost:${PORT}`));

keyboard.setSetup(JSON.parse(await readFile(files['/api/setup'], 'utf8').catch(() => 'null')));
// FN2 + 9, - and = on the keyboard change the setup too.
keyboard.onChange((setup) => writeFile(files['/api/setup'], JSON.stringify(setup)));

watchDesktopTurns((state, session_id, silent) => keyboard.assistant(state, { session_id, silent }, 'codex'));

// The login service's Node executable already has Input Monitoring on this Mac. Keep
// its Bluetooth helper available after sleep or after a hook-started helper expires.
let helper;
async function keepBluetoothHelper() {
  if (helper) return;
  const pid = Number(await readFile('/tmp/annepro2-kblink.pid', 'utf8').catch(() => ''));
  if (Number.isInteger(pid) && pid > 1) {
    try { process.kill(pid, 0); return; } catch { /* stale helper PID */ }
  }
  helper = spawn(join(here, 'tools', 'kblink'), ['courier'], { stdio: 'ignore' });
  helper.once('exit', () => { helper = undefined; });
  helper.once('error', (error) => {
    console.error('Bluetooth helper:', error.message);
    helper = undefined;
  });
}
setInterval(keepBluetoothHelper, 5000);
void keepBluetoothHelper();
