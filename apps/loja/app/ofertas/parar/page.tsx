import type { Metadata } from "next";
import { Casca } from "../../casca";
import { Descadastro } from "./Descadastro";
import "../../cardapio/loja.css";

export const metadata: Metadata = {
  title: "Ofertas do Clube: E-MOTION",
  description: "Não quero mais ofertas do Clube E-MOTION.",
  robots: { index: false, follow: false },
};

/**
 * O descadastro das ofertas do Clube (decisão 0072, parte 6b; revisão do PR 412, M2): no aparelho que não mostra botões na
 * notificação (o iPhone), tocar na oferta abre esta página. Igual para todos, sem dado pessoal: o código do aviso vem no
 * fragmento do endereço (não vai ao servidor nem ao registro de acesso) e só vai no toque do botão.
 */
export default function Pagina() {
  return (
    <Casca>
      <h1>Ofertas do Clube</h1>
      <Descadastro />
    </Casca>
  );
}
