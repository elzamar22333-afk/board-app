const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');
const dgram = require('dgram');

const PORT = Number(process.env.PORT || 3000);
const DISCOVERY_PORT = 3001;
const DISCOVERY_TOKEN = 'PLB_DISCOVER_V1';
const candidatePaths = [
  path.join(__dirname, '..', 'mobile_app', 'www', 'board.html'),
  path.join(process.resourcesPath || __dirname, 'mobile_app', 'www', 'board.html')
];
const BOARD_FILE = candidatePaths.find((p) => fs.existsSync(p)) || candidatePaths[0];

let pages = [[]];
let pageIndex = 0;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  if (urlPath === '/api/info') {
    const body = JSON.stringify({ ok: true, port: PORT, ips: getLocalIPs() });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
    return;
  }
  fs.readFile(BOARD_FILE, (err, content) => {
    if (err) {
      res.writeHead(500);
      res.end('Error loading board.html');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(content);
  });
});

const wss = new WebSocket.Server({ server });
wss.on('connection', (ws) => {
  ws.send(JSON.stringify({ type: 'init', pages, pageIndex }));
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'stroke') {
        if (!msg.stroke || msg.stroke.tool !== 'laser') {
          if (!pages[pageIndex]) pages[pageIndex] = [];
          pages[pageIndex].push(msg.stroke);
        }
        broadcast(msg, ws);
      } else if (msg.type === 'stroke_delta' || msg.type === 'stroke_point') {
        broadcast(msg, ws);
      } else if (msg.type === 'sync') {
        pages[pageIndex] = Array.isArray(msg.strokes) ? msg.strokes : [];
        broadcast(msg, ws);
      } else if (msg.type === 'sync_pages') {
        pages = Array.isArray(msg.pages) && msg.pages.length ? msg.pages : [[]];
        pageIndex = Math.min(Math.max(0, msg.pageIndex || 0), pages.length - 1);
        broadcast({ type: 'sync_pages', pages, pageIndex }, ws);
      } else if (msg.type === 'clear') {
        pages[pageIndex] = [];
        broadcast(msg, ws);
      }
    } catch (_) {}
  });
});

function broadcast(data, excludeWs = null) {
  const payload = JSON.stringify(data);
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN && client !== excludeWs) client.send(payload);
  });
}

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) ips.push(net.address);
    }
  }
  return ips.length ? ips : ['localhost'];
}

// UDP discovery: Android clients find this computer on the same Wi-Fi network.
const discovery = dgram.createSocket({ type: 'udp4', reuseAddr: true });
discovery.on('message', (message, remote) => {
  if (message.toString().trim() !== DISCOVERY_TOKEN) return;
  const localIp = getLocalIPForPeer(remote.address) || getLocalIPs()[0] || '127.0.0.1';
  const reply = Buffer.from(`PLB_SERVER:${localIp}:${PORT}`);
  discovery.send(reply, remote.port, remote.address);
});
discovery.on('error', (err) => console.error('LAN discovery error:', err.message));
discovery.bind(DISCOVERY_PORT, '0.0.0.0', () => {
  try { discovery.setBroadcast(true); } catch (_) {}
  console.log('Pure Lecture Board discovery listening on UDP', DISCOVERY_PORT);
});

function getLocalIPForPeer(peerIp) {
  const peer = peerIp.split('.').map(Number);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const net of entries || []) {
      if (net.family !== 'IPv4' || net.internal) continue;
      const local = net.address.split('.').map(Number);
      const mask = net.netmask.split('.').map(Number);
      if (local.every((v, i) => (v & mask[i]) === (peer[i] & mask[i]))) return net.address;
    }
  }
  return null;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('Pure Lecture Board v6 server running on port', PORT, getLocalIPs());
});
