/**
 * 音乐 API 模块（网易云音乐 Web API + mock fallback）
 *
 * 数据来源优先级：
 * 1. 网易云音乐 Web API（无需认证，用于搜索、歌单等）
 * 2. Mock 数据（无网或 API 不可用时）
 *
 * Web API 地址：https://music.163.com/api/...
 */
const axios = require('axios');

// ─── 配置 ─────────────────────────────────────────
const CONFIG = {
  webApiBase: 'https://music.163.com'
};

// 用户红心歌单 Playlist ID
const STARRED_PLAYLIST_ID = '780635668';

// ─── Mock 数据 ────────────────────────────────────
const MOCK_SONGS = [
  { id: 's001', title: '致爱丽丝', artist: '贝多芬', genre: '古典' },
  { id: 's002', title: 'River Flows In You', artist: 'Yiruma', genre: '钢琴' },
  { id: 's003', title: '晴天', artist: '周杰伦', genre: '流行' },
  { id: 's004', title: '夜曲', artist: '周杰伦', genre: '流行' },
  { id: 's005', title: '卡农', artist: '帕赫贝尔', genre: '古典' },
  { id: 's006', title: 'Weightless', artist: 'Marconi Union', genre: '氛围' },
  { id: 's007', title: '菊次郎的夏天', artist: '久石让', genre: '轻音乐' },
  { id: 's008', title: '起风了', artist: '买辣椒也用券', genre: '流行' },
  { id: 's009', title: '莫失莫忘', artist: '大话西游原声', genre: '影视原声' },
  { id: 's010', title: '和兰花在一起', artist: '雅尼', genre: '新世纪' }
];

/** Web API 通用请求头 */
const WEB_HEADERS = {
  'Referer': 'https://music.163.com/',
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
};

// ─── Web API 调用 ─────────────────────────────────

/**
 * 调用网易云音乐 Web API（无需签名）
 */
async function callWebAPI(path, params = {}) {
  const res = await axios.get(`${CONFIG.webApiBase}/api${path}`, {
    params,
    headers: WEB_HEADERS,
    timeout: 10000
  });
  return res.data;
}

// ─── 公开接口 ─────────────────────────────────────

/**
 * 搜索歌曲
 * 优先使用 Web API（无需签名），失败则降级到 mock
 */
async function search(query, limit = 10) {
  if (!query || query.trim() === '') return [];

  try {
    const data = await callWebAPI('/search/get', {
      s: query.trim(),
      type: 1,  // 1=歌曲
      limit: Math.min(limit, 30),
      offset: 0
    });

    if (data?.code === 200 && data?.result?.songs) {
      return data.result.songs.map(song => ({
        id: String(song.id),
        title: song.name || '',
        artist: song.artists?.[0]?.name || '未知',
        album: song.album?.name || '',
        cover: song.album?.picUrl || '',
        duration: song.duration || 0
      }));
    }

    console.warn('[music] Web API 搜索返回异常:', data?.code);
    return [];
  } catch (err) {
    console.error('[music] Web API 搜索失败，降级到 mock:', err.message);
    // mock 降级
    const q = query.toLowerCase();
    return MOCK_SONGS.filter(song =>
      song.title.toLowerCase().includes(q) ||
      song.artist.toLowerCase().includes(q)
    ).slice(0, limit);
  }
}

/**
 * 获取歌曲播放链接
 * 返回代理 URL 供前端播放（解决 CORS）
 */
async function getPlayUrl(songId) {
  if (!songId) return '';

  try {
    const data = await callWebAPI('/song/enhance/player/url', {
      id: songId,
      ids: `[${songId}]`,
      br: 128000
    });

    if (data?.code === 200 && data?.data?.[0]?.url) {
      return data.data[0].url;
    }

    // 如果 Web API 无返回，走代理模式
    return '';
  } catch (err) {
    console.error('[music] 获取播放链接失败:', err.message);
    return '';
  }
}

/**
 * 获取歌单详情
 */
async function getPlaylistDetail(playlistId) {
  if (!playlistId) return null;

  try {
    const data = await callWebAPI('/v3/playlist/detail', { id: playlistId });

    if (data?.code === 200 && data?.playlist) {
      return {
        id: playlistId,
        name: data.playlist.name || '未知歌单',
        cover: data.playlist.coverImgUrl || '',
        songs: (data.playlist.tracks || []).map(song => ({
          id: String(song.id),
          title: song.name || '',
          artist: song.artists?.[0]?.name || '',
          album: song.album?.name || ''
        }))
      };
    }
    return null;
  } catch (err) {
    console.error('[music] 获取歌单详情失败:', err.message);
    return null;
  }
}

/**
 * 获取红心/收藏歌单
 * 使用 Web API 获取用户歌单（无需签名），失败降级到 mock
 */
async function getStarredSongs(limit = 50) {
  try {
    const data = await callWebAPI('/v3/playlist/detail', { id: STARRED_PLAYLIST_ID });

    if (data?.code === 200 && data?.playlist?.tracks) {
      return data.playlist.tracks.slice(0, limit).map(song => ({
        id: String(song.id),
        title: song.name || '',
        artist: song.ar?.[0]?.name || song.artists?.[0]?.name || '未知',
        album: song.al?.name || ''
      }));
    }

    console.warn('[music] 红心歌单返回异常:', data?.code);
    return [];
  } catch (err) {
    console.error('[music] 获取红心歌单失败，降级到 mock:', err.message);
    return MOCK_SONGS.slice(0, limit).map(s => ({
      id: s.id, title: s.title, artist: s.artist, album: ''
    }));
  }
}

/**
 * 获取推荐播放列表
 */
async function getRecommendations(query) {
  if (!query || query.trim() === '') return [];
  const results = await search(query, 5);
  if (results.length > 0) return results;
  const shuffled = [...MOCK_SONGS].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, 3);
}

module.exports = { search, getPlayUrl, getPlaylistDetail, getStarredSongs, getRecommendations };
