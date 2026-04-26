/**
 * 服务端入口 — Express + WebSocket + State + Scheduler
 *
 * 合并自旧版本：index.js / state.js / routes.js / websocket.js / scheduler.js
 */
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const fs = require('fs/promises');
const { WebSocketServer } = require('ws');

const { route, build, call, synthesize, getWeather, getTodayEvents, formatEvents } = require('./brain');
const music = require('./music');

const PORT = process.env.PORT || 3000;
const app = express();

// ─── 中间件 ──────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));

// ═════════════════════════════════════════════════════
// State Manager（内存缓存 + 原子写入）
// ═════════════════════════════════════════════════════
const STATE_PATH = path.join(__dirname, '..', 'data', 'state.json');
const DEFAULT_STATE = {
  user: { currentMood: null, currentActivity: null },
  history: { recentPlays: [], recentChats: [] },
  schedules: []
};

class StateManager {
  #lock = Promise.resolve();
  #data = null;
  #maxHistory = 50;

  async get() {
    if (!this.#data) await this.#load();
    return this.#data;
  }

  async update(fn) {
    const release = await this.#acquire();
    try {
      await this.#load();
      fn(this.#data);
      await this.#save();
    } finally { release(); }
  }

  async pushHistory(type, entry) {
    await this.update(data => {
      const key = type === 'play' ? 'recentPlays' : 'recentChats';
      data.history[key].push({ ...entry, timestamp: new Date().toISOString() });
      if (data.history[key].length > this.#maxHistory)
        data.history[key] = data.history[key].slice(-this.#maxHistory / 2);
    });
  }

  async #acquire() {
    let release;
    const prev = this.#lock;
    this.#lock = new Promise(resolve => { release = resolve; });
    await prev;
    return release;
  }

  async #load() {
    try {
      this.#data = JSON.parse(await fs.readFile(STATE_PATH, 'utf-8'));
    } catch {
      this.#data = JSON.parse(JSON.stringify(DEFAULT_STATE));
      await this.#save();
    }
  }

  async #save() {
    const tmp = STATE_PATH + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(this.#data, null, 2), 'utf-8');
    await fs.rename(tmp, STATE_PATH);
  }
}
const state = new StateManager();

// ═════════════════════════════════════════════════════
// WebSocket
// ═════════════════════════════════════════════════════
let wss = null;

function setupWebSocket(server) {
  wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    console.log('[ws] 客户端已连接');

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ping') { ws.send(JSON.stringify({ type: 'pong' })); return; }

        if (msg.type === 'chat' || !msg.type) {
          const { input } = msg;
          if (!input) return;

          const { intent } = route(input);
          const [weatherInfo, calendarInfo] = await Promise.all([getWeather(), getTodayEvents()]);
          const env = {
            time: msg.env?.time || '',
            weather: msg.env?.weather || weatherInfo.description,
            calendar: msg.env?.calendar || formatEvents(calendarInfo.today) + '；明天：' + formatEvents(calendarInfo.tomorrow)
          };

          const currentState = await state.get();
          const { systemPrompt, userPrompt } = await build({ input, env, state: currentState });
          const result = await call({ system: systemPrompt, user: userPrompt });

          await state.pushHistory('chat', { role: 'user', content: input });
          await state.pushHistory('chat', { role: 'assistant', content: JSON.stringify({ say: result.say, play: result.play }) });
          if (result.play?.length > 0)
            for (const item of result.play) await state.pushHistory('play', { query: item.query, reason: item.reason });

          ws.send(JSON.stringify({ type: 'chat', intent, ...result }));
        }
      } catch (err) {
        console.error('[ws] 消息错误:', err.message);
        ws.send(JSON.stringify({ type: 'error', message: '处理失败' }));
      }
    });

    ws.send(JSON.stringify({ type: 'connected', message: '已连接到 Voice Music Assistant' }));
  });

  console.log('[ws] WebSocket 服务已启动');
}

function broadcast(data) {
  if (!wss) return;
  const msg = JSON.stringify(data);
  wss.clients.forEach(c => { if (c.readyState === 1) c.send(msg); });
}

// ═════════════════════════════════════════════════════
// Scheduler（定时检查 routine）
// ═════════════════════════════════════════════════════
function initScheduler() {
  let lastCheckedMinute = -1;
  const PROFILE_PATH = path.join(__dirname, '..', 'data', 'profile.json');

  setInterval(async () => {
    try {
      const now = new Date();
      const cur = now.getHours() * 60 + now.getMinutes();
      if (cur === lastCheckedMinute) return;
      lastCheckedMinute = cur;

      const raw = await fs.readFile(PROFILE_PATH, 'utf-8').catch(() => '{}');
      const routines = JSON.parse(raw).routines || '';
      const re = /(\d{1,2}):(\d{2})\s+/g;
      let m;
      while ((m = re.exec(routines)) !== null) {
        if (Math.abs(cur - (parseInt(m[1]) * 60 + parseInt(m[2]))) <= 1) {
          broadcast({ type: 'routine_tip', message: `到时间了：${routines.slice(Math.max(0, m.index - 10), m.index + 20).trim()}`, time: `${m[1]}:${m[2]}` });
        }
      }
    } catch { /* silent */ }
  }, 60000);

  console.log('[scheduler] 定时调度器已启动');
}

// ═════════════════════════════════════════════════════
// API Routes
// ═════════════════════════════════════════════════════

