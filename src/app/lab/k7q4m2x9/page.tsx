import type { Metadata } from 'next';
import { LayersBuildLab } from '@/components/lab/layers-build/LayersBuildLab';

/**
 * Hidden lab page: a code-built (live 3D) version of topic-02's #scene-onboarding layers video.
 * Linked from nowhere, not in the prefetch manifest, noindex — reachable only by its address.
 */
export const metadata: Metadata = {
  title: 'גיאוגרפיה צבאית',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <LayersBuildLab />;
}
