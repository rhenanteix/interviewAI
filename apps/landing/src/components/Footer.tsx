import { CONSOLE_URL, type Messages } from '../i18n';

export function Footer({ t }: { t: Messages }) {
  return (
    <>
      <section className="final-cta" data-theme="dark">
        <div className="container final-cta-inner">
          <h2>{t.cta.title}</h2>
          <p>{t.cta.subtitle}</p>
          <a className="ia-btn ia-btn--primary ia-btn--lg" href={CONSOLE_URL}>
            {t.cta.button} ↗
          </a>
        </div>
      </section>
      <footer className="site-footer">
        <div className="container site-footer-inner">
          <p>
            <strong>✦ InterviewIA</strong> · {t.footer.note}
          </p>
          <p>{t.footer.demo}</p>
          <p>{t.footer.rights}</p>
        </div>
      </footer>
    </>
  );
}
