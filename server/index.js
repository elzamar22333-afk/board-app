const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');
const dgram = require('dgram');
const crypto = require('crypto');
const QRCode = require('qrcode');
const PAIR_TOKEN = crypto.randomBytes(18).toString('hex');

const PORT = Number(process.env.PORT || 3000);
const DISCOVERY_PORT = 3001;
const DISCOVERY_TOKEN = 'PLB_DISCOVER_V1';
const candidatePaths = [
  path.join(__dirname, '..', 'mobile_app', 'www', 'board.html'),
  path.join(process.resourcesPath || __dirname, 'mobile_app', 'www', 'board.html')
];
const BOARD_FILE = candidatePaths.find((p) => fs.existsSync(p)) || candidatePaths[0];
const DATA_DIR = process.env.BOARD_DATA_DIR || path.join(os.homedir(), '.pure-lecture-board');
const STATE_FILE = path.join(DATA_DIR, 'board-state.json');

let pages = [[]];
let pageIndex = 0;
let snippets = [];
let latestViewport = null;
let stateRevision = 0;
let persistTimer = null;

function loadBoardState() {
  try {
    const saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (!saved || saved.version !== 1 || !Array.isArray(saved.pages) || !saved.pages.length) return;
    pages = saved.pages.map(page => Array.isArray(page) ? page : []);
    pageIndex = Math.min(Math.max(0, Number.isInteger(saved.pageIndex) ? saved.pageIndex : 0), pages.length - 1);
    snippets = Array.isArray(saved.snippets) ? saved.snippets : [];
    stateRevision = Number.isSafeInteger(saved.stateRevision) && saved.stateRevision >= 0 ? saved.stateRevision : 0;
    const v = saved.viewport;
    latestViewport = v && Number.isFinite(v.scale) && v.scale > 0 &&
      Number.isFinite(v.centerX) && Number.isFinite(v.centerY)
      ? { scale: v.scale, centerX: v.centerX, centerY: v.centerY } : null;
    console.log('Board state restored from disk.');
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not load saved board state:', error.message);
  }
}

function persistNow() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = null;
  const snapshot = JSON.stringify({ version: 1, stateRevision, pages, pageIndex, snippets, viewport: latestViewport });
  const tempFile = STATE_FILE + '.tmp';
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tempFile, snapshot, 'utf8');
    fs.renameSync(tempFile, STATE_FILE);
  } catch (error) {
    console.error('Could not save board state:', error.message);
    try { if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile); } catch (_) {}
  }
}

function schedulePersist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(persistNow, 180);
}

function shutdownServer() {
  persistNow();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGTERM', shutdownServer);
process.on('SIGINT', shutdownServer);

loadBoardState();

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/pair') {
    const ip = getLocalIPs()[0] || '127.0.0.1';
    const address = `http://${ip}:${PORT}/`;
    const pairUrl = `${address}?token=${PAIR_TOKEN}`;
    QRCode.toDataURL(pairUrl, { errorCorrectionLevel: 'M', margin: 2, width: 360 })
      .then(qr => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ qr, address, pairUrl })); })
      .catch(() => { res.writeHead(500); res.end('QR generation failed'); });
    return;
  }
  if (urlPath.startsWith('/vendor/')) {
    const vendorRoot = path.join(path.dirname(BOARD_FILE), 'vendor');
    const asset = path.resolve(path.dirname(BOARD_FILE), urlPath.replace(/^\//, ''));
    if (!asset.startsWith(vendorRoot + path.sep)) { res.writeHead(403); res.end('Forbidden'); return; }
    const ext = path.extname(asset).toLowerCase();
    const types = { '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.wasm': 'application/wasm' };
    fs.readFile(asset, (err, content) => {
      if (err) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400' });
      res.end(content);
    });
    return;
  }
  if (urlPath === '/api/info') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, port: PORT, ips: getLocalIPs() }));
    return;
  }
  fs.readFile(BOARD_FILE, (err, content) => {
    if (err) { res.writeHead(500); res.end('Error loading board.html'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(content);
  });
});

