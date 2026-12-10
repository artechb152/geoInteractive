'use client';

import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { SceneHeader } from '@/components/lesson/SceneHeader';
import { LessonFitUniform, LessonViewportFit } from '@/components/lesson/LessonViewportFit';
import { Icon } from '@/components/Icon';
import { cn } from '@/lib/utils';
import { LayersStage } from './LayersStage';

/**
 * Hidden lab copy of topic-02's #scene-onboarding ("המפה כמערכת של שכבות מידע"): the same
 * accordion and layout, but the map beside it is drawn live in code (LayersScene3D) instead of
 * the pre-rendered WebP frame sequence. The lesson's own scene is untouched.
 */

const FIT_REFERENCE_WIDTH = 1344;
const FIT_LAYERS_SCREEN_HEIGHT = 821;

const LAYERS = [
  {
    id: 'base',
    label: 'מבנה הקרקע והסביבה הטבעית',
    popupTitle: 'הבסיס להבנת השטח',
    popupBody:
      'השכבה הראשונה מציגה את הסביבה הטבעית: הרים, נהרות ואזורים מדבריים. צורת פני הקרקע נקראת תבליט, והיא כוללת בין היתר הרים, עמקים ומדרונות. מבנה הקרקע משפיע על אפשרויות התנועה, התצפית וההסתרה, ולכן הוא בסיס לתכנון הפעילות בשטח.',
  },
  {
    id: 'roads',
    label: 'דרכים ותשתיות',
    popupTitle: 'תנועה ואספקה במרחב',
    popupBody:
      'בשכבה זו נוספות דרכים, מסילות וצינורות גז ודלק. דרכים ומסילות מאפשרות תנועת כוחות והעברת אספקה, וצינורות משמשים להעברת מקורות אנרגיה. זיהוי התשתיות מסייע להעריך כיצד ניתן לנוע במרחב ובאילו נתיבים תלויה האספקה. תשתיות אלו הן חלק מהתכסית — המרכיבים שנמצאים על פני הקרקע.',
  },
  {
    id: 'buildings',
    label: 'יישובים ומבנים',
    popupTitle: 'הסביבה הבנויה והאוכלוסייה',
    popupBody:
      'בשכבה זו נוספים ערים, כפרים ומבנים. הם מצביעים על אזורי מגורים ופעילות ומשפיעים על התנועה, התצפית וההסתרה. בתכנון מבצעי יש להביא בחשבון גם את נוכחות האוכלוסייה האזרחית ואת הצורך לצמצם את הסיכון לפגיעה בה. גם יישובים ומבנים הם חלק מהתכסית.',
  },
  {
    id: 'borders',
    label: 'גבולות ואזורי שליטה',
    popupTitle: 'חלוקת המרחב ומשמעותה',
    popupBody:
      'בשכבה זו מופיעים גבולות ואזורי שליטה. חלקם מסומנים בשטח בגדרות או במכשולים, ואחרים מופיעים במפה בלבד. חשוב להבחין בין גבול מדיני לבין קו שמציין שליטה בפועל. מידע זה מסייע להבין את מגבלות התנועה ואת התיאום הנדרש לפעילות במרחב.',
  },
  {
    id: 'ops',
    label: 'תמונת המצב המבצעית',
    popupTitle: 'מיקום כוחות ואיומים',
    popupBody:
      'השכבה האחרונה מציגה את מיקום כוחותינו, כוחות האויב והאיומים הידועים. מידע זה עשוי להשתנות במהירות, ולכן חשוב לבדוק מתי עודכן. שילובו עם שכבות השטח והתשתיות מסייע להעריך את המצב ולתכנן את הפעילות בהתאם למידע הזמין.',
  },
] as const;

