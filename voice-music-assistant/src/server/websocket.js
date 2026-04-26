/**
 * WebSocket 服务模块
 *
 * 职责：
 * 1. 接收客户端 WebSocket 连接
 * 2. 处理客户端发送的消息（聊天、播放控制）
 * 3. 广播 TTS 音频 + 播放指令到客户端
 *
 * 消息格式（服务端 → 客户端）：
 * { type: 'chat', say, play, reason, segue }
 * { type: 'tts', text, audioUrl }
 * { type: 'play', query, songs }
 */
const { WebSocketServer } = require('ws');

let wss = null;

/**
 * 设置 WebSocket 服务
 * @param {http.Server} server
 */
function setupWebSocket(server) {
  wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    console.log('[ws] 客户端已连接');

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        console.log('[ws] 收到:', msg.type || 'chat', msg.input?.slice(0, 20) || '');

        // 处理 ping
        if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
          return;
        }

        // chat 消息 → 导入 routes 处理
        if (msg.type === 'chat' || !msg.type) {
          // 注意：这里直接复用处理逻辑
          // 实际项目中可抽离共享逻辑到 service 层
          const { route } = require('../router');
          const { build } = require('../context');
          const { call } = require('../model');
          const state = require('../state');
          const weather = require('../apis/weather');
          const calendar = require('../apis/calendar');

          const { input, env: clientEnv } = msg;
          if (!input) return;

          const { intent } = route(input);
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

          const currentState = await state.get();
          const { systemPrompt, userPrompt } = await build({ input, env, state: currentState });
          const result = await call({ system: systemPrompt, user: userPrompt });

          await state.pushHistory('chat', { role: 'user', content: input });
          await state.pushHistory('chat', {
            role: 'assistant',
            content: JSON.stringify({ say: result.say, play: result.play })
          });

          if (result.play?.length > 0) {
            for (const item of result.play) {
              await state.pushHistory('play', { query: item.query, reason: item.reason });
            }
          }

          // 发送完整结果
          ws.send(JSON.stringify({
            type: 'chat',
            intent,
            ...result
          }));
        }

      } catch (err) {
        console.error('[ws] 处理消息错误:', err.message);
        ws.send(JSON.stringify({
          type: 'error',
          message: '处理失败，请重试'
        }));
      }
    });

    ws.on('close', () => {
      console.log('[ws] 客户端断开');
    });

    // 发送欢迎消息
    ws.send(JSON.stringify({
      type: 'connected',
      message: '已连接到 Voice Music Assistant'
    }));
  });

  console.log('[ws] WebSocket 服务已启动');
}

/**
 * 广播消息到所有连接的客户端
 * @param {Object} data
 */
function broadcast(data) {
  if (!wss) return;
  const msg = JSON.stringify(data);
  wss.clients.forEach(client => {
    if (client.readyState === 1) { // WebSocket.OPEN
      client.send(msg);
    }
  });
}

module.exports = { setupWebSocket, broadcast };
