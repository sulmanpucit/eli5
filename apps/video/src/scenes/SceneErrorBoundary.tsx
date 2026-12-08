import React from 'react';
import type { SceneProps } from '@eli5/core';
import { KeywordCard } from './KeywordCard';

/**
 * architecture.md L4 / RESEARCH Pattern 3: one broken scene never fails the render. If a beat's scene
 * throws while rendering, that beat shows the KeywordCard (its emphasis on paper) instead.
 */
export class SceneErrorBoundary extends React.Component<{ scene: SceneProps; children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Visible in the render log (Remotion forwards browser console output).
    console.warn(`scene ${this.props.scene.beat.id} (${this.props.scene.beat.scene}) failed, showing KeywordCard:`, error);
  }

  override render(): React.ReactNode {
    if (this.state.failed) return <KeywordCard {...this.props.scene} />;
    return this.props.children;
  }
}