app.post('/api/chat', async (req, res) => {
  try {
    const { input, env: ce } = req.body || {};
    if (!input || typeof input !== 'string') return res.status(400).json({ error: '请输入有效文本' });

    const { intent } = route(input);
    console.log(`[chat] intent=${intent} input="${input.slice(0, 30)}"`);

    const [wi, ci] = await Promise.all([getWeather(), getTodayEvents()]);
    const env = { time: ce?.time || '', weather: ce?.weather || wi.description, calendar: ce?.calendar || formatEvents(ci.today) + '；明天：' + formatEvents(ci.tomorrow) };

    const s = await state.get();
    const { systemPrompt, userPrompt } = await build({ input, env, state: s });
    const result = await call({ system: systemPrompt, user: userPrompt });

    await state.pushHistory('chat', { role: 'user', content: input });
    await state.pushHistory('chat', { role: 'assistant', content: JSON.stringify({ say: result.say, play: result.play }) });
    if (result.play?.length > 0)
      for (const item of result.play) await state.pushHistory('play', { query: item.query, reason: item.reason });

    res.json({ intent, ...result });
  } catch (err) {
    console.error('[chat] 错误:', err);
    res.status(500).json({ say: '抱歉，出了点小问题。', play: [], reason: '', segue: '' });
  }
});

app.get('/api/next', async (req, res) => {
  try {
    const s = await state.get();
    res.json({ recentPlays: s.history.recentPlays.slice(-5), total: s.history.recentPlays.length });
  } catch { res.status(500).json({ error: '获取失败' }); }
});

app.get('/api/music/search', async (req, res) => {
  const q = req.query.q || '';
  if (!q) return res.status(400).json({ error: '缺少关键词' });
  try { res.json({ results: await music.search(q) }); } catch { res.status(500).json({ error: '搜索失败' }); }
});

app.get('/api/music/play', async (req, res) => {
  const q = req.query.q || '';
  if (!q) return res.status(400).json({ error: '缺少查询关键词' });
  try {
    const results = await music.search(q, 1);
    if (!results.length) return res.status(404).json({ error: '未找到歌曲' });
    const song = results[0];
    const playUrl = await music.getPlayUrl(song.id);
    res.json({ song, playUrl: playUrl || `/api/music/proxy/${song.id}` });
  } catch { res.status(500).json({ error: '播放失败' }); }
});

app.get('/api/music/proxy/:songId', async (req, res) => {
  try {
    const playUrl = await music.getPlayUrl(req.params.songId);
    if (!playUrl) return res.status(404).send('无法获取音频源');
    const axios = require('axios');
    const resp = await axios({ method: 'GET', url: playUrl, responseType: 'stream', timeout: 15000 });
    if (resp.headers['content-type']) res.set('Content-Type', resp.headers['content-type']);
    res.set('Access-Control-Allow-Origin', '*');
    resp.data.pipe(res);
  } catch { res.status(502).send('代理失败'); }
});

app.get('/api/music/starred', async (req, res) => {
  try {
    const songs = await music.getStarredSongs(100);
    const pf = path.join(__dirname, '..', 'data', 'profile.json');
    const profile = JSON.parse(await fs.readFile(pf, 'utf-8').catch(() => '{}'));
    profile.starred_songs = songs;
    profile.syncedAt = new Date().toISOString();
    await fs.writeFile(pf, JSON.stringify(profile, null, 2), 'utf-8');
    console.log(`[music] 红心歌单同步成功：${songs.length} 首`);
    res.json({ count: songs.length, songs });
  } catch { res.status(500).json({ error: '同步失败', songs: [] }); }
});

app.get('/api/taste', async (req, res) => {
  try {
    const pf = path.join(__dirname, '..', 'data', 'profile.json');
    const p = JSON.parse(await fs.readFile(pf, 'utf-8').catch(() => '{}'));
    res.json({ taste: p.taste || '暂无', playlists: p.playlists || {} });
  } catch { res.status(500).json({ error: '获取失败' }); }
});

app.get('/api/tts', async (req, res) => {
  const text = req.query.text || '';
  if (!text) return res.status(400).json({ error: '缺少 text' });
  try { res.set('Content-Type', 'audio/wav').send(await synthesize(text)); } catch { res.status(500).json({ error: 'TTS 失败' }); }
});

// ═════════════════════════════════════════════════════
// 启动
// ═════════════════════════════════════════════════════
const server = http.createServer(app);

setupWebSocket(server);
initScheduler();

// 启动时同步红心歌单
(async () => {
  try {
    const songs = await music.getStarredSongs(100);
    if (songs.length > 0) {
      const pf = path.join(__dirname, '..', 'data', 'profile.json');
      const p = JSON.parse(await fs.readFile(pf, 'utf-8').catch(() => '{}'));
      p.starred_songs = songs;
      p.syncedAt = new Date().toISOString();
      await fs.writeFile(pf, JSON.stringify(p, null, 2), 'utf-8');
      console.log(`   红心歌单: ✅ 已同步 ${songs.length} 首`);
    }
  } catch { console.log('   红心歌单: ⬜ 同步失败'); }
})();

server.listen(PORT, () => {
  const key = process.env.DEEPSEEK_API_KEY || process.env.ARK_API_KEY;
  const model = process.env.DEEPSEEK_MODEL || process.env.ARK_MODEL || 'default';
  console.log(`🎵 Voice Music Assistant running on http://localhost:${PORT}`);
  console.log(`   WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`   AI 模型:   ${key ? `✅ ${model}` : '⬜ 未配置（mock）'}`);
  console.log(`   网易云音乐: ✅ Web API`);
});

module.exports = { app, broadcast };
