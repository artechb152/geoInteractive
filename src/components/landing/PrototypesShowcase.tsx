import Link from 'next/link';

import { PUBLIC_PROTOTYPES } from '@/lib/prt-prototypes';

export function PrototypesShowcase() {
  return (
    <section
      id="prototypes"
      className="mx-auto w-full max-w-[1400px] scroll-mt-[calc(var(--header-h)+1rem)] px-4 sm:px-6 lg:px-8 py-14 md:py-20 border-t border-border-subtle"
      aria-labelledby="prototypes-heading"
    >
      <div className="mb-8 md:mb-10">
        <p className="section-eyebrow">פרוטוטיפים · בדיקת היתכנות</p>
        <h1
          id="prototypes-heading"
          className="mt-1.5 font-display font-bold text-2xl md:text-4xl text-balance leading-tight"
        >
          בחרו פיתוח לבדיקה
        </h1>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 md:gap-6">
        {PUBLIC_PROTOTYPES.map((p) => (
          <Link
            key={p.id}
            href={`/prototypes/${p.id}/`}
            className="group surface-elevated rounded-2xl p-6 sm:p-8 flex flex-col transition-colors border border-border hover:border-accent"
          >
            <div className="inline-flex items-center gap-2 text-[11px] font-display font-semibold tracking-[0.2em] uppercase text-accent mb-2.5">
              <span className="size-1.5 rounded-full bg-accent" aria-hidden />
              {p.tagline}
            </div>
            <h3 className="font-display font-bold text-xl sm:text-2xl text-balance leading-tight mb-3 text-fg group-hover:text-brand-dark transition-colors">
              {p.title}
            </h3>
            <p className="text-sm md:text-base text-fg leading-relaxed text-pretty mb-5">
              {p.description}
            </p>
            <div className="mt-auto pt-4 border-t border-border-subtle">
              <span className="inline-flex items-center px-4 py-2 rounded-md font-medium text-sm bg-accent text-bg-elevated group-hover:bg-accent-hover transition-colors">
                פתח את הפרוטוטייפ
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
