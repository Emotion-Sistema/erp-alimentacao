import { redirect } from "next/navigation";

/** Atalho curto para falar e imprimir ("peça em .../pedir", RC-07 §11.2): leva ao cardápio, que já é o lugar de pedir. */
export default function Pagina() {
  redirect("/cardapio");
}
