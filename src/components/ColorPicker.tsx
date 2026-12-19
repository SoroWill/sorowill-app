'use client';

import { useState } from 'react';

export type ColorFormat = 'hex' | 'rgb' | 'hsl';
export type ColorMode = 'solid' | 'gradient';

export interface HSLColor {
  h: number;
  s: number;
  l: number;
}

export interface RGBColor {
  r: number;
  g: number;
  b: number;
}

export interface GradientConfig {
  angle: number;
  start: HSLColor;
  end: HSLColor;
}

export interface ColorPickerProps {
  /** Initial solid color in hex format (e.g. "#4f46e5"). */
  initialColor?: string;
  /** Initial output format. */
  initialFormat?: ColorFormat;
  /** Initial mode: solid or gradient. */
  initialMode?: ColorMode;
  /** Called whenever the formatted color or gradient CSS value changes. */
  onChange?: (value: string) => void;
  /** Optional preset hex swatches. */
  presets?: string[];
  className?: string;
}

const DEFAULT_PRESETS = [
  '#4f46e5',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#8b5cf6',
  '#1e293b',
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function hslToRgb({ h, s, l }: HSLColor): RGBColor {
  const sn = clamp(s, 0, 100) / 100;
  const ln = clamp(l, 0, 100) / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const hp = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (hp >= 0 && hp < 1) {
    [r1, g1, b1] = [c, x, 0];
  } else if (hp >= 1 && hp < 2) {
    [r1, g1, b1] = [x, c, 0];
  } else if (hp >= 2 && hp < 3) {
    [r1, g1, b1] = [0, c, x];
  } else if (hp >= 3 && hp < 4) {
    [r1, g1, b1] = [0, x, c];
  } else if (hp >= 4 && hp < 5) {
    [r1, g1, b1] = [x, 0, c];
  } else {
    [r1, g1, b1] = [c, 0, x];
  }

  const m = ln - c / 2;
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

export function rgbToHex({ r, g, b }: RGBColor): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function hslToHex(hsl: HSLColor): string {
  return rgbToHex(hslToRgb(hsl));
}

export function hexToHsl(hex: string): HSLColor | null {
  const cleaned = hex.trim().replace(/^#/, '');
  let full = cleaned;
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    full = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return null;
  }

  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) {
      h = ((g - b) / d) % 6;
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }
    h = h * 60;
    if (h < 0) h += 360;
  }

  return {
    h,
    s: s * 100,
    l: l * 100,
  };
}

export function formatColor(hsl: HSLColor, format: ColorFormat): string {
  if (format === 'hex') {
    return hslToHex(hsl);
  }
  if (format === 'rgb') {
    const { r, g, b } = hslToRgb(hsl);
    return `rgb(${r}, ${g}, ${b})`;
  }
  return `hsl(${Math.round(hsl.h)}, ${Math.round(hsl.s)}%, ${Math.round(hsl.l)}%)`;
}

export function formatGradient(gradient: GradientConfig, format: ColorFormat): string {
  const start = formatColor(gradient.start, format);
  const end = formatColor(gradient.end, format);
  return `linear-gradient(${gradient.angle}deg, ${start}, ${end})`;
}

/**
 * Interactive color picker supporting hue/saturation/lightness selection,
 * HEX/RGB/HSL format conversion, and linear gradient editing.
 */
