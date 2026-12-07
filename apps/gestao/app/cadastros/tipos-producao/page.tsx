import { redirect } from "next/navigation";
import { enderecoDaTela } from "@erp/dominio";

export const dynamic = "force-dynamic";

/**
 * Tipos de produção: virou parte da tela de Configurações (decisão 0042, parte 8). O endereço antigo continua funcionando e
 * leva à seção e ao ponto certos; quem pode ver continua o mesmo (a página de Configurações confere no servidor).
 */
export default function Pagina() {
  redirect(enderecoDaTela("tipos-producao"));
}
