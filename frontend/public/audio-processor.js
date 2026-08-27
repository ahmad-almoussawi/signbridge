class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(16000);
    this._bufferIndex = 0;
    this._inputRate = 0;
    this._outputRate = 16000;
    this._targetSamples = 8000; // 500ms
  }

  process(inputs) {
    const input = inputs[0];
    if (!input.length || !input[0].length) return true;

    const channel = input[0];

    if (this._inputRate === 0) {
      this._inputRate = sampleRate;
    }

    const ratio = this._inputRate / this._outputRate;

    const downsampled = new Float32Array(Math.floor(channel.length / ratio));
    let offset = 0;
    for (let i = 0; i < downsampled.length; i++) {
      const nextOffset = Math.floor((i + 1) * ratio);
      let sum = 0, count = 0;
      for (let j = offset; j < nextOffset && j < channel.length; j++) {
        sum += channel[j];
        count++;
      }
      downsampled[i] = count > 0 ? sum / count : 0;
      offset = nextOffset;
    }

    for (let i = 0; i < downsampled.length; i++) {
      this._buffer[this._bufferIndex++] = downsampled[i];

      if (this._bufferIndex >= this._targetSamples) {
        const chunk = this._buffer.slice(0, this._targetSamples);
        this._bufferIndex = 0;

        const int16 = new Int16Array(chunk.length);
        for (let j = 0; j < chunk.length; j++) {
          int16[j] = Math.max(-32768, Math.min(32767, chunk[j] * 32768));
        }

        this.port.postMessage(int16.buffer, [int16.buffer]);
      }
    }

    return true;
  }
}

registerProcessor("pcm-processor", PCMProcessor);