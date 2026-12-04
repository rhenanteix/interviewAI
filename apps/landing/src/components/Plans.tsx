import { Badge, Card, CardTitle } from '@interviewia/ui';
import { CONSOLE_URL, type Messages } from '../i18n';
import { SectionHeading } from './SectionHeading';

/**
 * Planos reais do backend (`apps/api/src/billing.ts`, PLANS):
 * free R$ 0, pro R$ 49/mês, teams R$ 149/mês, com os limites
 * mensais de cada plano. Nada aqui é inventado.
 */
export function Plans({ t }: { t: Messages }) {
  return (
    <section className="section" id="plans">
      <div className="container">
        <SectionHeading
          eyebrow={t.plans.eyebrow}
          title={t.plans.title}
          subtitle={t.plans.subtitle}
        />
        <div className="plans-grid">
          {t.plans.items.map((plan) => (
            <Card
              key={plan.id}
              className={`plan-card${plan.featured ? ' plan-card--featured' : ''}`}
            >
              <div className="plan-name">
                <CardTitle>{plan.name}</CardTitle>
                {plan.featured ? <Badge tone="brand">{t.plans.popular}</Badge> : null}
              </div>
              <p className="plan-tagline">{plan.tagline}</p>
              <p className="plan-price">
                {plan.price}
                <span>{t.plans.period}</span>
              </p>
              <ul className="plan-features">
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
              <a className="ia-btn ia-btn--primary ia-btn--block" href={CONSOLE_URL}>
                {plan.cta}
              </a>
            </Card>
          ))}
        </div>
        <p className="plans-footnote">{t.plans.footnote}</p>
      </div>
    </section>
  );
}
