/**
 * 模型调用与 JSON 解析模块
 *
 * 职责：
 * 1. 默认调用 DeepSeek API（支持 DEEPSEEK_* 或 ARK_* 两种 env 约定）
 * 2. 无 Key 时自动 fallback 到 mock 模式
 * 3. 鲁棒 JSON 解析（3 层策略），永不抛异常
 *
 * 支持两种环境变量命名方式（按优先级）：
 *   DEEPSEEK_API_KEY / DEEPSEEK_MODEL / DEEPSEEK_BASE_URL
 *   ARK_API_KEY     / ARK_MODEL     / ARK_BASE_URL
 *
 * JSON 解析三层策略：
 * Layer 1 — cleanRawOutput：清洗 markdown 包裹、修复尾逗号
 * Layer 2 — tryParse：安全尝试解析
 * Layer 3 — validateSchema：校验字段 + 默认值填充
 */
const axios = require('axios');

// ─── API 配置（支持 DEEPSEEK_* 和 ARK_* 两种 env 名称） ──
const DEEPSEEK_CONFIG = {
  apiKey: process.env.DEEPSEEK_API_KEY || process.env.ARK_API_KEY || '',
  model: process.env.DEEPSEEK_MODEL || process.env.ARK_MODEL || 'deepseek-chat',
  baseURL: process.env.DEEPSEEK_BASE_URL || process.env.ARK_BASE_URL || 'https://api.deepseek.com/v1'
};

// ─── Mock 响应（无 API Key 时使用） ──────────────
function mockResponse(input) {
  // 根据输入关键词生成不同回复
  const hour = new Date().getHours();
  const isNight = hour >= 22 || hour <= 5;

  if (input.includes('累') || input.includes('累') || input.includes('困')) {
    return {
      say: isNight
        ? '听起来你今天有点疲惫，这么晚了，放松一下然后好好休息吧。'
        : '累了就休息一下吧，让音乐帮你充充电。',
      play: [{
        query: '舒缓钢琴曲 放松 治愈',
        reason: '用户感到疲惫，推荐舒缓治愈系音乐帮助放松'
      }],
      reason: '用户表达疲惫，结合时间推荐放松类音乐',
      segue: '来，我给你放首舒缓的曲子，闭上眼睛深呼吸就好。'
    };
  }

  if (input.includes('开心') || input.includes('高兴')) {
    return {
      say: '心情不错嘛！那必须来点带感的音乐助助兴！',
      play: [{
        query: '轻快流行  upbeat 欢快',
        reason: '用户心情好，推荐轻快音乐提升氛围'
      }],
      reason: '用户心情愉悦，推荐欢快风格匹配情绪',
      segue: '听完这首歌，我保证你会更开心的！'
    };
  }

  // 默认推荐
  return {
    say: isNight
      ? '晚上好，夜晚最适合用音乐来沉淀心情了。'
      : '你好呀，今天想听什么样的音乐呢？',
    play: [{
      query: isNight ? '深夜 轻音乐 助眠' : '日常 轻松 背景音乐',
      reason: '根据当前时间和心情的通用推荐'
    }],
    reason: '无明确情绪表达，根据时间通用推荐',
    segue: '来听首歌吧。'
  };
}

// ─── JSON 解析三层策略 ────────────────────────────

/**
 * Layer 1: 清洗原始输出
 * - 去除 ```json ... ``` 或 ``` ... ``` 包裹
 * - 去除代码块前后的多余文本
 * - 修复尾逗号
 */
