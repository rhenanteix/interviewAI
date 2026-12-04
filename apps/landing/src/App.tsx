import { useEffect, useState } from 'react';
import {
  DEFAULT_LOCALE,
  STORAGE_KEY,
  messages,
  resolveLocale,
  type Locale,
} from './i18n';
import { Nav } from './components/Nav';
import { Hero } from './components/Hero';
import { Features } from './components/Features';
import { HowItWorks } from './components/HowItWorks';
import { Plans } from './components/Plans';
import { Privacy } from './components/Privacy';
import { Faq } from './components/Faq';
import { Footer } from './components/Footer';

/**
 * Página pública. `LandingPage` é pura (recebe o idioma) para poder
 * ser renderizada nos testes em todos os idiomas; `App` guarda o
 * idioma escolhido em `localStorage`.
 */
export function LandingPage({
  locale,
  onLocaleChange,
}: {
  locale: Locale;
  onLocaleChange: (locale: Locale) => void;
}) {
  const t = messages[locale];
  return (
    <div className="landing" id="top">
      <Nav t={t} locale={locale} onLocaleChange={onLocaleChange} />
      <main>
        <Hero t={t} />
        <Features t={t} />
        <HowItWorks t={t} />
        <Plans t={t} />
        <Privacy t={t} />
        <Faq t={t} />
      </main>
      <Footer t={t} />
    </div>
  );
}

export default function App() {
  const [locale, setLocale] = useState<Locale>(() => {
    if (typeof localStorage === 'undefined') return DEFAULT_LOCALE;
    return resolveLocale(localStorage.getItem(STORAGE_KEY));
  });

  useEffect(() => {
    document.documentElement.lang = locale;
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // Navegador sem acesso a localStorage: o idioma vale só a sessão.
    }
  }, [locale]);

  return <LandingPage locale={locale} onLocaleChange={setLocale} />;
}
