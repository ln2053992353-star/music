/**
 * 天气查询 API 模块（mock 实现）
 *
 * 真实场景可对接：
 * - OpenWeatherMap API
 * - 和风天气 API
 *
 * 当前根据当前时间、季节返回模拟数据
 */
const SEASONS = ['冬', '冬', '春', '春', '春', '夏', '夏', '夏', '秋', '秋', '秋', '冬'];
const WEATHER_POOL = ['晴', '多云', '阴', '小雨', '晴'];

/**
 * 获取当前天气
 * @param {string} city - 城市名（可选）
 * @returns {Promise<{ temperature: number, condition: string, city: string }>}
 */
async function getWeather(city = '当前城市') {
  const now = new Date();
  const month = now.getMonth();
  const hour = now.getHours();

  // 模拟温度（季节差异）
  const baseTemp = [5, 8, 15, 20, 25, 30, 33, 32, 27, 20, 12, 7][month] || 20;
  const variance = Math.floor(Math.random() * 6) - 3;

  // 晚上温度低一些
  const hourAdjust = (hour >= 22 || hour <= 5) ? -4 : 0;

  // 模拟天气状况（带随机性）
  const condition = WEATHER_POOL[Math.floor(Math.random() * WEATHER_POOL.length)];

  return {
    city,
    temperature: baseTemp + variance + hourAdjust,
    condition,
    humidity: Math.floor(Math.random() * 40) + 40,
    description: `${condition} ${baseTemp + variance + hourAdjust}°C`
  };
}

module.exports = { getWeather };