export function LayersBuildLab() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [expandedLayer, setExpandedLayer] = useState<string | null>(LAYERS[0].id);

  function clickLayer(i: number) {
    const id = LAYERS[i].id;
    if (expandedLayer === id) {
      setExpandedLayer(null);
      return;
    }
    setActiveIndex(i);
    setExpandedLayer(id);
  }

  return (
    <LessonFitUniform>
      {/* the lesson pages' paper backdrop (SiteBackground gives it to /lessons/* only) */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 select-none bg-top bg-repeat-y bg-[length:100%_auto]"
        style={{ backgroundImage: "url('/assets/lessons/shared/scene-background/LESSON-SCENE-BG-TILE.png')" }}
      />
      {/* the lesson's content column: the side nav's inset and the shell's padding taken off the
          viewport, so the card is as wide (and the fit scale the same) as in the lesson */}
      <section
        className="mx-auto px-4 py-5 sm:px-6 md:py-6 lg:px-8"
        style={{ maxWidth: 'min(88rem, calc(100vw - var(--lesson-content-inset) - 4rem))' }}
      >
      <LessonViewportFit referenceWidth={FIT_REFERENCE_WIDTH} referenceHeight={FIT_LAYERS_SCREEN_HEIGHT} reserveBottom={0}>
        <SceneHeader
          step="02.0"
          title="המפה כמערכת של שכבות מידע"
          intro="מפה משלבת כמה סוגי מידע: מבנה הקרקע, דרכים, יישובים, גבולות ומיקום כוחות. כל שכבה מוסיפה מידע שמסייע להבין את המרחב ולתכנן בו פעילות. בחרו את השכבות לפי הסדר ובדקו כיצד כל אחת מוסיפה לתמונת השטח."
        />

        <div className="surface-elevated p-5 sm:p-6 grid md:grid-cols-[32fr_68fr] gap-6">
          <div className="space-y-1">
            {LAYERS.map((l, i) => {
              const active = activeIndex === i;
              const expanded = expandedLayer === l.id;
              const passed = activeIndex > i;
              return (
                <div
                  key={l.id}
                  className={cn(
                    'relative isolate overflow-hidden rounded-xl border transition-colors duration-200 ease-snap',
                    'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:transition-colors before:duration-200 before:ease-snap',
                    active
                      ? 'border-brand/45 bg-bg-elevated'
                      : 'border-border bg-bg-elevated hover:border-brand/30 hover:before:bg-brand/[0.03]',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => clickLayer(i)}
                    aria-expanded={expanded}
                    aria-controls={`lab-layer-panel-${l.id}`}
                    className="w-full p-4 text-start flex items-center gap-3 cursor-pointer rounded-xl focus-visible:ring-inset focus-visible:ring-offset-0"
                  >
                    <span
                      className={cn(
                        'size-11 rounded-xl flex items-center justify-center shrink-0 transition-colors duration-300 ease-snap',
                        active || passed ? 'bg-brand-dark text-bg-elevated' : 'bg-bg-accent text-fg-muted',
                      )}
                    >
                      {passed && !active ? (
                        <Icon name="check" size={18} strokeWidth={2.5} />
                      ) : (
                        <span className="font-display text-base font-bold">{i + 1}</span>
                      )}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="font-display font-bold leading-snug text-black text-lg md:text-xl">{l.label}</div>
                    </div>
                    <motion.span
                      animate={{ rotate: expanded ? 180 : 0 }}
                      transition={{ duration: 0.25 }}
                      className={cn('shrink-0 inline-flex', expanded ? 'text-brand-dark' : 'text-fg-dim')}
                    >
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                        <path d="m6 9 6 6 6-6" />
                      </svg>
                    </motion.span>
                  </button>

                  <AnimatePresence initial={false}>
                    {expanded && (
                      <motion.div
                        key={`panel-${l.id}`}
                        id={`lab-layer-panel-${l.id}`}
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="px-4 pb-4 pt-1 md:min-h-[232px]">
                          <div className="text-base font-display font-bold text-black mb-1.5">{l.popupTitle}</div>
                          <p className="text-base leading-relaxed text-black">{l.popupBody}</p>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>

          {/* the map: drawn live in code, no video frames */}
          <div className="rounded-xl relative overflow-hidden min-h-[280px]" data-lab="layers-build">
            <LayersStage step={activeIndex} />
          </div>
        </div>
      </LessonViewportFit>
      </section>
    </LessonFitUniform>
  );
}
