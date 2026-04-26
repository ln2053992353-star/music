/**
 * Express RESTful 路由
 *
 * POST /api/chat    - 用户聊天输入，返回 say + play JSON
 * GET  /api/next    - 获取下一个推荐播放列表
 * GET  /api/taste   - 获取用户 taste 摘要
 * GET  /api/tts     - TTS 音频流
 */
const express = require('express');
const path = require('path');
const fs = require('fs/promises');
const router = express.Router();

const { route } = require('../router');
const { build } = require('../context');
const { call } = require('../model');
const tts = require('../tts');
const state = require('../state');
const weather = require('../apis/weather');
const calendar = require('../apis/calendar');

/**
 * POST /api/chat
 * 核心入口：接收用户输入 → 路由 → 构建上下文 → 模型调用 → 返回结果
 *
 * Request:  { input: string, env?: { time, weather, calendar } }
 * Response: { say, play, reason, segue }
 */
router.post('/chat', async (req, res) => {
  try {
    const { input, env: clientEnv } = req.body || {};

    if (!input || typeof input !== 'string') {
      return res.status(400).json({ error: '请输入有效文本' });
    }

    // 1. 意图分流
    const { intent } = route(input);
    console.log(`[chat] intent=${intent}, input="${input.slice(0, 30)}"`);

    // 2. 获取环境信息
    const [weatherInfo, calendarInfo] = await Promise.all([
      weather.getWeather(),
      calendar.getTodayEvents()
    ]);

    const env = {
      time: clientEnv?.time || '',
      weather: clientEnv?.weather || weatherInfo.description,
      calendar: clientEnv?.calendar ||
        calendar.formatEvents(calendarInfo.today) + '；明天：' +
        calendar.formatEvents(calendarInfo.tomorrow)
    };

    // 3. 获取当前状态
    const currentState = await state.get();

    // 4. 构建上下文
    const { systemPrompt, userPrompt } = await build({
      input,
      env,
      state: currentState
    });

    // 5. 调用模型
    const result = await call({ system: systemPrompt, user: userPrompt });

    // 6. 记录历史（记录用户输入和助手响应）
    await state.pushHistory('chat', { role: 'user', content: input });
    await state.pushHistory('chat', {
      role: 'assistant',
      content: JSON.stringify({ say: result.say, play: result.play })
    });

    // 7. 记录推荐到播放历史
    if (result.play && result.play.length > 0) {
      for (const item of result.play) {
        await state.pushHistory('play', {
          query: item.query,
          reason: item.reason
        });
      }
    }

    // 8. 返回结果
    res.json({
      intent,
      ...result
    });

  } catch (err) {
    console.error('[routes] /api/chat 错误:', err);
    res.status(500).json({
      say: '抱歉，我这边出了点小问题，稍后再试试吧。',
      play: [],
      reason: '服务端内部错误',
      segue: ''
    });
  }
});

/**
 * GET /api/next
 * 获取下一个推荐播放列表
 */
router.get('/next', async (req, res) => {
  try {
    const currentState = await state.get();
    const recentPlays = currentState.history.recentPlays.slice(-5);

    res.json({
      recentPlays,
      total: currentState.history.recentPlays.length
    });
  } catch (err) {
    console.error('[routes] /api/next 错误:', err);
    res.status(500).json({ error: '获取推荐失败' });
  }
});

/**
 * GET /api/music/search?q=关键词
 * 搜索歌曲
 */
router.get('/music/search', async (req, res) => {
  const q = req.query.q || '';
  if (!q) return res.status(400).json({ error: '缺少搜索关键词' });

  try {
    const music = require('../apis/music');
    const results = await music.search(q);
    res.json({ results });
  } catch (err) {
    console.error('[routes] 搜索失败:', err.message);
    res.status(500).json({ error: '搜索失败' });
  }
});

/**
 * GET /api/music/play?q=关键词
 * 搜索歌曲并获取播放链接（代理音频流）
 */
