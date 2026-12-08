import type React from 'react';
import type { SceneProps, SceneType } from '@eli5/core';
import { KeywordCard, KeywordCardWithPip } from './KeywordCard';
import { LabeledDiagram } from './LabeledDiagram';
import { Scene3D } from './Scene3D';

/**
 * VID-02 / D-01: scene type → component. title_card, analogy_scene and character_moment render as
 * Pip's lite-3D island (Scene3D); labeled_diagram is the 2D cut-paper LabeledDiagram with a mini-Pip.
 * process_flow, comparison and scale_zoom show the KeywordCard with a mini-Pip (D-02) until 03-06
 * registers their templates. The plain KeywordCard is the SceneErrorBoundary fallback.
 */
const SCENES: Record<SceneType, React.FC<SceneProps>> = {
  title_card: Scene3D,
  analogy_scene: Scene3D,
  labeled_diagram: LabeledDiagram,
  process_flow: KeywordCardWithPip,
  comparison: KeywordCardWithPip,
  scale_zoom: KeywordCardWithPip,
  character_moment: Scene3D,
};

export function sceneFor(scene: SceneType): React.FC<SceneProps> {
  return SCENES[scene] ?? KeywordCard;
}
