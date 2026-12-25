import React, { useEffect, useRef, useState } from 'react';

export type VideoSourceType = 'hls' | 'dash' | 'mp4';

export interface VideoSource {
  src: string;
  type: VideoSourceType;
  label?: string;
}

export interface VideoPlayerProps {
  sources: VideoSource[];
  poster?: string;
  autoPlay?: boolean;
  controls?: boolean;
  muted?: boolean;
  loop?: boolean;
  className?: string;
  onError?: (error: Error) => void;
}

interface AdaptiveLevel {
  index: number;
  bitrate: number;
  width?: number;
  height?: number;
}

function isHlsSource(source: VideoSource): boolean {
  return source.type === 'hls' || /\.m3u8(\?|$)/i.test(source.src);
}

function isDashSource(source: VideoSource): boolean {
  return source.type === 'dash' || /\.mpd(\?|$)/i.test(source.src);
}

function selectInitialSource(sources: VideoSource[]): VideoSource | undefined {
  if (sources.length === 0) return undefined;
  const hls = sources.find(isHlsSource);
  if (hls) return hls;
  const dash = sources.find(isDashSource);
  if (dash) return dash;
  return sources[0];
}

function pickAdaptiveLevel(levels: AdaptiveLevel[], targetBitrate: number): AdaptiveLevel | undefined {
  if (levels.length === 0) return undefined;
  const sorted = [...levels].sort((a, b) => a.bitrate - b.bitrate);
  let chosen = sorted[0];
  for (const level of sorted) {
    if (level.bitrate <= targetBitrate) {
      chosen = level;
    } else {
      break;
    }
  }
  return chosen;
}

const VideoPlayer: React.FC<VideoPlayerProps> = ({
  sources,
  poster,
  autoPlay = false,
  controls = true,
  muted = false,
  loop = false,
  className,
  onError,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<import('hls.js').default | null>(null);
  const dashRef = useRef<import('dashjs').MediaPlayerClass | null>(null);
  const [activeSource, setActiveSource] = useState<VideoSource | undefined>(() =>
    selectInitialSource(sources)
  );
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    setActiveSource(selectInitialSource(sources));
  }, [sources]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSource) return;

    let cancelled = false;
    const cleanupFns: Array<() => void> = [];

    const handleError = (err: Error) => {
      if (cancelled) return;
      setError(err);
      onError?.(err);
    };

    const setupNative = () => {
      video.src = activeSource.src;
      video.load();
    };

    const setupHls = async () => {
      try {
        const mod = await import('hls.js');
        const Hls = mod.default ?? mod;
        if (cancelled) return;

        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            capLevelToPlayerSize: true,
          });
          hlsRef.current = hls;

          hls.on(Hls.Events.ERROR, (_event: unknown, data: import('hls.js').ErrorData) => {
            if (data?.fatal) {
              handleError(new Error(`HLS playback error: ${data.type}`));
            }
          });

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            if (autoPlay) {
              video.play().catch(() => undefined);
            }
          });

          hls.loadSource(activeSource.src);
          hls.attachMedia(video);

          cleanupFns.push(() => {
            hls.destroy();
            hlsRef.current = null;
          });
        } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
          setupNative();
        } else {
          handleError(new Error('HLS is not supported in this browser'));
        }
      } catch (err) {
        handleError(err instanceof Error ? err : new Error('Failed to load HLS player'));
      }
    };

    const setupDash = async () => {
      try {
        const mod = await import('dashjs');
        const dashjs = (mod as { default?: typeof mod }).default ?? mod;
        if (cancelled) return;

        const player = dashjs.MediaPlayer().create();
        dashRef.current = player;

        player.updateSettings({
          streaming: {
            abr: {
              autoSwitchBitrate: { video: true, audio: true },
            },
          },
        });

        player.on('error', (event: { error?: { message?: string } }) => {
          handleError(new Error(`DASH playback error: ${event?.error?.message ?? 'unknown'}`));
        });

        player.initialize(video, activeSource.src, autoPlay);

        cleanupFns.push(() => {
          player.reset();
          dashRef.current = null;
        });
      } catch (err) {
        handleError(err instanceof Error ? err : new Error('Failed to load DASH player'));
      }
    };

    if (isHlsSource(activeSource)) {
      void setupHls();
    } else if (isDashSource(activeSource)) {
      void setupDash();
    } else {
      setupNative();
    }

    return () => {
      cancelled = true;
      cleanupFns.forEach((fn) => fn());
    };
  }, [activeSource, autoPlay, onError]);

  const handleFallback = () => {
    if (!activeSource) return;
    const currentIndex = sources.findIndex((s) => s.src === activeSource.src);
    const next = sources[currentIndex + 1];
    if (next) {
      setError(null);
      setActiveSource(next);
    }
  };

  const handleBitrateChange = (targetBitrate: number) => {
    if (hlsRef.current) {
      const levels: AdaptiveLevel[] = (hlsRef.current.levels ?? []).map(
        (level: import('hls.js').Level, index: number) => ({
          index,
          bitrate: level.bitrate,
          width: level.width,
          height: level.height,
        })
      );
      const chosen = pickAdaptiveLevel(levels, targetBitrate);
      if (chosen) {
        hlsRef.current.currentLevel = chosen.index;
      }
    }
    if (dashRef.current) {
      dashRef.current.updateSettings({
        streaming: {
          abr: {
            maxBitrate: { video: targetBitrate },
          },
        },
      });
    }
  };

  return (
    <div className={className} data-testid="video-player">
      <video
        ref={videoRef}
        poster={poster}
        controls={controls}
        muted={muted}
        loop={loop}
        playsInline
        style={{ width: '100%', height: '100%' }}
        onError={() => {
          const err = new Error('Video element error');
          setError(err);
          onError?.(err);
        }}
      />
      {error && (
        <div role="alert" data-testid="video-player-error">
          <span>{error.message}</span>
          {sources.length > 1 && (
            <button type="button" onClick={handleFallback}>
              Try next source
            </button>
          )}
        </div>
      )}
      {sources.length > 1 && (
        <div data-testid="video-source-selector">
          {sources.map((source) => (
            <button
              key={source.src}
              type="button"
              aria-pressed={activeSource?.src === source.src}
              onClick={() => {
                setError(null);
                setActiveSource(source);
              }}
            >
              {source.label ?? source.type.toUpperCase()}
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        data-testid="video-bitrate-low"
        onClick={() => handleBitrateChange(500_000)}
      >
        Low
      </button>
      <button
        type="button"
        data-testid="video-bitrate-high"
        onClick={() => handleBitrateChange(5_000_000)}
      >
        High
      </button>
    </div>
  );
};

export default VideoPlayer;
