import { PaginaDoServico, metadadosDoServico } from "../../_partes/PaginaDoServico";

const CAMINHO = "/para-empresas/eventos";

export const metadata = metadadosDoServico(CAMINHO);

export default function Pagina() {
  return <PaginaDoServico caminho={CAMINHO} />;
}
