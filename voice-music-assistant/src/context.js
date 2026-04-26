/**
 * Prompt 上下文构建模块
 *
 * 每次请求组装完整上下文（7段式）：
 * 1. System Persona
 * 2. 用户长期偏好（taste + mood_rules）
 * 3. 用户日常作息（routines）
 * 4. 红心歌单（用户真实收藏的歌曲）
 * 5. 当前环境（时间 + 天气 + 日历）
 * 6. 最近聊天历史（滑动窗口，最多 6 轮）
 * 7. 用户当前输入
 *
 * Token 控制：
 * - taste/routines/mood_rules 固化，不随轮次增长
 * - 红心歌单由外部同步，不频繁变更
 * - 历史使用滑动窗口截断
 * - 超过 7 天的播放记录不包含
 */
const fs = require('fs/promises');
const path = require('path');

const PROMPTS_DIR = path.join(__dirname, '..', 'data', 'prompts');
const USER_DIR = path.join(__dirname, '..', 'data', 'user');
const MAX_HISTORY_TURNS = 6;

/**
 * 读取文件内容，失败返回空字符串
 */
async function readFileSafe(filePath) {
  try {
    return await fs.readFile(filePath, 'utf-8');
  } catch {
    return '';
  }
}

/**
 * 获取当前时间描述
 */
function getTimeDesc() {
  const now = new Date();
  const h = now.getHours();
  const m = now.getMinutes();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const timeOfDay =
    h < 6 ? '深夜' : h < 9 ? '早晨' : h < 12 ? '上午' : h < 14 ? '中午' :
    h < 18 ? '下午' : h < 21 ? '傍晚' : '晚上';
  return `${weekdays[now.getDay()]} ${timeOfDay} ${h}:${String(m).padStart(2, '0')}`;
}

/**
 * 从 history 中提取最近聊天文本（滑动窗口）
 */
function buildHistory(recentChats, maxTurns = MAX_HISTORY_TURNS) {
  const recent = recentChats.slice(-maxTurns);
  if (recent.length === 0) return '暂无历史记录';
  return recent.map(c => `${c.role}: ${c.content}`).join('\n');
}

/**
 * 构建完整 Prompt
 *
 * @param {Object} params
 * @param {string} params.input          - 用户输入
 * @param {Object} params.env            - 环境信息 { time, weather, calendar }
 * @param {Object} params.state          - 当前状态（含 history）
 * @returns {Promise<{ systemPrompt: string, userPrompt: string }>}
 */
async function build({ input, env, state }) {
  // 1. 加载 system persona
  const systemTemplate = await readFileSafe(path.join(PROMPTS_DIR, 'system.md'));

  // 2. 加载用户长期偏好 + 红心歌单
  const [taste, moodRules, routines, starredRaw] = await Promise.all([
    readFileSafe(path.join(USER_DIR, 'taste.md')),
    readFileSafe(path.join(USER_DIR, 'mood_rules.md')),
    readFileSafe(path.join(USER_DIR, 'routines.md')),
    readFileSafe(path.join(USER_DIR, 'starred.json'))
  ]);

  // 格式化红心歌单
  let starredSongs = '暂无红心歌单数据';
  try {
    const starred = JSON.parse(starredRaw);
    if (starred?.songs?.length > 0) {
      starredSongs = starred.songs.map(s =>
        `${s.title} - ${s.artist}`
      ).join('\n');
    }
  } catch {}

  // 3. 构建 system prompt
  const systemPrompt = systemTemplate
    .replace('{taste}', taste || '未知（逐步了解中）')
    .replace('{mood_rules}', moodRules || '暂无特别规则')
    .replace('{routines}', routines || '暂无特别作息')
    .replace('{starred_songs}', starredSongs)
    .replace('{time}', env?.time || getTimeDesc())
    .replace('{weather}', env?.weather || '未知')
    .replace('{calendar}', env?.calendar || '暂无日程')
    .replace('{history}', buildHistory(state?.history?.recentChats || []))
    .replace('{input}', input || '');

  // 4. 构建 user prompt
  const userPrompt = input || '（无输入，请求推荐音乐）';

  return { systemPrompt, userPrompt };
}

module.exports = { build };
