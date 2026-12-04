import type { Messages } from '../i18n';
import { SectionHeading } from './SectionHeading';

export function Faq({ t }: { t: Messages }) {
  return (
    <section className="section" id="faq">
      <div className="container">
        <SectionHeading eyebrow={t.faq.eyebrow} title={t.faq.title} />
        <div className="faq-list">
          {t.faq.items.map((item) => (
            <details key={item.q} className="faq-item">
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
