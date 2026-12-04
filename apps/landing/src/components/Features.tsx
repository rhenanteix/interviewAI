import { Card } from '@interviewia/ui';
import type { Messages } from '../i18n';
import { SectionHeading } from './SectionHeading';

export function Features({ t }: { t: Messages }) {
  return (
    <section className="section" id="features">
      <div className="container">
        <SectionHeading
          eyebrow={t.features.eyebrow}
          title={t.features.title}
          subtitle={t.features.subtitle}
        />
        <div className="feature-grid">
          {t.features.items.map((item) => (
            <Card key={item.title} className="feature-card">
              <div className="feature-icon" aria-hidden="true">
                {item.icon}
              </div>
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
