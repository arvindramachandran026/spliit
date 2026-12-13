import { Button } from '@/components/ui/button'
import { TrackPage } from '@/lib/analytics/track-page'
import { useTranslations } from 'next-intl'
import Image from 'next/image'
import Link from 'next/link'

export default function HomePage() {
  const t = useTranslations()
  return (
    <main>
      <TrackPage path="/" />

      {/* Hero */}
      <section className="py-20 md:py-28 lg:py-36">
        <div className="container flex max-w-screen-md flex-col items-center gap-6 text-center px-6">
          <div className="relative mb-2">
            <Image
              src="/polupay-logo.svg"
              alt="Polupay"
              width={72}
              height={92}
            />
          </div>
          <h1
            className="!leading-tight font-extrabold text-3xl sm:text-4xl md:text-5xl lg:text-6xl landing-header"
            style={{ fontFamily: 'var(--font-display, "Bricolage Grotesque"), sans-serif' }}
          >
            {t.rich('Homepage.title', {
              strong: (chunks) => (
                <strong className="text-primary">{chunks}</strong>
              ),
            })}
          </h1>
          <p className="max-w-[38rem] leading-relaxed text-muted-foreground sm:text-xl">
            {t('Homepage.description')}
          </p>
          <div className="flex flex-wrap gap-3 justify-center">
            <Button size="lg" asChild>
              <Link href="/groups">{t('Homepage.button.groups')}</Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Feature cards */}
      <section className="pb-24 md:pb-32">
        <div className="container max-w-screen-lg px-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
            {/* Card 1 */}
            <div className="rounded-lg border-2 border-border bg-card p-6 flex flex-col gap-3"
              style={{ boxShadow: '4px 4px 0 hsl(var(--border))' }}>
              <div className="text-3xl">🧾</div>
              <h2
                className="font-extrabold text-lg"
                style={{ fontFamily: 'var(--font-display, "Bricolage Grotesque"), sans-serif' }}
              >
                {t('Homepage.feature1Title')}
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {t('Homepage.feature1Body')}
              </p>
            </div>

            {/* Card 2 */}
            <div className="rounded-lg border-2 border-primary bg-card p-6 flex flex-col gap-3"
              style={{ boxShadow: '4px 4px 0 hsl(var(--primary))' }}>
              <div className="text-3xl">⚖️</div>
              <h2
                className="font-extrabold text-lg text-primary"
                style={{ fontFamily: 'var(--font-display, "Bricolage Grotesque"), sans-serif' }}
              >
                {t('Homepage.feature2Title')}
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {t('Homepage.feature2Body')}
              </p>
            </div>

            {/* Card 3 */}
            <div className="rounded-lg border-2 border-border bg-card p-6 flex flex-col gap-3"
              style={{ boxShadow: '4px 4px 0 hsl(var(--border))' }}>
              <div className="text-3xl">✅</div>
              <h2
                className="font-extrabold text-lg"
                style={{ fontFamily: 'var(--font-display, "Bricolage Grotesque"), sans-serif' }}
              >
                {t('Homepage.feature3Title')}
              </h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {t('Homepage.feature3Body')}
              </p>
            </div>
          </div>
        </div>
      </section>
    </main>
  )
}
