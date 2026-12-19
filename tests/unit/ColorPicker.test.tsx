import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import {
  ColorPicker,
  formatColor,
  hexToHsl,
  hslToHex,
  hslToRgb,
} from '@/components/ColorPicker';

describe('ColorPicker (#960)', () => {
  it('renders with initial hex color and updates on hue selection', () => {
    const onChange = vi.fn();
    render(<ColorPicker initialColor="#ff0000" onChange={onChange} />);

    expect(screen.getByTestId('color-output')).toHaveTextContent('#ff0000');

    const hueSlider = screen.getByRole('slider', { name: /hue/i });
    fireEvent.change(hueSlider, { target: { value: '120' } });

    expect(screen.getByTestId('color-output')).toHaveTextContent('#00ff00');
    expect(onChange).toHaveBeenCalledWith('#00ff00');
  });

  it('supports switching between HEX, RGB, and HSL formats', () => {
    const onChange = vi.fn();
    render(<ColorPicker initialColor="#ff0000" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /^rgb$/i }));
    expect(screen.getByTestId('color-output')).toHaveTextContent('rgb(255, 0, 0)');
    expect(onChange).toHaveBeenLastCalledWith('rgb(255, 0, 0)');

    fireEvent.click(screen.getByRole('button', { name: /^hsl$/i }));
    expect(screen.getByTestId('color-output')).toHaveTextContent('hsl(0, 100%, 50%)');
    expect(onChange).toHaveBeenLastCalledWith('hsl(0, 100%, 50%)');

    fireEvent.click(screen.getByRole('button', { name: /^hex$/i }));
    expect(screen.getByTestId('color-output')).toHaveTextContent('#ff0000');
  });

  it('supports gradient mode with angle and stop selection', () => {
    const onChange = vi.fn();
    render(<ColorPicker initialColor="#ff0000" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: /gradient/i }));
    expect(screen.getByTestId('color-output').textContent).toMatch(/^linear-gradient\(90deg,/);

    const angleSlider = screen.getByRole('slider', { name: /gradient angle/i });
    fireEvent.change(angleSlider, { target: { value: '180' } });
    expect(screen.getByTestId('color-output').textContent).toMatch(/^linear-gradient\(180deg,/);

    fireEvent.click(screen.getByRole('button', { name: /end/i }));
    const hexInput = screen.getByRole('textbox', { name: /hex color input/i });
    fireEvent.change(hexInput, { target: { value: '#0000ff' } });

    expect(screen.getByTestId('color-output')).toHaveTextContent(
      'linear-gradient(180deg, #ff0000, #0000ff)',
    );
    expect(onChange).toHaveBeenLastCalledWith('linear-gradient(180deg, #ff0000, #0000ff)');
  });

  it('updates color when clicking a preset swatch', () => {
    render(<ColorPicker presets={['#10b981', '#ef4444']} />);

    fireEvent.click(screen.getByRole('button', { name: /select color #10b981/i }));
    expect(screen.getByTestId('color-output')).toHaveTextContent('#10b981');
  });

  it('converts between HSL, RGB, and HEX accurately', () => {
    expect(hslToRgb({ h: 240, s: 100, l: 50 })).toEqual({ r: 0, g: 0, b: 255 });
    expect(hslToHex({ h: 240, s: 100, l: 50 })).toBe('#0000ff');
    expect(hexToHsl('#0000ff')).toEqual({ h: 240, s: 100, l: 50 });
    expect(hexToHsl('invalid')).toBeNull();
    expect(formatColor({ h: 0, s: 100, l: 50 }, 'rgb')).toBe('rgb(255, 0, 0)');
  });
});
