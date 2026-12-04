import type { Messages } from '../i18n';
import { SectionHeading } from './SectionHeading';

export function HowItWorks({ t }: { t: Messages }) {
  return (
    <section className="section how-section" id="how">
      <div className="container">
        <SectionHeading
          eyebrow={t.how.eyebrow}
          title={t.how.title}
          subtitle={t.how.subtitle}
        />
        <div className="steps-grid">
          {t.how.steps.map((step, i) => (
            <div key={step.title}>
              <span className="step-num" aria-hidden="true">
                0{i + 1}
              </span>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
