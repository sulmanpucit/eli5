import type React from 'react';
import type { SceneProps, SceneType } from '@eli5/core';
import { Comparison } from './Comparison';
import { KeywordCard } from './KeywordCard';
import { LabeledDiagram } from './LabeledDiagram';
import { ProcessFlow } from './ProcessFlow';
import { ScaleZoom } from './ScaleZoom';
import { Scene3D } from './Scene3D';

/**
 * VID-02 / D-01: scene type → component. title_card, analogy_scene and character_moment render as
 * Pip's lite-3D island (Scene3D, one variant per type). The four diagram types are 2D cut-paper
 * templates with a mini-Pip: LabeledDiagram, ProcessFlow, Comparison and ScaleZoom. The plain
 * KeywordCard is the SceneErrorBoundary fallback.
 */
const SCENES: Record<SceneType, React.FC<SceneProps>> = {
  title_card: Scene3D,
  analogy_scene: Scene3D,
  labeled_diagram: LabeledDiagram,
  process_flow: ProcessFlow,
  comparison: Comparison,
  scale_zoom: ScaleZoom,
  character_moment: Scene3D,
};

export function sceneFor(scene: SceneType): React.FC<SceneProps> {
  return SCENES[scene] ?? KeywordCard;
}
