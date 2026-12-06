import { Provisoria } from "../casca";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Para empresas",
  descricao:
    "Coffee break, almoço corporativo e noites de hambúrguer para empresas em Juiz de Fora, com a E-MOTION.",
  caminho: "/para-empresas",
  imagem: "para-empresas",
});

export default function Pagina() {
  return (
    <Provisoria
      caminho="/para-empresas"
      titulo="Para empresas"
      etapa="E25, parte 3"
      oQueVem="apresentar as opções para empresas e receber o pedido de orçamento."
    />
  );
}
