/**
 * TTS 语音合成模块
 *
 * 当前实现：
 * - Mock 模式：生成一个极简 WAV 音频文件（静音），用于测试播放流程
 * - 实际集成：可对接 Edge TTS / Azure TTS / 讯飞 TTS
 *
 * 前端备选：使用 Web Speech API（window.speechSynthesis）
 * 在浏览器端直接合成语音，无需经过服务端
 */

/**
 * 合成 TTS 音频
 * @param {string} text - 要合成的文本
 * @returns {Promise<Buffer>} WAV 格式音频 Buffer
 */
async function synthesize(text) {
  if (!text || text.trim() === '') {
    text = '...';
  }

  // ─── Mock WAV 生成 ─────────────────────────────
  // 生成一个超短的静音 WAV 文件（44 字节 WAV 头 + 少量 PCM 数据）
  // 这样浏览器可以正常接收并播放（虽然听不到声音）
  const sampleRate = 8000;
  const duration = 0.1; // 100ms
  const numSamples = Math.floor(sampleRate * duration);
  const dataSize = numSamples * 2; // 16-bit mono

  const buffer = Buffer.alloc(44 + dataSize);

  // WAV header
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);        // chunk size
  buffer.writeUInt16LE(1, 20);          // PCM format
  buffer.writeUInt16LE(1, 22);          // mono
  buffer.writeUInt32LE(sampleRate, 24); // sample rate
  buffer.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buffer.writeUInt16LE(2, 32);          // block align
  buffer.writeUInt16LE(16, 34);         // bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  // 静音数据（全部为零）
  // buffer[44..] 已默认是 0

  return buffer;
}

module.exports = { synthesize };
