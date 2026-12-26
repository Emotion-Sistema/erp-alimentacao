import type { ReactNode } from "react";
import { Icone, type NomeDeIcone } from "./Icone";

/** Seção de um item (ex.: "Embalagens"): título pequeno e o conteúdo embaixo. */
export function SecaoDoItem({
  titulo,
  icone,
  children,
}: {
  titulo: string;
  icone?: NomeDeIcone;
  children: ReactNode;
}) {
  return (
    <section className="erp-secao">
      <h3 className="erp-secao__titulo">
        {icone && <Icone nome={icone} />}
        {titulo}
      </h3>
      {children}
    </section>
  );
}

/** Grupo de chips ou selos, com quebra de linha (cada filho é um <li>). */
export function GrupoDeChips({
  rotulo,
  children,
}: {
  rotulo: string;
  children: ReactNode;
}) {
  return (
    <ul className="erp-chips" aria-label={rotulo}>
      {children}
    </ul>
  );
}
