import type { ReactNode } from "react";
import { CascaPublica } from "@erp/interface";

export const LINKS = [
  { href: "/cardapio", texto: "Cardápio" },
  { href: "/meu-pedido", texto: "Meu pedido" },
  { href: "/entrar", texto: "Entrar" },
];

export function Casca({
  atual,
  children,
}: {
  atual?: string;
  children: ReactNode;
}) {
  return (
    <CascaPublica nome="E-MOTION" links={LINKS} atual={atual}>
      {children}
    </CascaPublica>
  );
}
