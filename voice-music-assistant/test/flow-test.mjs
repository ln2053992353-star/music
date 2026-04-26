/**
 * 端到端流程测试
 *
 * 测试内容：
 * 1. POST /api/chat - 正常聊天（期望返回 say/play/reason/segue）
 * 2. POST /api/chat - 音乐意图（含"放"关键词）
 * 3. POST /api/chat - 异常输入（空字符串）
 * 4. GET  /api/next - 获取播放历史
 * 5. GET  /api/taste - 获取用户偏好
 * 6. GET  /api/tts  - TTS 合成
 * 7. 模型 JSON 解析鲁棒性测试
 *
 * 使用方式：
 * 1. 先启动服务：node src/index.js
 * 2. 再运行测试：node test/flow-test.mjs
 */

import http from 'http';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

const PORT = process.env.PORT || 3001;
const BASE_URL = `http://localhost:${PORT}`;

// ─── 测试工具 ────────────────────────────────────

let passed = 0;
let failed = 0;

function test(name, fn) {
  return Promise.resolve().then(fn).then(() => {
    console.log(`  ✅ ${name}`);
    passed++;
  }).catch(err => {
    console.log(`  ❌ ${name}: ${err.message}`);
    failed++;
  });
}

function assert(condition, msg) {
  if (!condition) throw new Error(msg || '断言失败');
}

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const options = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { 'Content-Type': 'application/json' }
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, data: data });
        }
      });
    });

    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

// ─── 测试用例 ────────────────────────────────────

async function runTests() {
  console.log('\n🔍 开始端到端测试\n');

  // 1. 正常聊天
  await test('POST /api/chat - 正常聊天输入', async () => {
    const res = await request('POST', '/api/chat', { input: '有点累' });
    assert(res.status === 200, `状态码应为 200，实际 ${res.status}`);
    assert(typeof res.data.say === 'string', 'say 应为字符串');
    assert(Array.isArray(res.data.play), 'play 应为数组');
    assert(typeof res.data.reason === 'string', 'reason 应为字符串');
    assert(typeof res.data.segue === 'string', 'segue 应为字符串');
    assert(res.data.say.length > 0, 'say 不应为空');
  });

  // 2. 音乐意图
  await test('POST /api/chat - 音乐意图（关键词"放"）', async () => {
    const res = await request('POST', '/api/chat', { input: '放点音乐' });
    assert(res.status === 200);
    assert(res.data.intent === 'music', `intent 应为 music，实际为 ${res.data.intent}`);
  });

  // 3. 异常输入
  await test('POST /api/chat - 空输入应返回 400', async () => {
    const res = await request('POST', '/api/chat', { input: '' });
    assert(res.status === 400, `空输入应 400，实际 ${res.status}`);
  });

  // 4. 异常输入 - 无 body
  await test('POST /api/chat - 无 body 应返回 400', async () => {
    const res = await request('POST', '/api/chat', {});
    assert(res.status === 400);
  });

  // 5. 播放历史
  await test('GET /api/next - 获取播放历史', async () => {
    const res = await request('GET', '/api/next');
    assert(res.status === 200);
    assert(typeof res.data.total === 'number', 'total 应为数字');
    assert(Array.isArray(res.data.recentPlays), 'recentPlays 应为数组');
  });

  // 6. 用户偏好
  await test('GET /api/taste - 获取用户偏好', async () => {
    const res = await request('GET', '/api/taste');
    assert(res.status === 200);
    assert(typeof res.data.taste === 'string', 'taste 应为字符串');
    assert(typeof res.data.playlists === 'object', 'playlists 应为对象');
  });

  // 7. TTS
  await test('GET /api/tts - TTS 合成', async () => {
    const url = new URL('/api/tts?text=你好', BASE_URL);
    const result = await new Promise((resolve, reject) => {
      http.get(url.href, (res) => {
        let data = [];
        res.on('data', chunk => data.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, buffer: Buffer.concat(data) }));
      }).on('error', reject);
    });
    assert(result.status === 200, `状态码应为 200，实际 ${result.status}`);
    assert(result.buffer.length > 40, '应返回 WAV 音频数据（至少 44 字节头）');
    // WAV header 以 "RIFF" 开头
    assert(result.buffer.slice(0, 4).toString() === 'RIFF', '应返回合法 WAV 文件');
  });

  // 8. 模型 JSON 解析鲁棒性
  await test('model.js - JSON 解析鲁棒性', async () => {
    const { parseModelOutput } = require('../src/model.js');

    // 测试正常 JSON
    const normal = parseModelOutput('{"say":"你好","play":[],"reason":"test","segue":"ok"}');
    assert(normal.say === '你好', '正常 JSON 解析失败');
    assert(Array.isArray(normal.play), 'play 应为数组');

    // 测试 markdown 包裹
    const markdown = parseModelOutput('```json\n{"say":"hi","play":[],"reason":"r","segue":"s"}\n```');
    assert(markdown.say === 'hi', 'markdown 包裹 JSON 解析失败');

    // 测试尾逗号
    const trailingComma = parseModelOutput('{"say":"hi","play":[],"reason":"r","segue":"s",}');
    assert(trailingComma.say === 'hi', '尾逗号 JSON 解析失败');

    // 测试空输入
    const empty = parseModelOutput('');
    assert(empty.say.length > 0, '空输入应返回兜底回复');
    assert(Array.isArray(empty.play), '空输入 play 应为空数组');

    // 测试完全乱输入
    const garbage = parseModelOutput('这不是 JSON 啊啊啊！！！');
    assert(garbage.say.length > 0, '乱输入应返回兜底回复');

    // 测试 null
    const nullInput = parseModelOutput(null);
    assert(nullInput.say.length > 0, 'null 输入应返回兜底回复');
  });

  // 9. 意图分流
  await test('router.js - 意图分流', async () => {
    const { route } = require('../src/router.js');

    assert(route('放首歌').intent === 'music', '"放" 应识别为 music');
    assert(route('听歌').intent === 'music', '"听" 应识别为 music');
    assert(route('明天提醒我开会').intent === 'task', '含"明天" 应识别为 task');
    assert(route('今天天气怎么样').intent === 'chat', '普通聊天应识别为 chat');
    assert(route('').intent === 'chat', '空输入应识别为 chat');
    assert(route(null).intent === 'chat', 'null 输入应识别为 chat');
  });

  // ─── 汇总 ──────────────────────────────────────
  console.log(`\n📊 测试结果：${passed} 通过，${failed} 失败，共 ${passed + failed} 项\n`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch(err => {
  console.error('测试运行失败:', err.message);
  process.exit(1);
});
