import type { ReactNode } from "react";
import type { NomeDoIconeDeCategoria } from "../fonte/tipos";

/** Ícones do totem (desenhos do protótipo). Enfeite: escondidos do leitor de tela; a cor é a do texto ao redor. */
const DESENHOS = {
  acess: (
    <>
      <circle cx="12" cy="4.5" r="1.8" />
      <path d="M5 8l7 1.5L19 8M12 9.5V14l-3 7M12 14l3 7" />
    </>
  ),
  chamar: (
    <>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" />
    </>
  ),
  recomecar: (
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </>
  ),
  aqui: <path d="M4 11h16M6 11l1.5 9M18 11l-1.5 9M8 11a4 4 0 0 1 8 0" />,
  levar: (
    <>
      <path d="M5 8h14l-1 13H6z" />
      <path d="M9 8V6a3 3 0 0 1 6 0v2" />
    </>
  ),
  alerta: (
    <>
      <path d="M12 3l10 18H2z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  app: (
    <>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </>
  ),
  conta: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </>
  ),
  mais: <path d="M12 5v14M5 12h14" />,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  seta: <path d="M9 5l7 7-7 7" />,
  voltar: <path d="M15 5l-7 7 7 7" />,
  lapis: <path d="M4 20h4L19 9l-4-4L4 16z" />,
  lixeira: <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />,
  relogio: (
    <>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.5 2.5M9 2h6" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </>
  ),
  fechar: <path d="M6 6l12 12M18 6L6 18" />,
  semRede: (
    <>
      <path d="M2 8.5a15 15 0 0 1 20 0M5 12a10 10 0 0 1 14 0M8.5 15.5a5 5 0 0 1 7 0" />
      <path d="M12 19h.01M3 3l18 18" />
    </>
  ),
  whatsapp: (
    <>
      <path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z" />
      <path d="M9 9.5c.5 2.5 2.5 4.5 5 5l1.2-1.2 2 1-.6 1.7c-3.6.4-8.5-4.5-8.1-8.1L10.2 7l1 2z" />
    </>
  ),
  email: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
    </>
  ),
  imprimir: (
    <>
      <path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
      <rect x="6" y="14" width="12" height="8" />
    </>
  ),
  dedo: (
    <>
      <path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10" />
      <path d="M12 10V8.5a1.5 1.5 0 0 1 3 0V11" />
      <path d="M15 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7L3.6 14.6a1.6 1.6 0 0 1 2.5-2L9 15" />
    </>
  ),
  cartao: (
    <>
      <rect x="2" y="5" width="20" height="14" rx="3" />
      <path d="M2 10h20M5 15h4" />
    </>
  ),
  /** O pedido feito com a equipe (atendente ou caixa): uma pessoa atrás do balcão. */
  balcao: (
    <>
      <circle cx="12" cy="6.5" r="3" />
      <path d="M6.5 15a5.5 5.5 0 0 1 11 0" />
      <path d="M3 15h18M5 15v6M19 15v6" />
    </>
  ),
  /** Alto-falante (o botão "Ligar som" da TV). */
  som: (
    <>
      <path d="M4 9.5v5h4l5 4v-13l-5 4z" />
      <path d="M16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export type NomeDoIcone = keyof typeof DESENHOS;

export function Icone({ nome, traco = 2 }: { nome: NomeDoIcone; traco?: number }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={traco} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {DESENHOS[nome]}
    </svg>
  );
}

const CATEGORIAS: Record<NomeDoIconeDeCategoria, ReactNode> = {
  hamburguer: (
    <>
      <path d="M4 10a8 5 0 0 1 16 0z" />
      <path d="M3 14h18M5 17.5h14a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 17.5z" />
      <path d="M4 14c1.5-1.5 3-1.5 4.5 0s3 1.5 4.5 0 3-1.5 4.5 0" />
    </>
  ),
  almoco: (
    <>
      <circle cx="12" cy="13" r="7" />
      <path d="M12 9v4M3 4v6a2 2 0 0 0 2 2M5 4v16M21 4c-2 0-3 2-3 5s1 4 3 4v7" />
    </>
  ),
  porcoes: (
    <>
      <path d="M3 13h18l-2 6H5z" />
      <path d="M7 13c0-3 2-5 5-5s5 2 5 5M12 5v3" />
    </>
  ),
  cafe: (
    <>
      <path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z" />
      <path d="M16 11h2a2 2 0 0 1 0 4h-2M8 3c0 2 2 2 2 4M12 3c0 2 2 2 2 4" />
    </>
  ),
  doces: (
    <>
      <path d="M4 20h16M5 20l2-9h10l2 9" />
      <path d="M7 11c0-3 2-6 5-6s5 3 5 6M12 5V3" />
    </>
  ),
  bebidas: (
    <>
      <path d="M7 3h10l-1.5 18h-7z" />
      <path d="M7.5 8h9M14 3l2-2" />
    </>
  ),
};

export function IconeDaCategoria({ nome }: { nome: NomeDoIconeDeCategoria }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {CATEGORIAS[nome]}
    </svg>
  );
}

/** Desenhos grandes da tela "Onde você vai comer?" (64 x 64). */
export function DesenhoComerAqui() {
  return (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 26h48" />
      <path d="M14 26l4 28M50 26l-4 28" />
      <path d="M24 40h16" />
      <path d="M22 26c0-8 4-14 10-14s10 6 10 14" />
      <path d="M32 8v4" />
    </svg>
  );
}
export function DesenhoLevar() {
  return (
    <svg viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14 22h36l-3 34H17z" />
      <path d="M24 22v-4a8 8 0 0 1 16 0v4" />
      <path d="M26 36c2 3 10 3 12 0" />
    </svg>
  );
}
export function DesenhoPix() {
  return (
    <svg className="icone" viewBox="0 0 64 64" aria-hidden="true">
      <g fill="currentColor">
        <path d="M32 6l10 10-10 10-10-10z" opacity=".95" />
        <path d="M48 22l10 10-10 10-10-10z" opacity=".75" />
        <path d="M32 38l10 10-10 10-10-10z" opacity=".95" />
        <path d="M16 22l10 10-10 10L6 32z" opacity=".75" />
      </g>
    </svg>
  );
}
export function DesenhoCartao() {
  return (
    <svg className="icone" viewBox="0 0 64 64" fill="none" stroke="currentColor" strokeWidth={3} strokeLinejoin="round" aria-hidden="true">
      <rect x="6" y="14" width="52" height="36" rx="6" />
      <path d="M6 24h52" />
      <path d="M14 40h12" />
    </svg>
  );
}
