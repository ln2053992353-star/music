/**
 * 意图分流模块
 *
 * 根据用户输入判断意图类型：
 * - music: 用户想听音乐（含"放/听/播/歌/音乐"等关键词）
 * - task:  用户想设定时任务（含"提醒/定时/每天/每"等关键词）
 * - chat:  默认聊天（但仍可能推荐音乐）
 */
const MUSIC_KEYWORDS = ['放', '听', '播', '歌', '音乐', '唱', '播放', '来一首', '推荐'];
const TASK_KEYWORDS = ['提醒', '定时', '每天', '每周', '每', '明天', '日程'];

/**
 * 分流用户输入
 * @param {string} input - 用户输入文本
 * @returns {{ intent: 'chat'|'music'|'task', input: string }}
 */
function route(input) {
  if (!input || typeof input !== 'string') {
    return { intent: 'chat', input: '' };
  }

  const text = input.trim();

  // 音乐意图优先（显式要求）
  if (MUSIC_KEYWORDS.some(kw => text.includes(kw))) {
    return { intent: 'music', input: text };
  }

  // 定时任务
  if (TASK_KEYWORDS.some(kw => text.includes(kw))) {
    return { intent: 'task', input: text };
  }

  // 默认聊天
  return { intent: 'chat', input: text };
}

module.exports = { route };
