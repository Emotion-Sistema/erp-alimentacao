import { Provisoria } from "../casca";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Cardápio",
  descricao:
    "Cardápio da E-MOTION em Juiz de Fora: café, almoço, executivos, hambúrgueres na brasa e porções.",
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
