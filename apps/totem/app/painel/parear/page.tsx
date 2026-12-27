import type { Metadata } from "next";
import { ParearTv } from "./ParearTv";
import "./parear-tv.css";

export const metadata: Metadata = {
  title: "E-MOTION: parear esta TV",
  description: "Ligar esta TV de senhas ao sistema com o código da gestão.",
};

/**
 * Pareamento da TV de retirada (ideia 28, PR 5a; decisão 0077; rota POST /api/painel/parear): alguém da casa digita o código
 * de uso único que a gestão gerou em Configurações, Totens e TVs. O token fica só no cookie da TV (`__Host-erp_tv`; a página
 * não o lê). Pareada, a TV vai para o painel de senhas.
 */
export default function PaginaDoPareamentoDaTv() {
  return <ParearTv />;
}
