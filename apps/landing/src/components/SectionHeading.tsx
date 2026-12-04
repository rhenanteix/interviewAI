import { Eyebrow } from '@interviewia/ui';

interface SectionHeadingProps {
  eyebrow: string;
  title: string;
  subtitle?: string;
}

/** Título de seção: kicker + título + subtítulo opcional, centralizado. */
export function SectionHeading({ eyebrow, title, subtitle }: SectionHeadingProps) {
  return (
    <div className="section-intro">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2>{title}</h2>
      {subtitle ? <p>{subtitle}</p> : null}
    </div>
  );
}
