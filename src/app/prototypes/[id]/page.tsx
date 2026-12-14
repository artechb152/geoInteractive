import { notFound } from 'next/navigation';
import { PrototypeViewer } from './PrototypeViewer';

import { PUBLIC_PROTOTYPES } from '@/lib/prt-prototypes';

export function generateStaticParams() {
  return PUBLIC_PROTOTYPES.map((p) => ({ id: p.id }));
}

export default async function PrototypePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const p = PUBLIC_PROTOTYPES.find((x) => x.id === id);
  if (!p) notFound();

  return <PrototypeViewer title={p.title} tagline={p.tagline} embedPath={`/embeds/${id}/`} />;
}
