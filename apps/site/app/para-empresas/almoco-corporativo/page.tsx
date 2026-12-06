import { PaginaDoServico, metadadosDoServico } from "../../_partes/PaginaDoServico";

const CAMINHO = "/para-empresas/almoco-corporativo";

export const metadata = metadadosDoServico(CAMINHO);

export default function Pagina() {
  return <PaginaDoServico caminho={CAMINHO} />;
}