export function ColorPicker({
  initialColor = '#4f46e5',
  initialFormat = 'hex',
  initialMode = 'solid',
  onChange,
  presets = DEFAULT_PRESETS,
  className = '',
}: ColorPickerProps) {
  const parsedInitial = hexToHsl(initialColor) ?? { h: 243, s: 75, l: 59 };

  const [mode, setMode] = useState<ColorMode>(initialMode);
  const [format, setFormat] = useState<ColorFormat>(initialFormat);
  const [solidColor, setSolidColor] = useState<HSLColor>(parsedInitial);
  const [gradient, setGradient] = useState<GradientConfig>({
    angle: 90,
    start: parsedInitial,
    end: { h: (parsedInitial.h + 60) % 360, s: parsedInitial.s, l: parsedInitial.l },
  });
  const [activeStop, setActiveStop] = useState<'start' | 'end'>('start');
  const [hexInput, setHexInput] = useState<string>(hslToHex(parsedInitial));

  const activeColor = mode === 'solid' ? solidColor : gradient[activeStop];

  const emitValue = (nextMode: ColorMode, nextSolid: HSLColor, nextGradient: GradientConfig, nextFormat: ColorFormat) => {
    const value =
      nextMode === 'solid'
        ? formatColor(nextSolid, nextFormat)
        : formatGradient(nextGradient, nextFormat);
    onChange?.(value);
  };

  const updateActiveColor = (patch: Partial<HSLColor>) => {
    const updated: HSLColor = { ...activeColor, ...patch };
    setHexInput(hslToHex(updated));

    if (mode === 'solid') {
      setSolidColor(updated);
      emitValue('solid', updated, gradient, format);
    } else {
      const nextGradient: GradientConfig = {
        ...gradient,
        [activeStop]: updated,
      };
      setGradient(nextGradient);
      emitValue('gradient', solidColor, nextGradient, format);
    }
  };

  const handleModeChange = (nextMode: ColorMode) => {
    setMode(nextMode);
    const target = nextMode === 'solid' ? solidColor : gradient[activeStop];
    setHexInput(hslToHex(target));
    emitValue(nextMode, solidColor, gradient, format);
  };

  const handleFormatChange = (nextFormat: ColorFormat) => {
    setFormat(nextFormat);
    emitValue(mode, solidColor, gradient, nextFormat);
  };

  const handleStopSelect = (stop: 'start' | 'end') => {
    setActiveStop(stop);
    setHexInput(hslToHex(gradient[stop]));
  };

  const handleAngleChange = (angle: number) => {
    const nextGradient: GradientConfig = { ...gradient, angle: clamp(angle, 0, 360) };
    setGradient(nextGradient);
    emitValue('gradient', solidColor, nextGradient, format);
  };

  const handleHexInputChange = (value: string) => {
    setHexInput(value);
    const parsed = hexToHsl(value);
    if (parsed) {
      if (mode === 'solid') {
        setSolidColor(parsed);
        emitValue('solid', parsed, gradient, format);
      } else {
        const nextGradient: GradientConfig = { ...gradient, [activeStop]: parsed };
        setGradient(nextGradient);
        emitValue('gradient', solidColor, nextGradient, format);
      }
    }
  };

  const outputValue =
    mode === 'solid' ? formatColor(solidColor, format) : formatGradient(gradient, format);

  const previewBackground =
    mode === 'solid' ? hslToHex(solidColor) : formatGradient(gradient, 'hex');

  return (
    <div
      className={`w-full max-w-sm rounded-xl border border-black/10 bg-white p-4 text-slate-900 shadow-sm dark:border-white/15 dark:bg-slate-900 dark:text-slate-100 ${className}`}
      data-testid="color-picker"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label="Color mode">
          <button
            type="button"
            onClick={() => handleModeChange('solid')}
            aria-pressed={mode === 'solid'}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              mode === 'solid'
                ? 'bg-will-purple text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Solid
          </button>
          <button
            type="button"
            onClick={() => handleModeChange('gradient')}
            aria-pressed={mode === 'gradient'}
            className={`rounded-md px-3 py-1 text-xs font-medium transition ${
              mode === 'gradient'
                ? 'bg-will-purple text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            Gradient
          </button>
        </div>

        <div className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800" role="group" aria-label="Color format">
          {(['hex', 'rgb', 'hsl'] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => handleFormatChange(fmt)}
              aria-pressed={format === fmt}
              className={`rounded-md px-2 py-1 text-xs font-medium uppercase transition ${
                format === fmt
                  ? 'bg-will-purple text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {fmt}
            </button>
          ))}
        </div>
      </div>

      <div
        className="mb-4 h-16 w-full rounded-lg border border-black/10 dark:border-white/15"
        style={{ background: previewBackground }}
        data-testid="color-preview"
        aria-label="Color preview"
      />

      {mode === 'gradient' && (
        <div className="mb-4 space-y-3 rounded-lg border border-black/10 bg-slate-50 p-3 dark:border-white/10 dark:bg-slate-800/60">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Gradient Stops</span>
            <div className="flex gap-2">
              {(['start', 'end'] as const).map((stop) => (
                <button
                  key={stop}
                  type="button"
                  onClick={() => handleStopSelect(stop)}
                  aria-pressed={activeStop === stop}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium capitalize ${
                    activeStop === stop
                      ? 'border-will-purple bg-will-purple/10 text-will-purple dark:text-indigo-300'
                      : 'border-black/10 text-slate-600 dark:border-white/15 dark:text-slate-300'
                  }`}
                >
                  <span
                    className="inline-block h-3 w-3 rounded-full border border-black/20"
                    style={{ backgroundColor: hslToHex(gradient[stop]) }}
                  />
                  {stop}
                </button>
              ))}
            </div>
          </div>

          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
            Angle: {gradient.angle}°
            <input
              type="range"
              min={0}
              max={360}
              value={gradient.angle}
              onChange={(e) => handleAngleChange(Number(e.target.value))}
              aria-label="Gradient angle"
              className="mt-1 w-full accent-will-purple"
            />
          </label>
        </div>
      )}

      <div className="space-y-3">
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Hue: {Math.round(activeColor.h)}°
          <input
            type="range"
            min={0}
            max={360}
            value={Math.round(activeColor.h)}
            onChange={(e) => updateActiveColor({ h: Number(e.target.value) })}
            aria-label="Hue"
            className="mt-1 h-2.5 w-full cursor-pointer appearance-none rounded-full"
            style={{
              background:
                'linear-gradient(to right, #ff0000 0%, #ffff00 17%, #00ff00 33%, #00ffff 50%, #0000ff 67%, #ff00ff 83%, #ff0000 100%)',
            }}
          />
        </label>

        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Saturation: {Math.round(activeColor.s)}%
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(activeColor.s)}
            onChange={(e) => updateActiveColor({ s: Number(e.target.value) })}
            aria-label="Saturation"
            className="mt-1 w-full accent-will-purple"
          />
        </label>

        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Lightness: {Math.round(activeColor.l)}%
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(activeColor.l)}
            onChange={(e) => updateActiveColor({ l: Number(e.target.value) })}
            aria-label="Lightness"
            className="mt-1 w-full accent-will-purple"
          />
        </label>
      </div>

      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Color presets">
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => handleHexInputChange(preset)}
            aria-label={`Select color ${preset}`}
            className="h-6 w-6 rounded-md border border-black/15 transition hover:scale-110 dark:border-white/20"
            style={{ backgroundColor: preset }}
          />
        ))}
      </div>

      <div className="mt-4 space-y-2">
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
          Hex Input
          <input
            type="text"
            value={hexInput}
            onChange={(e) => handleHexInputChange(e.target.value)}
            aria-label="Hex color input"
            className="mt-1 w-full rounded-md border border-black/15 bg-transparent px-2.5 py-1.5 font-mono text-xs focus:border-will-purple focus:outline-none dark:border-white/15"
          />
        </label>

        <div
          className="rounded-md border border-black/10 bg-slate-50 px-2.5 py-1.5 font-mono text-xs text-slate-700 dark:border-white/10 dark:bg-slate-800 dark:text-slate-200"
          data-testid="color-output"
        >
          {outputValue}
        </div>
      </div>
    </div>
  );
}
