/**
 * 定时任务调度器模块
 *
 * 职责：
 * 1. 根据用户 routines.md 中定义的时间节点
 * 2. 在特定时间点触发主动问候或音乐推荐
 * 3. 使用 setInterval 每分钟检查一次
 *
 * 扩展接入：
 * - 可以换用 node-cron 做更精确的 cron 调度
 * - 可以通过 WebSocket 广播推送给前端
 */
const fs = require('fs/promises');
const path = require('path');
const state = require('./state');
const { broadcast } = require('./server/websocket');

const ROUTINES_PATH = path.join(__dirname, '..', 'data', 'user', 'routines.md');

let intervalId = null;
let lastCheckedMinute = -1;

/**
 * 初始化调度器
 */
function init() {
  // 每分钟检查一次
  intervalId = setInterval(() => {
    checkRoutines();
  }, 60 * 1000); // 1分钟

  console.log('[scheduler] 定时调度器已启动');
}

/**
 * 停止调度器
 */
function stop() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
}

/**
 * 检查是否需要触发定时任务
 */
async function checkRoutines() {
  try {
    const now = new Date();
    const currentMinute = now.getHours() * 60 + now.getMinutes();

    // 防止同一分钟重复触发
    if (currentMinute === lastCheckedMinute) return;
    lastCheckedMinute = currentMinute;

    // 读取 routines 中定义的主动触发时间
    const routines = await fs.readFile(ROUTINES_PATH, 'utf-8').catch(() => '');

    // 解析 routine 时间定义（如：08:00 起床、22:00 睡觉）
    const timePattern = /(\d{1,2}):(\d{2})\s+/g;
    let match;
    while ((match = timePattern.exec(routines)) !== null) {
      const routineMinute = parseInt(match[1]) * 60 + parseInt(match[2]);

      // 在当前分钟触发（±1 分钟窗口）
      if (Math.abs(currentMinute - routineMinute) <= 1) {
        const context = routines.slice(Math.max(0, match.index - 10), match.index + 20).trim();

        // 通过 WebSocket 广播主动推荐
        broadcast({
          type: 'routine_tip',
          message: `到时间了：${context}`,
          time: `${match[1]}:${match[2]}`
        });
      }
    }
  } catch (err) {
    // 静默处理，不中断主流程
  }
}

module.exports = { init, stop, checkRoutines };
