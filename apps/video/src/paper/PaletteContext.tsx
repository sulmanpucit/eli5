import React, { createContext, useContext } from 'react';
import { DEFAULT_STYLE, type Palette } from '@eli5/core';

/**
 * The per-video palette for the cut-paper kit. The spike used module constants (INK = PAL.ink); here
 * Eli5Short provides the job's palette once and every paper primitive reads ink/paper from it.
 */
const PaletteContext = createContext<Palette>(DEFAULT_STYLE.palette);

export const PaletteProvider: React.FC<{ palette: Palette; children: React.ReactNode }> = ({ palette, children }) => (
  <PaletteContext.Provider value={palette}>{children}</PaletteContext.Provider>
);

export function usePalette(): Palette {
  return useContext(PaletteContext);
}

/** Hard offset paper shadow: ink at 18% (no blur, D-03). */
export const SH_DX = 10;
export const SH_DY = 14;
export function paperShadow(ink: string): string {
  return `${ink}2E`;
}
