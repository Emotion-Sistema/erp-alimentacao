import type { Metadata } from "next";
import { carregarAtor } from "../sessao-servidor";
import { ImprimirSenha } from "./ImprimirSenha";
import "./imprimir-senha.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Imprimir senha" };

/**
 * O papel da senha em 80 mm (plano da senha para todos, PR 9; decisão 0077, adendo do PR 9). Sem casca: só o papel e, na
 * tela, os botões. Sem sessão vai para a entrada; quem pode ver o pedido a API confere (a mesma regra da comanda).
 */
export default async function Pagina({ searchParams }: { searchParams: Promise<{ pedido?: string | string[] }> }) {
  await carregarAtor();
  const p = (await searchParams).pedido;
  const pedidoId = typeof p === "string" && /^[1-9][0-9]{0,9}$/.test(p) ? Number(p) : null;
  return <ImprimirSenha pedidoId={pedidoId} />;
}
