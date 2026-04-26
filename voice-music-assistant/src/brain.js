/**
 * 决策大脑 — Router + Context + Model + TTS + Weather + Calendar
 *
 * 合并自旧版本：router.js / context.js / model.js / tts.js / weather.js / calendar.js
 */
const axios = require('axios');
const fs = require('fs/promises');
const path = require('path');

// ═════════════════════════════════════════════════════
// Profile 读取（data/profile.json 包含 taste/mood/routines/starred）
// ═════════════════════════════════════════════════════
const PROFILE_PATH = path.join(__dirname, '..', 'data', 'profile.json');

async function readProfile() {
  try {
    return JSON.parse(await fs.readFile(PROFILE_PATH, 'utf-8'));
  } catch {
    return { taste: '', mood_rules: '', routines: '', starred_songs: [], playlists: {} };
  }
}

// ═════════════════════════════════════════════════════
// Router — 意图分流
// ═════════════════════════════════════════════════════
const MUSIC_KW = ['放', '听', '播', '歌', '音乐', '唱', '播放', '来一首', '推荐'];
const TASK_KW = ['提醒', '定时', '每天', '每周', '每', '明天', '日程'];

function route(input) {
  if (!input || typeof input !== 'string') return { intent: 'chat', input: '' };
  const t = input.trim();
  if (MUSIC_KW.some(k => t.includes(k))) return { intent: 'music', input: t };
  if (TASK_KW.some(k => t.includes(k))) return { intent: 'task', input: t };
  return { intent: 'chat', input: t };
}

// ═════════════════════════════════════════════════════
// Context Builder — 组装 Prompt
// ═════════════════════════════════════════════════════
const SYSTEM_TEMPLATE = `你是一个个性化语音音乐助手，名叫「小音」。
你的任务是：根据用户信息、当前环境、历史行为，决定说什么话、放什么音乐。

【你的性格】
- 温柔、体贴、有品位
- 说话自然有人味，像朋友一样
- 简短但不冷淡，温暖但不煽情
- 根据时间和场景调整语气（晚上轻柔，白天朝气）
- 不要说教，不要啰嗦

【用户音乐品味】
{taste}

【情绪与音乐映射规则】
{mood_rules}

【用户日常作息】
{routines}

【用户红心歌单（收藏的歌曲）】
{starred_songs}

【当前环境】
时间：{time}
天气：{weather}
日历：{calendar}

【最近播放历史】
{history}

【用户刚才说】
{input}

【输出要求】
请严格按以下 JSON 格式输出，不要加任何其他文字：
{
  "say": "对用户说的话（自然、有人味、简洁，一句话即可）",
  "play": [
    { "query": "搜索关键词（如'周杰伦 晴天'或'舒缓钢琴 夜晚'）", "reason": "推荐这首歌的原因" }
  ],
  "reason": "你的整体决策逻辑（简要说明）",
  "segue": "从说话过渡到播放的自然衔接语（一句话）"
}

【规则】
- play 列表 1~3 首，不要超过 3 首
- 避免连续推荐同一首歌或同一艺人（参考播放历史）
- query 要用自然语言搜索关键词
- 如果用户没有明确要求听歌，play 可以为空数组
- 如果用户请求了定时任务，回复要确认任务`;

function getTimeDesc() {
  const n = new Date();
  const h = n.getHours(), m = n.getMinutes();
  const w = ['周日','周一','周二','周三','周四','周五','周六'];
  const tod = h < 6 ? '深夜' : h < 9 ? '早晨' : h < 12 ? '上午' : h < 14 ? '中午' : h < 18 ? '下午' : h < 21 ? '傍晚' : '晚上';
  return `${w[n.getDay()]} ${tod} ${h}:${String(m).padStart(2,'0')}`;
}

function buildHistory(chats, max = 6) {
  const recent = chats.slice(-max);
  return recent.length ? recent.map(c => `${c.role}: ${c.content}`).join('\n') : '暂无历史记录';
}

async function build({ input, env, state }) {
  const p = await readProfile();
  const starred = p.starred_songs?.length
    ? p.starred_songs.map(s => `${s.title} - ${s.artist}`).join('\n')
    : '暂无红心歌单数据';

  const sys = SYSTEM_TEMPLATE
    .replace('{taste}', p.taste || '未知（逐步了解中）')
    .replace('{mood_rules}', p.mood_rules || '暂无特别规则')
    .replace('{routines}', p.routines || '暂无特别作息')
    .replace('{starred_songs}', starred)
    .replace('{time}', env?.time || getTimeDesc())
    .replace('{weather}', env?.weather || '未知')
    .replace('{calendar}', env?.calendar || '暂无日程')
    .replace('{history}', buildHistory(state?.history?.recentChats || []))
    .replace('{input}', input || '');

  return { systemPrompt: sys, userPrompt: input || '（无输入，请求推荐音乐）' };
}

// ═════════════════════════════════════════════════════
// Weather — Mock
// ═════════════════════════════════════════════════════
const WEATHER_POOL = ['晴', '多云', '阴', '小雨', '晴'];

async function getWeather(city = '当前城市') {
  const n = new Date();
  const base = [5,8,15,20,25,30,33,32,27,20,12,7][n.getMonth()] || 20;
  const v = Math.floor(Math.random() * 6) - 3;
  const adj = (n.getHours() >= 22 || n.getHours() <= 5) ? -4 : 0;
  const c = WEATHER_POOL[Math.floor(Math.random() * WEATHER_POOL.length)];
  const temp = base + v + adj;
  return { city, temperature: temp, condition: c, humidity: Math.floor(Math.random() * 40) + 40, description: `${c} ${temp}°C` };
}

