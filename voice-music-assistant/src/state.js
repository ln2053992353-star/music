/**
 * 状态管理模块（替代数据库）
 *
 * 设计要点：
 * - 使用 Promise 链式锁防止并发读写冲突（race condition）
 * - 写入采用 write-tmp + rename 原子模式，防止写半截崩溃
 * - 内存缓存高频读取，无需每次都读磁盘
 * - 所有公开方法都是 async，确保操作有序
 */
const fs = require('fs/promises');
const path = require('path');

const STATE_PATH = path.join(__dirname, '..', 'data', 'state', 'state.json');

const DEFAULT_STATE = {
  user: {
    currentMood: null,
    currentActivity: null
  },
  history: {
    recentPlays: [],   // { query, reason, timestamp }
    recentChats: []    // { role, content, timestamp }
  },
  schedules: []         // { id, cron, action, active }
};

class StateManager {
  #lock = Promise.resolve();   // Promise 链式锁，FIFO 排队
  #data = null;                // 内存副本
  #maxHistory = 50;           // 历史保留上限

  /**
   * 获取状态（走内存缓存）
   */
  async get() {
    if (!this.#data) {
      await this.#load();
    }
    return this.#data;
  }

  /**
   * 原子更新状态
   * @param {Function} fn - (data) => { ...修改 data ... }
   */
  async update(fn) {
    const release = await this.#acquire();
    try {
      await this.#load();       // 读最新值
      fn(this.#data);           // 原地修改
      await this.#save();       // 原子写入
    } finally {
      release();
    }
  }

  /**
   * 快捷方法：追加历史记录
   * @param {'chat'|'play'} type
   * @param {Object} entry
   */
  async pushHistory(type, entry) {
    await this.update(data => {
      const key = type === 'play' ? 'recentPlays' : 'recentChats';
      data.history[key].push({
        ...entry,
        timestamp: new Date().toISOString()
      });
      // 超出上限时裁剪一半
      if (data.history[key].length > this.#maxHistory) {
        data.history[key] = data.history[key].slice(-this.#maxHistory / 2);
      }
    });
  }

  // ─── 私有方法 ────────────────────────────────────

  /** Promise 链式锁：排队执行写操作 */
  async #acquire() {
    let release;
    const prev = this.#lock;
    this.#lock = new Promise(resolve => { release = resolve; });
    await prev;
    return release;
  }

  /** 从磁盘加载，并缓存到内存 */
  async #load() {
    try {
      const raw = await fs.readFile(STATE_PATH, 'utf-8');
      this.#data = JSON.parse(raw);
    } catch {
      this.#data = JSON.parse(JSON.stringify(DEFAULT_STATE));
      await this.#save();
    }
  }

  /** 原子写入：write-tmp → rename */
  async #save() {
    const tmp = STATE_PATH + '.tmp';
    await fs.writeFile(tmp, JSON.stringify(this.#data, null, 2), 'utf-8');
    await fs.rename(tmp, STATE_PATH);
  }
}

module.exports = new StateManager();
