import { Link } from 'react-router-dom';
import { LegalDocumentBody, LegalSlug } from '../components/LegalDocument';

const LINKS = {
  terms: { to: '/termos', label: 'Termos de Uso' },
  privacy: { to: '/privacidade', label: 'Política de Privacidade' },
  wash: { to: '/cancelamento', label: 'Cancelamento — Estética automotiva' },
  store: { to: '/trocas-e-cancelamentos', label: 'Trocas e cancelamentos — Conveniência' },
};

const related: Record<LegalSlug, { to: string; label: string }[]> = {
  terms_of_use: [LINKS.privacy, LINKS.wash, LINKS.store],
  privacy_policy: [LINKS.terms, LINKS.wash, LINKS.store],
  cancellation_policy: [LINKS.terms, LINKS.privacy, LINKS.store],
  store_cancellation_policy: [LINKS.terms, LINKS.privacy, LINKS.wash],
};

export default function LegalPage({ slug }: { slug: LegalSlug }) {
  return (
    <div className="animate-fadeIn mx-auto max-w-3xl space-y-8">
      <div className="card p-6 sm:p-8">
        <LegalDocumentBody slug={slug} />
      </div>
      <nav aria-label="Outros documentos" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {related[slug].map((link) => (
          <Link key={link.to} to={link.to} className="font-semibold text-accent-text underline">
            {link.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
