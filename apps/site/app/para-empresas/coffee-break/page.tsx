import { PaginaDoServico, metadadosDoServico } from "../../_partes/PaginaDoServico";

const CAMINHO = "/para-empresas/coffee-break";

export function generateMetadata() {
  return metadadosDoServico(CAMINHO);
}

export default function Pagina() {
  return <PaginaDoServico caminho={CAMINHO} />;
}
