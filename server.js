import express from 'express';
import { createServer } from 'http';
import { WebSocketServer } from 'ws';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import https from 'https';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

const PORT = process.env.PORT || 8080;
const MC_DIR = path.join(__dirname, 'minecraft');
const SERVER_JAR = path.join(MC_DIR, 'server.jar');
const TCP_ADDRESS = 'metro.proxy.rlwy.net:22521';

app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'dist')));

let mcProcess = null;
let serverStatus = 'stopped';
let logs = [];
let clients = new Set();

function broadcast(data) {
  const msg = JSON.stringify(data);
  clients.forEach(ws => {
    if (ws.readyState === 1) ws.send(msg);
  });
}

function setStatus(status) {
  serverStatus = status;
  broadcast({ type: 'status', data: status });
}

function addLog(message) {
  const entry = `[${new Date().toLocaleTimeString('ru-RU')}] ${message}`;
  logs.push(entry);
  if (logs.length > 500) logs.shift();
  broadcast({ type: 'log', data: entry });
}

wss.on('connection', ws => {
  clients.add(ws);
  ws.send(JSON.stringify({ type: 'status', data: serverStatus }));
  ws.send(JSON.stringify({ type: 'logs', data: logs }));
  ws.send(JSON.stringify({ type: 'tcp', data: TCP_ADDRESS }));
  ws.on('close', () => clients.delete(ws));
});

function downloadFile(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode === 302 || res.statusCode === 301) {
        downloadFile(res.headers.location).then(resolve).catch(reject);
        return;
      }
      const chunks = [];
      const total = parseInt(res.headers['content-length'], 10) || 0;
      let downloaded = 0;
      let lastLog = 0;
      
      res.on('data', chunk => {
        chunks.push(chunk);
        downloaded += chunk.length;
        if (total > 0) {
          const pct = Math.floor((downloaded / total) * 100);
          if (pct >= lastLog + 20) {
            lastLog = pct;
            addLog(`Загрузка: ${pct}%`);
          }
        }
      });
      
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    }).on('error', reject);
  });
}

async function downloadServer() {
  if (!fs.existsSync(MC_DIR)) fs.mkdirSync(MC_DIR, { recursive: true });
  if (fs.existsSync(SERVER_JAR)) {
    addLog('Сервер уже установлен');
    return true;
  }
  
  setStatus('downloading');
  addLog('Скачивание Minecraft 1.16.5...');
  
  try {
    const buffer = await downloadFile('https://launcher.mojang.com/v1/objects/1b557e7b033b583cd9f66746b7a9ab1ec1673ced/server.jar');
    fs.writeFileSync(SERVER_JAR, buffer);
    fs.writeFileSync(path.join(MC_DIR, 'eula.txt'), 'eula=true');
    addLog('Minecraft 1.16.5 установлен!');
    setStatus('stopped');
    return true;
  } catch (e) {
    addLog('Ошибка: ' + e.message);
    setStatus('stopped');
    return false;
  }
}

function startServer() {
  if (mcProcess) return { error: 'Уже запущен' };
  
  setStatus('starting');
  addLog('Запуск сервера...');
  addLog('IP: ' + TCP_ADDRESS);
  
  mcProcess = spawn('java', ['-Xmx768M', '-Xms512M', '-jar', 'server.jar', 'nogui'], { cwd: MC_DIR });
  
  mcProcess.stdout.on('data', data => {
    data.toString().split('\n').filter(l => l.trim()).forEach(line => {
      addLog(line);
      if (line.includes('Done') && line.includes('For help')) {
        setStatus('running');
        addLog('Сервер запущен! IP: ' + TCP_ADDRESS);
      }
    });
  });
  
  mcProcess.stderr.on('data', data => {
    data.toString().split('\n').filter(l => l.trim()).forEach(addLog);
  });
  
  mcProcess.on('close', code => {
    mcProcess = null;
    setStatus('stopped');
    addLog('Сервер остановлен');
  });
  
  mcProcess.on('error', err => {
    addLog('Ошибка: ' + err.message);
    mcProcess = null;
    setStatus('stopped');
  });
  
  return { success: true };
}

function stopServer() {
  if (!mcProcess) return { error: 'Не запущен' };
  setStatus('stopping');
  addLog('Остановка...');
  mcProcess.stdin.write('stop\n');
  return { success: true };
}

function sendCommand(cmd) {
  if (!mcProcess) return { error: 'Не запущен' };
  mcProcess.stdin.write(cmd + '\n');
  addLog('> ' + cmd);
  return { success: true };
}

app.get('/api/status', (req, res) => {
  res.json({ status: serverStatus, tcp: TCP_ADDRESS, installed: fs.existsSync(SERVER_JAR) });
});

app.post('/api/install', async (req, res) => {
  setStatus('installing');
  addLog('Установка сервера...');
  
  const ok = await downloadServer();
  
  const props = `server-port=25565
gamemode=${req.body.gamemode || 'survival'}
difficulty=${req.body.difficulty || 'normal'}
max-players=${req.body.maxPlayers || 10}
pvp=${req.body.pvp !== false}
online-mode=false
level-seed=${req.body.seed || ''}
motd=MineHost Server
`;
  fs.writeFileSync(path.join(MC_DIR, 'server.properties'), props);
  addLog('Настройки сохранены');
  setStatus('stopped');
  res.json({ success: ok });
});

app.post('/api/start', (req, res) => res.json(startServer()));
app.post('/api/stop', (req, res) => res.json(stopServer()));
app.post('/api/command', (req, res) => res.json(sendCommand(req.body.command)));

app.get('/api/files', (req, res) => {
  const dir = path.join(MC_DIR, req.query.path || '');
  if (!fs.existsSync(dir)) return res.json([]);
  try {
    const items = fs.readdirSync(dir, { withFileTypes: true });
    res.json(items.map(i => ({ name: i.name, isDir: i.isDirectory(), path: path.join(req.query.path || '', i.name) })));
  } catch { res.json([]); }
});

app.get('/api/file', (req, res) => {
  const file = path.join(MC_DIR, req.query.path);
  if (!fs.existsSync(file)) return res.json({ error: 'Не найден' });
  try { res.json({ content: fs.readFileSync(file, 'utf8') }); }
  catch { res.json({ error: 'Ошибка чтения' }); }
});

app.post('/api/file', (req, res) => {
  const file = path.join(MC_DIR, req.body.path);
  try { fs.writeFileSync(file, req.body.content); res.json({ success: true }); }
  catch (e) { res.json({ error: e.message }); }
});

app.post('/api/mkdir', (req, res) => {
  const dir = path.join(MC_DIR, req.body.path);
  try { fs.mkdirSync(dir, { recursive: true }); res.json({ success: true }); }
  catch (e) { res.json({ error: e.message }); }
});

app.delete('/api/file', (req, res) => {
  const file = path.join(MC_DIR, req.body.path);
  try {
    if (fs.statSync(file).isDirectory()) fs.rmSync(file, { recursive: true });
    else fs.unlinkSync(file);
    res.json({ success: true });
  } catch (e) { res.json({ error: e.message }); }
});

app.use((req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

server.listen(PORT, () => {
  console.log('MineHost on port ' + PORT);
  if (!fs.existsSync(MC_DIR)) fs.mkdirSync(MC_DIR, { recursive: true });
});
