import { CONSOLE_URL, type Messages } from '../i18n';
import { LiveDemo } from './LiveDemo';

export function Hero({ t }: { t: Messages }) {
  return (
    <section className="hero">
      <div className="container hero-inner">
        <div className="hero-copy">
          <span className="ia-eyebrow">{t.hero.eyebrow}</span>
          <h1>
            {t.hero.titleA}
            <br />
            <em>{t.hero.titleB}</em>
          </h1>
          <p className="hero-sub">{t.hero.subtitle}</p>
          <div className="hero-actions">
            <a className="ia-btn ia-btn--primary ia-btn--lg" href={CONSOLE_URL}>
              {t.hero.ctaPrimary} ↗
            </a>
            <a className="ia-btn ia-btn--secondary ia-btn--lg" href="#how">
              {t.hero.ctaSecondary} ↓
            </a>
          </div>
          <ul className="hero-proof">
            <li>
              <span className="hero-proof-dot" aria-hidden="true" />
              {t.hero.proofTranscription}
            </li>
            <li>
              <span className="hero-proof-dot" aria-hidden="true" />
              {t.hero.proofTranslation}
            </li>
            <li>
              <span className="hero-proof-dot" aria-hidden="true" />
              {t.hero.proofSuggestion}
            </li>
          </ul>
        </div>
        <div className="hero-visual">
          <LiveDemo t={t} />
        </div>
      </div>
    </section>
  );
}