router.get('/music/play', async (req, res) => {
  const q = req.query.q || '';
  if (!q) return res.status(400).json({ error: '缺少查询关键词' });

  try {
    const music = require('../apis/music');
    const results = await music.search(q, 1);

    if (results.length === 0) {
      return res.status(404).json({ error: '未找到歌曲' });
    }

    const song = results[0];
    const playUrl = await music.getPlayUrl(song.id);

    if (playUrl) {
      // 返回歌曲信息和播放链接，前端直接播放
      res.json({ song, playUrl });
    } else {
      // 无播放链接 → 代理音频流
      res.json({ song, playUrl: `/api/music/proxy/${song.id}` });
    }
  } catch (err) {
    console.error('[routes] 获取播放链接失败:', err.message);
    res.status(500).json({ error: '播放失败' });
  }
});

/**
 * GET /api/music/proxy/:songId
 * 代理网易云音乐音频流（解决 CORS 问题）
 */
router.get('/music/proxy/:songId', async (req, res) => {
  const axios = require('axios');
  const { songId } = req.params;

  try {
    const music = require('../apis/music');
    const playUrl = await music.getPlayUrl(songId);

    if (!playUrl) {
      return res.status(404).send('无法获取音频源');
    }

    // 代理音频流
    const response = await axios({
      method: 'GET',
      url: playUrl,
      responseType: 'stream',
      timeout: 15000
    });

    // 转发响应头
    if (response.headers['content-type']) {
      res.set('Content-Type', response.headers['content-type']);
    }
    // 允许跨域
    res.set('Access-Control-Allow-Origin', '*');

    // 管道传输
    response.data.pipe(res);
  } catch (err) {
    console.error('[routes] 音频代理失败:', err.message);
    res.status(502).send('音频代理失败');
  }
});

/**
 * GET /api/music/starred
 * 获取红心歌单并同步到本地
 */
router.get('/music/starred', async (req, res) => {
  try {
    const music = require('../apis/music');
    const songs = await music.getStarredSongs(100);

    // 同步到本地文件
    const starredPath = path.join(__dirname, '..', '..', 'data', 'user', 'starred.json');
    await fs.writeFile(starredPath, JSON.stringify({ songs, syncedAt: new Date().toISOString() }, null, 2));

    console.log(`[routes] 红心歌单同步完成：${songs.length} 首`);
    res.json({ count: songs.length, songs });
  } catch (err) {
    console.error('[routes] 获取红心歌单失败:', err.message);
    res.status(500).json({ error: '同步失败', songs: [] });
  }
});

/**
 * GET /api/taste
 * 获取用户 taste 摘要
router.get('/taste', async (req, res) => {
  try {
    const tastePath = path.join(__dirname, '..', '..', 'data', 'user', 'taste.md');
    const playlistsPath = path.join(__dirname, '..', '..', 'data', 'user', 'playlists.json');

    const [tasteRaw, playlistsRaw] = await Promise.all([
      fs.readFile(tastePath, 'utf-8').catch(() => '暂无偏好数据'),
      fs.readFile(playlistsPath, 'utf-8').catch(() => '{}')
    ]);

    res.json({
      taste: tasteRaw,
      playlists: JSON.parse(playlistsRaw)
    });
  } catch (err) {
    console.error('[routes] /api/taste 错误:', err);
    res.status(500).json({ error: '获取偏好失败' });
  }
});

/**
 * GET /api/tts
 * TTS 音频代理（mock 返回文本）
 * 真实场景：调用 TTS 服务生成音频文件，返回流
 */
router.get('/tts', async (req, res) => {
  const text = req.query.text || '';
  if (!text) return res.status(400).json({ error: '缺少 text 参数' });

  try {
    // mock TTS - 直接返回合成的音频 base64 或重定向
    // 真实场景：调用 Edge TTS / Azure TTS 生成音频文件
    const audioBuffer = await tts.synthesize(text);
    res.set('Content-Type', 'audio/wav');
    res.send(audioBuffer);
  } catch (err) {
    console.error('[routes] /api/tts 错误:', err);
    res.status(500).json({ error: 'TTS 合成失败' });
  }
});

module.exports = router;
