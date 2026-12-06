import { Provisoria } from "../casca";
import { metadados } from "../_partes/metadados";
import { DESCRICOES } from "../conteudo";

export const metadata = metadados({
  titulo: "Cardápio",
  descricao: DESCRICOES.cardapio,
  caminho: "/cardapio",
  imagem: "cardapio",
});

export default function Pagina() {
  return (
    <Provisoria
      caminho="/cardapio"
      titulo="Cardápio"
      etapa="E25, parte 2"
      oQueVem="mostrar os produtos da casa, com fotos, ligados ao cadastro."
    />
  );
}