const wss = new WebSocket.Server({ server, perMessageDeflate: false, clientTracking: true });
wss.on('connection', (ws, request) => {
  const suppliedToken = new URL(request.url || '/', 'http://localhost').searchParams.get('token');
  if (suppliedToken && suppliedToken !== PAIR_TOKEN) { ws.close(1008, 'Invalid pairing token'); return; }
  console.log('WebSocket client connected:', request.socket.remoteAddress, request.url || '/');
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('error', (err) => console.error('WebSocket client error:', err.message));
  ws.send(JSON.stringify({ type: 'init', pages, pageIndex, snippets, viewport: latestViewport, revision: stateRevision }));
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'stroke') {
        if (!msg.stroke || msg.stroke.tool !== 'laser') {
          if (!pages[pageIndex]) pages[pageIndex] = [];
          pages[pageIndex].push(msg.stroke);
          markPageStateChanged(ws);
        }
        broadcast({ ...msg, revision: stateRevision }, ws);
      } else if (msg.type === 'stroke_delta' || msg.type === 'stroke_point') {
        broadcast(msg, ws);
      } else if (msg.type === 'viewport') {
        const v = msg.viewport;
        if (v && Number.isFinite(v.scale) && v.scale > 0 &&
            Number.isFinite(v.centerX) && Number.isFinite(v.centerY)) {
          latestViewport = { scale: v.scale, centerX: v.centerX, centerY: v.centerY };
          schedulePersist();
          broadcast({ type: 'viewport', viewport: latestViewport }, ws);
        }
      } else if (msg.type === 'sync') {
        pages[pageIndex] = Array.isArray(msg.strokes) ? msg.strokes : [];
        markPageStateChanged(ws);
        broadcast({ ...msg, revision: stateRevision }, ws);
      } else if (msg.type === 'sync_pages') {
        if (!Number.isSafeInteger(msg.baseRevision) || msg.baseRevision !== stateRevision) {
          ws.send(JSON.stringify({ type: 'sync_conflict', revision: stateRevision, pages, pageIndex, message: 'Server board changed since the phone last synchronized. Local drawing was kept; no overwrite was made.' }));
          return;
        }
        const incomingPages = Array.isArray(msg.pages) && msg.pages.length ? msg.pages : [[]];
        const incomingPageIndex = Math.min(Math.max(0, msg.pageIndex || 0), incomingPages.length - 1);

        // Keep a recoverable copy before a reconnect snapshot can replace server state.
        // This protects the last persisted desktop state if the drawing device is stale.
        const currentSnapshot = JSON.stringify({ version: 1, pages, pageIndex, snippets, viewport: latestViewport });
        const incomingSnapshot = JSON.stringify({ version: 1, pages: incomingPages, pageIndex: incomingPageIndex, snippets, viewport: latestViewport });
        if (currentSnapshot !== incomingSnapshot && pages.some(page => Array.isArray(page) && page.length)) {
          try {
            fs.mkdirSync(DATA_DIR, { recursive: true });
            const backupName = 'board-state-before-sync-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
            fs.writeFileSync(path.join(DATA_DIR, backupName), currentSnapshot, { encoding: 'utf8', flag: 'wx' });
            const backups = fs.readdirSync(DATA_DIR)
              .filter(name => /^board-state-before-sync-.*\\.json$/.test(name))
              .sort()
              .reverse();
            backups.slice(5).forEach(name => {
              try { fs.unlinkSync(path.join(DATA_DIR, name)); } catch (_) {}
            });
          } catch (error) {
            console.error('Could not create pre-sync recovery snapshot:', error.message);
            ws.send(JSON.stringify({ type: 'sync_recovery_warning', message: 'Could not back up the previous board state; sync was cancelled to protect it.' }));
            return;
          }
        }
        pages = incomingPages;
        pageIndex = incomingPageIndex;
        markPageStateChanged(ws);
        broadcast({ type: 'sync_pages', pages, pageIndex, revision: stateRevision }, ws);
      } else if (msg.type === 'snippet_update') {
        if (msg.snippet && msg.snippet.id) {
          const i = snippets.findIndex(x => x.id === msg.snippet.id);
          if (i >= 0) snippets[i] = msg.snippet; else snippets.push(msg.snippet);
          schedulePersist();
        }
        broadcast(msg, ws);
      } else if (msg.type === 'snippet_delete') {
        snippets = snippets.filter(x => x.id !== msg.id);
        schedulePersist();
        broadcast(msg, ws);
      } else if (msg.type === 'snippets_sync') {
        snippets = Array.isArray(msg.snippets) ? msg.snippets : [];
        schedulePersist();
        broadcast(msg, ws);
      } else if (msg.type === 'clear') {
        pages[pageIndex] = [];
        markPageStateChanged(ws);
        broadcast({ ...msg, revision: stateRevision }, ws);
      }
    } catch (_) {}
  });
});

const heartbeat = setInterval(() => {
  wss.clients.forEach((client) => {
    if (client.isAlive === false) return client.terminate();
    client.isAlive = false;
    if (client.readyState === WebSocket.OPEN) client.ping();
  });
}, 25000);
wss.on('close', () => clearInterval(heartbeat));

server.on('upgrade', (request) => {
  console.log('WebSocket upgrade request:', request.url || '/', request.headers.host || '');
});
server.on('clientError', (err) => console.error('HTTP client error:', err.message));

function markPageStateChanged(ws) {
  stateRevision += 1;
  schedulePersist();
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'state_revision', revision: stateRevision }));
  }
}

function broadcast(data, excludeWs = null) {
  const payload = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN && client !== excludeWs) client.send(payload);
  });
}
function getLocalIPs() {
  const nets = os.networkInterfaces(), ips = [];
  for (const entries of Object.values(nets)) for (const net of entries || [])
    if (net.family === 'IPv4' && !net.internal && !net.address.startsWith('169.254.')) ips.push(net.address);
  const score = (ip) => ip.startsWith('192.168.') ? 0 : (ip.startsWith('10.') || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(ip)) ? 1 : 2;
  ips.sort((a, b) => score(a) - score(b));
  return ips.length ? ips : ['localhost'];
}
const discovery = dgram.createSocket({ type: 'udp4', reuseAddr: true });
discovery.on('message', (message, remote) => {
  if (message.toString().trim() !== DISCOVERY_TOKEN) return;
  const ip = getLocalIPForPeer(remote.address) || getLocalIPs()[0] || '127.0.0.1';
  discovery.send(Buffer.from(`PLB_SERVER:${ip}:${PORT}`), remote.port, remote.address);
});
discovery.on('error', err => console.error('LAN discovery error:', err.message));
discovery.bind(DISCOVERY_PORT, '0.0.0.0', () => {
  try { discovery.setBroadcast(true); } catch (_) {}
  console.log('Pure Lecture Board discovery listening on UDP', DISCOVERY_PORT);
});
function getLocalIPForPeer(peerIp) {
  const peer = peerIp.split('.').map(Number);
  for (const entries of Object.values(os.networkInterfaces())) for (const net of entries || []) {
    if (net.family !== 'IPv4' || net.internal) continue;
    const local = net.address.split('.').map(Number), mask = net.netmask.split('.').map(Number);
    if (local.every((v, i) => (v & mask[i]) === (peer[i] & mask[i]))) return net.address;
  }
  return null;
}
server.listen(PORT, '0.0.0.0', () => console.log('Pure Lecture Board server running on', PORT, getLocalIPs()));
