import type React from 'react';
import type { SceneProps, SceneType } from '@eli5/core';
import { KeywordCard } from './KeywordCard';
import { Scene3D } from './Scene3D';

/**
 * VID-02 / D-01: scene type → component. title_card, analogy_scene and character_moment render as
 * Pip's lite-3D island (Scene3D). The diagram scenes stay on KeywordCard until their 2D templates are
 * registered (labeled_diagram in 03-04 Task 2, the other three in 03-06).
 */
const SCENES: Record<SceneType, React.FC<SceneProps>> = {
  title_card: Scene3D,
  analogy_scene: Scene3D,
  labeled_diagram: KeywordCard,
  process_flow: KeywordCard,
  comparison: KeywordCard,
  scale_zoom: KeywordCard,
  character_moment: Scene3D,
};

export function sceneFor(scene: SceneType): React.FC<SceneProps> {
  return SCENES[scene] ?? KeywordCard;
}
