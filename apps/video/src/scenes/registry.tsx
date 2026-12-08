import type React from 'react';
import type { SceneProps, SceneType } from '@eli5/core';
import { KeywordCard } from './KeywordCard';

/**
 * VID-02: scene type → component. Every type shows the KeywordCard for now; 03-04 maps the 3D scenes
 * (title_card, analogy_scene, character_moment) and labeled_diagram, 03-06 the other three diagrams.
 */
const SCENES: Record<SceneType, React.FC<SceneProps>> = {
  title_card: KeywordCard,
  analogy_scene: KeywordCard,
  labeled_diagram: KeywordCard,
  process_flow: KeywordCard,
  comparison: KeywordCard,
  scale_zoom: KeywordCard,
  character_moment: KeywordCard,
};

export function sceneFor(scene: SceneType): React.FC<SceneProps> {
  return SCENES[scene] ?? KeywordCard;
}
