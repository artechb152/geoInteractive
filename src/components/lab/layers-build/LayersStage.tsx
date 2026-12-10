'use client';

import { Component, useCallback, useEffect, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { ModelLoading } from '@/components/lesson/ModelLoading';
import { hasWebGL } from '@/lib/webgl-support';

const LABEL = 'טוען מפת שכבות תלת־ממדית…';
const BG = 'bg-[#dddddd]';

const LayersScene3D = dynamic(() => import('./LayersScene3D'), {
  ssr: false,
  loading: () => <ModelLoading label={LABEL} className={BG} />,
});

/** No WebGL: the lesson's own stills of the same five states. */
const FALLBACK = [
  '/assets/scene-onboarding/topic-02/states/state-1-base.webp',
  '/assets/scene-onboarding/topic-02/states/state-2-roads.webp',
  '/assets/scene-onboarding/topic-02/states/state-3-buildings.webp',
  '/assets/scene-onboarding/topic-02/states/state-4-borders.webp',
  '/assets/scene-onboarding/topic-02/states/state-5-ops.webp',
];

class CanvasErrorBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function LayersStage({ step }: { step: number }) {
  const [renderer, setRenderer] = useState<'pending' | 'live' | 'static'>('pending');
  const [ready, setReady] = useState(false);
  const [reduce, setReduce] = useState(false);

  useEffect(() => setRenderer(hasWebGL() ? 'live' : 'static'), []);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduce(mq.matches);
    const on = (e: MediaQueryListEvent) => setReduce(e.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const onReady = useCallback(() => setReady(true), []);
  const fallBack = useCallback(() => setRenderer('static'), []);

  return (
    <div className={`absolute inset-0 overflow-hidden ${BG}`} data-renderer={renderer} data-ready={ready || undefined}>
      {renderer === 'live' && (
        <CanvasErrorBoundary onError={fallBack}>
          <LayersScene3D step={step} reduce={reduce} onReady={onReady} />
        </CanvasErrorBoundary>
      )}
      {renderer === 'static' && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={FALLBACK[step]} alt="" className="absolute inset-0 size-full object-cover" data-fallback />
      )}
      {renderer !== 'static' && !ready && <ModelLoading label={LABEL} className={BG} />}
    </div>
  );
}
