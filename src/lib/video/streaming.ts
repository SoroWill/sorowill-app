export type StreamingProtocol = 'hls' | 'dash' | 'progressive';

export interface VideoSource {
  src: string;
  type?: string;
  protocol?: StreamingProtocol;
  bitrate?: number;
  width?: number;
  height?: number;
}

export interface AdaptiveBitrateOptions {
  maxBitrate?: number;
  minBitrate?: number;
  preferredHeight?: number;
}

export interface VideoStreamingConfig {
  sources: VideoSource[];
  adaptiveBitrate?: AdaptiveBitrateOptions;
  autoplay?: boolean;
  muted?: boolean;
  controls?: boolean;
}

export interface VideoStreamingController {
  readonly protocol: StreamingProtocol;
  readonly selectedSource: VideoSource;
  readonly availableSources: VideoSource[];
  selectSource(source: VideoSource): void;
  selectBestSource(options?: AdaptiveBitrateOptions): VideoSource;
  destroy(): void;
}

export function detectProtocol(source: VideoSource): StreamingProtocol {
  if (source.protocol) {
    return source.protocol;
  }

  const src = source.src.toLowerCase();
  const type = (source.type ?? '').toLowerCase();

  if (src.endsWith('.m3u8') || type.includes('mpegurl')) {
    return 'hls';
  }

  if (src.endsWith('.mpd') || type.includes('dash')) {
    return 'dash';
  }

  return 'progressive';
}

export function supportsNativeHls(video: HTMLVideoElement): boolean {
  return video.canPlayType('application/vnd.apple.mpegurl') !== '';
}

export function supportsNativeDash(video: HTMLVideoElement): boolean {
  return video.canPlayType('application/dash+xml') !== '';
}

export function isProtocolSupported(
  protocol: StreamingProtocol,
  video: HTMLVideoElement,
): boolean {
  switch (protocol) {
    case 'hls':
      return supportsNativeHls(video);
    case 'dash':
      return supportsNativeDash(video);
    case 'progressive':
      return true;
  }
}

export function selectBestSource(
  sources: VideoSource[],
  options: AdaptiveBitrateOptions = {},
): VideoSource {
  if (sources.length === 0) {
    throw new Error('No video sources provided');
  }

  const { maxBitrate, minBitrate, preferredHeight } = options;

  const eligible = sources.filter((source) => {
    if (maxBitrate !== undefined && source.bitrate !== undefined && source.bitrate > maxBitrate) {
      return false;
    }
    if (minBitrate !== undefined && source.bitrate !== undefined && source.bitrate < minBitrate) {
      return false;
    }
    return true;
  });

  const candidates = eligible.length > 0 ? eligible : sources;

  if (preferredHeight !== undefined) {
    const byHeight = [...candidates].sort((a, b) => {
      const aDiff = Math.abs((a.height ?? 0) - preferredHeight);
      const bDiff = Math.abs((b.height ?? 0) - preferredHeight);
      return aDiff - bDiff;
    });
    return byHeight[0];
  }

  return [...candidates].sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0))[0];
}

export function createVideoStreamingController(
  video: HTMLVideoElement,
  config: VideoStreamingConfig,
): VideoStreamingController {
  if (config.sources.length === 0) {
    throw new Error('No video sources provided');
  }

  const availableSources = config.sources.filter((source) =>
    isProtocolSupported(detectProtocol(source), video),
  );

  const usableSources = availableSources.length > 0 ? availableSources : config.sources;

  let selectedSource = selectBestSource(usableSources, config.adaptiveBitrate);

  const applySource = (source: VideoSource) => {
    selectedSource = source;
    video.src = source.src;
    if (config.autoplay) {
      video.autoplay = true;
    }
    if (config.muted) {
      video.muted = true;
    }
    if (config.controls !== undefined) {
      video.controls = config.controls;
    }
  };

  applySource(selectedSource);

  const handleError = () => {
    const remaining = usableSources.filter((source) => source.src !== selectedSource.src);
    if (remaining.length > 0) {
      applySource(selectBestSource(remaining, config.adaptiveBitrate));
    }
  };

  video.addEventListener('error', handleError);

  return {
    get protocol() {
      return detectProtocol(selectedSource);
    },
    get selectedSource() {
      return selectedSource;
    },
    get availableSources() {
      return usableSources;
    },
    selectSource(source: VideoSource) {
      applySource(source);
    },
    selectBestSource(options?: AdaptiveBitrateOptions) {
      const best = selectBestSource(usableSources, options ?? config.adaptiveBitrate);
      applySource(best);
      return best;
    },
    destroy() {
      video.removeEventListener('error', handleError);
      video.removeAttribute('src');
      video.load();
    },
  };
}
