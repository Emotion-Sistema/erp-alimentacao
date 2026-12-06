/* Ícones simples do site (enfeite, ao lado de um texto). Cor: a do texto ao redor (currentColor). */

const DESENHOS = {
  cafe: (
    <>
      <path d="M8 18h28v10a12 12 0 0 1-12 12h-4A12 12 0 0 1 8 28z" fill="currentColor" />
      <path d="M36 21h3a5 5 0 0 1 0 10h-3" fill="none" stroke="currentColor" strokeWidth="3" />
      <path d="M17 6c-2 3 2 5 0 8M25 6c-2 3 2 5 0 8" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  prato: (
    <>
      <circle cx="24" cy="26" r="15" fill="none" stroke="currentColor" strokeWidth="3" />
      <circle cx="24" cy="26" r="8" fill="currentColor" />
      <path d="M4 8v10a3 3 0 0 0 3 3v19M10 8v10a3 3 0 0 1-3 3M44 8c-4 2-5 8-5 14h5v18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    </>
  ),
  mesa: (
    <>
      <rect x="4" y="18" width="40" height="5" rx="2" fill="currentColor" />
      <path d="M10 23v19M38 23v19" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M16 15c0-5 4-9 8-9s8 4 8 9" fill="none" stroke="currentColor" strokeWidth="3" />
    </>
  ),
  pino: (
    <>
      <path d="M24 3C15 3 9 10 9 18c0 11 15 27 15 27s15-16 15-27C39 10 33 3 24 3z" fill="currentColor" />
      <circle cx="24" cy="18" r="6" fill="var(--cor-superficie)" />
    </>
  ),
} as const;

export type NomeDoIcone = keyof typeof DESENHOS;

export function IconeDoSite({ nome }: { nome: NomeDoIcone }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">
      {DESENHOS[nome]}
    </svg>
  );
}
