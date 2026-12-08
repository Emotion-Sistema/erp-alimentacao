"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { IconeDoMenu } from "@erp/dominio";
import { ICONE_INICIO, ICONES_DO_MENU } from "./icones-do-menu";

export type LinkDoMenu = {
  href: string;
  texto: string;
  icone: IconeDoMenu;
  /** Nome curto da barra de baixo do celular (o trilho mostra o inteiro, em até duas linhas). */
  curto?: string;
};

/**
 * Trilho de ícones da casca, no computador e no tablet (decisão 0028). Só marca a tela atual; quem
 * decide o que aparece é o servidor (catálogo do cargo, decisão 0012). No celular some: vale a barra
 * de baixo. Muitas seções: o trilho rola para baixo sozinho, com a seção aberta à vista.
 */
export function Menu({
  links,
  outros,
  pai,
}: {
  links: LinkDoMenu[];
  outros?: { href: string; texto: string }[];
  /** Tela que não é item do menu mas pertence a um (ex.: a ficha aberta): esse item fica aceso. */
  pai?: string;
}) {
  const caminho = usePathname();
  const atual = pai && !links.some((l) => l.href === caminho) ? pai : caminho;
  const trilho = useRef<HTMLDivElement>(null);

  useEffect(() => {
    trilho.current
      ?.querySelector<HTMLElement>('[aria-current="page"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [atual]);

  return (
    <div className="trilho" ref={trilho}>
      <Link href="/" className="trilho__marca" aria-label="E-MOTION: início">
        <img src="/marca/simbolo.webp" alt="" width={256} height={158} />
      </Link>
      <nav aria-label="Menu" className="trilho__nav">
        {outros?.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="trilho__item trilho__item--apps"
          >
            <Desenho d={ICONE_INICIO} />
            <span className="trilho__texto">{l.texto}</span>
          </Link>
        ))}
        {outros && outros.length > 0 && (
          <span className="trilho__divisa" aria-hidden="true" />
        )}
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="trilho__item"
            aria-current={atual === l.href ? "page" : undefined}
          >
            <Desenho d={ICONES_DO_MENU[l.icone]} />
            {/* O nome inteiro, em até duas linhas, igual ao topo da tela; o curto é só da barra de baixo do celular
                (regra C12 da decisão 0042; segunda conferência: o trilho mostrava "Insumos" e o topo "Ingredientes"). */}
            <span className="trilho__texto">{l.texto}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}

function Desenho({ d }: { d: string }) {
  return (
    <svg
      className="trilho__svg"
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
    >
      <path d={d} />
    </svg>
  );
}