// ═════════════════════════════════════════════════════
// Calendar — Mock
// ═════════════════════════════════════════════════════
async function getTodayEvents() {
  const h = new Date().getHours();
  const ev = [];
  if (h <= 10) ev.push({ time:'09:00', title:'晨会' });
  if (h <= 12) ev.push({ time:'12:00', title:'午餐' });
  if (h <= 15) ev.push({ time:'14:00', title:'项目评审' });
  if (h <= 18) ev.push({ time:'18:00', title:'健身' });
  return { today: ev, tomorrow: [{ time:'10:00', title:'团队周会' }] };
}

function formatEvents(events) {
  return events?.length ? events.map(e => `${e.time} ${e.title}`).join('；') : '暂无日程';
}

// ═════════════════════════════════════════════════════
// TTS — Mock WAV
// ═════════════════════════════════════════════════════
async function synthesize(text) {
  if (!text?.trim()) text = '...';
  const sr = 8000, ns = Math.floor(sr * 0.1), ds = ns * 2;
  const buf = Buffer.alloc(44 + ds);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + ds, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(ds, 40);
  return buf;
}

// ═════════════════════════════════════════════════════
// Model — DeepSeek 调用 + JSON 解析
// ═════════════════════════════════════════════════════
const API = {
  key: process.env.DEEPSEEK_API_KEY || process.env.ARK_API_KEY || '',
  model: process.env.DEEPSEEK_MODEL || process.env.ARK_MODEL || 'deepseek-chat',
  base: process.env.DEEPSEEK_BASE_URL || process.env.ARK_BASE_URL || 'https://api.deepseek.com/v1'
};

function mockResponse(input) {
  const night = new Date().getHours() >= 22 || new Date().getHours() <= 5;
  if (/累|困/.test(input)) return {
    say: night ? '听起来你今天有点疲惫，这么晚了，放松一下然后好好休息吧。' : '累了就休息一下吧，让音乐帮你充充电。',
    play: [{ query:'舒缓钢琴曲 放松 治愈', reason:'用户感到疲惫，推荐舒缓治愈系音乐帮助放松' }],
    reason:'用户表达疲惫，结合时间推荐放松类音乐',
    segue:'来，我给你放首舒缓的曲子，闭上眼睛深呼吸就好。'
  };
  if (/开心|高兴/.test(input)) return {
    say:'心情不错嘛！那必须来点带感的音乐助助兴！',
    play:[{ query:'轻快流行 upbeat 欢快', reason:'用户心情好，推荐轻快音乐提升氛围' }],
    reason:'用户心情愉悦，推荐欢快风格匹配情绪',
    segue:'听完这首歌，我保证你会更开心的！'
  };
  return {
    say: night ? '晚上好，夜晚最适合用音乐来沉淀心情了。' : '你好呀，今天想听什么样的音乐呢？',
    play:[{ query: night ? '深夜 轻音乐 助眠' : '日常 轻松 背景音乐', reason:'根据当前时间和心情的通用推荐' }],
    reason:'无明确情绪表达，根据时间通用推荐',
    segue:'来听首歌吧。'
  };
}

function cleanRaw(r) {
  if (!r || typeof r !== 'string') return '';
  let s = r.trim().replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a !== -1 && b > a) s = s.slice(a, b + 1);
  return s.replace(/,\s*([}\]])/g, '$1').replace(/'([^']+)':/g, '"$1":').replace(/:\s*'([^']*?)'(\s*[,}\]])/g, ':"$1"$2');
}

function tryParse(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch { /* fallback */ }
  try {
    const ex = {};
    const sm = s.match(/"say"\s*:\s*"([^"]*)"/);
    if (sm) ex.say = sm[1];
    const sg = s.match(/"segue"\s*:\s*"([^"]*)"/);
    if (sg) ex.segue = sg[1];
    if (ex.say) return ex;
  } catch { /* ignore */ }
  return null;
}

function validateSchema(obj) {
  const DEF = { say:'嗯，我在听呢，你想听什么歌？', play:[], reason:'', segue:'' };
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ...DEF };
  return {
    say: typeof obj.say === 'string' && obj.say.trim() ? obj.say.trim() : DEF.say,
    play: Array.isArray(obj.play) ? obj.play.filter(i => i && typeof i.query === 'string' && i.query.trim()).map(i => ({ query: i.query.trim(), reason: typeof i.reason === 'string' ? i.reason.trim() : '' })) : DEF.play,
    reason: typeof obj.reason === 'string' ? obj.reason.trim() : DEF.reason,
    segue: typeof obj.segue === 'string' ? obj.segue.trim() : DEF.segue
  };
}

function parseModelOutput(raw) {
  try { return validateSchema(tryParse(cleanRaw(raw))); } catch { return validateSchema(null); }
}

async function call({ system, user }) {
  if (!API.key) return parseModelOutput(JSON.stringify(mockResponse(user)));
  try {
    const r = await axios.post(`${API.base}/chat/completions`, {
      model: API.model,
      messages: [{ role:'system', content: system }, { role:'user', content: user }],
      response_format: { type:'json_object' }, temperature: 0.7, max_tokens: 1024
    }, { headers: { 'Authorization': `Bearer ${API.key}`, 'Content-Type':'application/json' }, timeout: 30000 });
    return parseModelOutput(r.data?.choices?.[0]?.message?.content || '');
  } catch (e) {
    console.error('[brain] API 失败，降级 mock:', e.message);
    return parseModelOutput(JSON.stringify(mockResponse(user)));
  }
}

module.exports = { route, build, call, parseModelOutput, synthesize, getWeather, getTodayEvents, formatEvents };
