import { describe, expect, it, vi } from 'vitest';
import {
  createVideoStreamingController,
  detectProtocol,
  isProtocolSupported,
  selectBestSource,
  type VideoSource,
} from './streaming';

function createMockVideo(canPlayTypes: Record<string, string> = {}) {
  const listeners: Record<string, Array<() => void>> = {};
  const video = {
    src: '',
    autoplay: false,
    muted: false,
    controls: false,
    canPlayType: vi.fn((type: string) => canPlayTypes[type] ?? ''),
    addEventListener: vi.fn((event: string, handler: () => void) => {
      listeners[event] = listeners[event] ?? [];
      listeners[event].push(handler);
    }),
    removeEventListener: vi.fn((event: string, handler: () => void) => {
      listeners[event] = (listeners[event] ?? []).filter((h) => h !== handler);
    }),
    removeAttribute: vi.fn((attr: string) => {
      if (attr === 'src') {
        video.src = '';
      }
    }),
    load: vi.fn(),
    dispatch(event: string) {
      (listeners[event] ?? []).forEach((handler) => handler());
    },
  };
  return video;
}

const hlsSource: VideoSource = {
  src: 'https://example.com/stream.m3u8',
  type: 'application/vnd.apple.mpegurl',
  bitrate: 2_000_000,
  height: 720,
};

const dashSource: VideoSource = {
  src: 'https://example.com/stream.mpd',
  type: 'application/dash+xml',
  bitrate: 4_000_000,
  height: 1080,
};

const progressiveSource: VideoSource = {
  src: 'https://example.com/stream.mp4',
  type: 'video/mp4',
  bitrate: 1_000_000,
  height: 480,
};

describe('detectProtocol', () => {
  it('detects HLS from extension and mime type', () => {
    expect(detectProtocol({ src: 'https://example.com/stream.m3u8' })).toBe('hls');
    expect(
      detectProtocol({ src: 'https://example.com/stream', type: 'application/vnd.apple.mpegurl' }),
    ).toBe('hls');
  });

  it('detects DASH from extension and mime type', () => {
    expect(detectProtocol({ src: 'https://example.com/stream.mpd' })).toBe('dash');
    expect(detectProtocol({ src: 'https://example.com/stream', type: 'application/dash+xml' })).toBe(
      'dash',
    );
  });

  it('falls back to progressive for other sources', () => {
    expect(detectProtocol(progressiveSource)).toBe('progressive');
  });
});

describe('isProtocolSupported', () => {
  it('reports native HLS and DASH support', () => {
    const video = createMockVideo({
      'application/vnd.apple.mpegurl': 'maybe',
      'application/dash+xml': 'probably',
    });
    expect(isProtocolSupported('hls', video as unknown as HTMLVideoElement)).toBe(true);
    expect(isProtocolSupported('dash', video as unknown as HTMLVideoElement)).toBe(true);
    expect(isProtocolSupported('progressive', video as unknown as HTMLVideoElement)).toBe(true);
  });

  it('reports unsupported protocols when canPlayType is empty', () => {
    const video = createMockVideo();
    expect(isProtocolSupported('hls', video as unknown as HTMLVideoElement)).toBe(false);
    expect(isProtocolSupported('dash', video as unknown as HTMLVideoElement)).toBe(false);
  });
});

describe('selectBestSource', () => {
  it('selects the highest bitrate by default', () => {
    expect(selectBestSource([hlsSource, dashSource, progressiveSource])).toBe(dashSource);
  });

  it('respects maxBitrate and preferredHeight', () => {
    expect(selectBestSource([hlsSource, dashSource, progressiveSource], { maxBitrate: 2_500_000 })).toBe(
      hlsSource,
    );
    expect(selectBestSource([hlsSource, dashSource, progressiveSource], { preferredHeight: 480 })).toBe(
      progressiveSource,
    );
  });
});

describe('createVideoStreamingController', () => {
  it('selects a supported HLS source and applies playback options', () => {
    const video = createMockVideo({ 'application/vnd.apple.mpegurl': 'maybe' });
    const controller = createVideoStreamingController(video as unknown as HTMLVideoElement, {
      sources: [hlsSource, progressiveSource],
      autoplay: true,
      muted: true,
      controls: true,
    });

    expect(controller.protocol).toBe('hls');
    expect(controller.selectedSource).toBe(hlsSource);
    expect(video.src).toBe(hlsSource.src);
    expect(video.autoplay).toBe(true);
    expect(video.muted).toBe(true);
    expect(video.controls).toBe(true);
  });

  it('selects a supported DASH source', () => {
    const video = createMockVideo({ 'application/dash+xml': 'probably' });
    const controller = createVideoStreamingController(video as unknown as HTMLVideoElement, {
      sources: [dashSource, progressiveSource],
    });

    expect(controller.protocol).toBe('dash');
    expect(video.src).toBe(dashSource.src);
  });

  it('falls back to another source on playback error', () => {
    const video = createMockVideo({ 'application/vnd.apple.mpegurl': 'maybe' });
    const controller = createVideoStreamingController(video as unknown as HTMLVideoElement, {
      sources: [hlsSource, progressiveSource],
    });

    expect(video.src).toBe(hlsSource.src);
    video.dispatch('error');
    expect(video.src).toBe(progressiveSource.src);
    expect(controller.selectedSource).toBe(progressiveSource);
  });

  it('switches sources via adaptive bitrate selection', () => {
    const video = createMockVideo({
      'application/vnd.apple.mpegurl': 'maybe',
      'application/dash+xml': 'probably',
    });
    const controller = createVideoStreamingController(video as unknown as HTMLVideoElement, {
      sources: [hlsSource, dashSource],
    });

    const selected = controller.selectBestSource({ maxBitrate: 2_500_000 });
    expect(selected).toBe(hlsSource);
    expect(video.src).toBe(hlsSource.src);
  });

  it('cleans up on destroy', () => {
    const video = createMockVideo({ 'application/vnd.apple.mpegurl': 'maybe' });
    const controller = createVideoStreamingController(video as unknown as HTMLVideoElement, {
      sources: [hlsSource],
    });

    controller.destroy();
    expect(video.removeEventListener).toHaveBeenCalledWith('error', expect.any(Function));
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.load).toHaveBeenCalled();
  });
});
