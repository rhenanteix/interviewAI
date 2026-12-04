import { Card } from '@interviewia/ui';
import type { Messages } from '../i18n';
import { SectionHeading } from './SectionHeading';

export function Privacy({ t }: { t: Messages }) {
  return (
    <section className="section privacy-section" id="privacy">
      <div className="container">
        <SectionHeading
          eyebrow={t.privacy.eyebrow}
          title={t.privacy.title}
          subtitle={t.privacy.intro}
        />
        <div className="privacy-grid">
          {t.privacy.items.map((item) => (
            <Card key={item.title} flat className="privacy-item">
              <h3>{item.title}</h3>
              <p>{item.description}</p>
            </Card>
          ))}
        </div>
      </div>
    </section>
  );
}
