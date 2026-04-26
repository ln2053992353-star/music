/**
 * 日历/日程查询 API 模块（mock 实现）
 *
 * 真实场景可对接：
 * - Google Calendar API
 * - 飞书日历 API
 * - Outlook Calendar API
 *
 * 当前返回模拟日程
 */
/**
 * 获取今日日程
 * @returns {Promise<Array<{ time: string, title: string }>>}
 */
async function getTodayEvents() {
  const now = new Date();
  const hour = now.getHours();

  // 根据当前时间生成合理的模拟日程
  const events = [];

  if (hour <= 10) {
    events.push({ time: '09:00', title: '晨会' });
  }
  if (hour <= 12) {
    events.push({ time: '12:00', title: '午餐' });
  }
  if (hour <= 15) {
    events.push({ time: '14:00', title: '项目评审' });
  }
  if (hour <= 18) {
    events.push({ time: '18:00', title: '健身' });
  }

  // 明天的日程
  const tomorrowEvents = [
    { time: '10:00', title: '团队周会' }
  ];

  return {
    today: events,
    tomorrow: tomorrowEvents
  };
}

/**
 * 格式化日程为文本描述
 * @param {Array} events
 * @returns {string}
 */
function formatEvents(events) {
  if (!events || events.length === 0) return '暂无日程';
  return events.map(e => `${e.time} ${e.title}`).join('；');
}

module.exports = { getTodayEvents, formatEvents };
