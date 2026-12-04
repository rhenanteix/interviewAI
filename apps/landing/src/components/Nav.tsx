import { Select } from '@interviewia/ui';
import { CONSOLE_URL, LOCALES, type Locale, type Messages } from '../i18n';

interface NavProps {
  t: Messages;
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}

export function Nav({ t, locale, onLocaleChange }: NavProps) {
  return (
    <header className="nav">
      <div className="container nav-inner">
        <a href="#top" className="brand" aria-label="InterviewIA">
          <span className="brand-mark" aria-hidden="true">
            ✦
          </span>{' '}
          Interview<span>IA</span>
        </a>
        <nav className="nav-links" aria-label="Seções">
          <a href="#features">{t.nav.features}</a>
          <a href="#how">{t.nav.how}</a>
          <a href="#plans">{t.nav.plans}</a>
          <a href="#faq">{t.nav.faq}</a>
        </nav>
        <div className="nav-actions">
          <label className="nav-locale-label" htmlFor="locale">
            {t.nav.language}
          </label>
          <Select
            id="locale"
            className="nav-locale"
            value={locale}
            onChange={(e) => onLocaleChange(e.target.value as Locale)}
          >
            {LOCALES.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </Select>
          <a className="ia-btn ia-btn--primary" href={CONSOLE_URL}>
            {t.nav.openConsole} ↗
          </a>
        </div>
      </div>
    </header>
  );
}
