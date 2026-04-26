/**
 * 入口文件 - Express + WebSocket 服务器
 *
 * 启动流程：
 * 1. 加载环境变量
 * 2. 初始化状态管理
 * 3. 创建 Express 实例，挂载中间件 + 路由
 * 4. 启动 WebSocket 服务
 * 5. 初始化定时任务调度器
 */
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');

const state = require('./state');
const routes = require('./server/routes');
const { setupWebSocket } = require('./server/websocket');
const scheduler = require('./scheduler');

const PORT = process.env.PORT || 3000;
const app = express();

// ─── 中间件 ─────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// 静态文件（前端）
app.use(express.static(path.join(__dirname, '..', 'public')));

// ─── 路由 ──────────────────────────────────────────
app.use('/api', routes);

// ─── 服务器启动 ────────────────────────────────────
const server = http.createServer(app);

// WebSocket
setupWebSocket(server);

// 定时任务
scheduler.init();

// ─── 启动后同步红心歌单 ────────────────────────────
async function syncStarredOnStartup() {
  try {
    const music = require('./apis/music');
    const fs = require('fs/promises');
    const songs = await music.getStarredSongs(100);
    if (songs.length > 0) {
      const starredPath = path.join(__dirname, '..', 'data', 'user', 'starred.json');
      await fs.writeFile(starredPath, JSON.stringify({ songs, syncedAt: new Date().toISOString() }, null, 2));
      console.log(`   红心歌单:   ✅ 已同步 ${songs.length} 首`);
    } else {
      console.log(`   红心歌单:   ⬜ 暂无数据（可访问 /api/music/starred 手动同步）`);
    }
  } catch {
    console.log(`   红心歌单:   ⬜ 同步失败，可访问 /api/music/starred 手动同步`);
  }
}

server.listen(PORT, async () => {
  const modelKey = process.env.DEEPSEEK_API_KEY || process.env.ARK_API_KEY;
  const modelName = process.env.DEEPSEEK_MODEL || process.env.ARK_MODEL || 'default';

  console.log(`🎵 Voice Music Assistant running on http://localhost:${PORT}`);
  console.log(`   WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`   AI 模型:   ${modelKey ? `✅ ${modelName}` : '⬜ 未配置（mock 模式）'}`);
  console.log(`   网易云音乐: ✅ Web API（无需认证）`);

  await syncStarredOnStartup();
});
