// Loaded into the audio worklet's scope before the model's worklet
// (denoiseProcessor.ts adds this module first). That scope has no
// TextDecoder and no crypto, and the model's glue (/denoise/df.js)
// reaches for both as it loads: for TextDecoder to report an error from
// the binary, for crypto when the binary asks for random numbers. These
// stand-ins are enough for that and no more.

export {};

const scope = globalThis as {
  TextDecoder?: unknown;
  crypto?: unknown;
};

// Error text from the binary is ASCII in practice; anything else comes
// out as the wrong characters, not as a second failure.
class AsciiDecoder {
  decode(bytes?: Uint8Array): string {
    let text = "";
    if (bytes) for (const byte of bytes) text += String.fromCharCode(byte);
    return text;
  }
}

scope.TextDecoder ??= AsciiDecoder;

// The binary's random numbers only seed its hash tables, so they need
// not be secret.
scope.crypto ??= {
  getRandomValues<T extends Uint8Array>(bytes: T): T {
    for (let index = 0; index < bytes.length; index++)
      bytes[index] = Math.floor(Math.random() * 256);
    return bytes;
  },
};
