import { PrototypesShowcase } from '@/components/landing/PrototypesShowcase';

export const metadata = { title: 'פרוטוטייפים', robots: { index: false } };

export default function PrototypesPage() {
  return (
    <main>
      <PrototypesShowcase />
    </main>
  );
}