function cleanRawOutput(raw) {
  if (!raw || typeof raw !== 'string') return '';

  let cleaned = raw.trim();

  // 去除 markdown 代码块标记（含语言标注）
  cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, '');
  cleaned = cleaned.replace(/\n?```\s*$/i, '');

  // 如果有多余的前后文本（尝试找到第一个 { 和最后一个 }）
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.slice(firstBrace, lastBrace + 1);
  }

  // 修复尾逗号（在 } 或 ] 前的逗号）
  cleaned = cleaned.replace(/,\s*([}\]])/g, '$1');

  // 修复单引号代替双引号（仅当这样能产生合法 JSON 时）
  // 将属性名的单引号转为双引号
  cleaned = cleaned.replace(/'([^']+)':/g, '"$1":');
  // 将字符串值的单引号转为双引号（谨慎）
  cleaned = cleaned.replace(/:\s*'([^']*?)'(\s*[,}\]])/g, ':"$1"$2');

  return cleaned;
}

/**
 * Layer 2: 尝试多种方式解析
 * 返回解析后的对象或 null
 */
function tryParse(cleaned) {
  if (!cleaned) return null;

  // 方式 1: 标准 JSON.parse
  try {
    return JSON.parse(cleaned);
  } catch { /* 继续尝试下一种 */ }

  // 方式 2: 尝试提取各级字段（兜底用 eval 已被弃用）
  // 改用正则提取顶级字段
  try {
    const extract = {};
    const sayMatch = cleaned.match(/"say"\s*:\s*"([^"]*)"/);
    if (sayMatch) extract.say = sayMatch[1];

    const segueMatch = cleaned.match(/"segue"\s*:\s*"([^"]*)"/);
    if (segueMatch) extract.segue = segueMatch[1];

    const reasonMatch = cleaned.match(/"reason"\s*:\s*"([^"]*)"/);
    if (reasonMatch) extract.reason = reasonMatch[1];

    // 如果至少提取到 say，就算部分成功
    if (extract.say) return extract;
  } catch { /* 完全放弃 */ }

  return null;
}

/**
 * Layer 3: Schema 校验 + 默认值填充
 * 确保返回的对象始终包含合法字段
 */
function validateSchema(obj) {
  const DEFAULT = {
    say: '嗯，我在听呢，你想听什么歌？',
    play: [],
    reason: '',
    segue: ''
  };

  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ...DEFAULT };
  }

  return {
    say: typeof obj.say === 'string' && obj.say.trim()
      ? obj.say.trim() : DEFAULT.say,
    play: Array.isArray(obj.play)
      ? obj.play.filter(item =>
          item && typeof item === 'object' &&
          typeof item.query === 'string' && item.query.trim()
        ).map(item => ({
          query: item.query.trim(),
          reason: typeof item.reason === 'string' ? item.reason.trim() : ''
        }))
      : DEFAULT.play,
    reason: typeof obj.reason === 'string' ? obj.reason.trim() : DEFAULT.reason,
    segue: typeof obj.segue === 'string' ? obj.segue.trim() : DEFAULT.segue
  };
}

/**
 * 入口：解析模型输出（永不抛异常）
 * @param {string} raw - 模型原始输出
 * @returns {{ say: string, play: Array, reason: string, segue: string }}
 */
function parseModelOutput(raw) {
  try {
    const cleaned = cleanRawOutput(raw);
    const parsed = tryParse(cleaned);
    return validateSchema(parsed);
  } catch {
    return validateSchema(null);
  }
}

// ─── 模型调用 ─────────────────────────────────────

/**
 * 调用模型
 * @param {Object} params
 * @param {string} params.system - system prompt
 * @param {string} params.user - user message
 * @returns {Promise<{ say: string, play: Array, reason: string, segue: string }>}
 */
async function call({ system, user }) {
  // Mock 模式：无 API Key 或显式 mock
  if (!DEEPSEEK_CONFIG.apiKey) {
    const mockRaw = JSON.stringify(mockResponse(user));
    return parseModelOutput(mockRaw);
  }

  try {
    const response = await axios.post(
      `${DEEPSEEK_CONFIG.baseURL}/chat/completions`,
      {
        model: DEEPSEEK_CONFIG.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        response_format: { type: 'json_object' },
        temperature: 0.7,
        max_tokens: 1024
      },
      {
        headers: {
          'Authorization': `Bearer ${DEEPSEEK_CONFIG.apiKey}`,
          'Content-Type': 'application/json'
        },
        timeout: 30000
      }
    );

    const raw = response.data?.choices?.[0]?.message?.content || '';
    return parseModelOutput(raw);

  } catch (err) {
    console.error('[model.js] API 调用失败，降级到 mock 模式:', err.message);
    const mockRaw = JSON.stringify(mockResponse(user));
    return parseModelOutput(mockRaw);
  }
}

module.exports = { call, parseModelOutput };
