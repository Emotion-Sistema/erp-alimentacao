import { Casca } from "../../Casca";
import { TopoDaLista } from "../../lista-padrao";
import { carregarAtor } from "../../sessao-servidor";
import { LigarContaDaLoja } from "./LigarContaDaLoja";
import "../../cadastros/horarios/horarios.css";
import "../../configuracoes/configuracoes.css";
import "../minha-conta.css";
import "./loja-online.css";

export const dynamic = "force-dynamic";

/**
 * "Ligar minha conta da loja online" (decisão 0061), no modelo Configurações da pessoa, como Minha conta (decisão 0042):
 * o próprio funcionário gera o código de uso único (10 caracteres, 10 minutos, uma vez só) e digita na conta dele da loja
 * online. Assim a loja nunca recebe a senha. A permissão (`loja_online.ligar_minha_conta`, todos os cargos menos o
 * contador externo, decisão 0062, H7) é conferida aqui e em cada rota.
 */
export default async function PaginaLigarContaDaLoja() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} exige="loja_online.ligar_minha_conta" titulo="Ligar minha conta da loja online">
      <div className="hor-tela mc lol">
        <TopoDaLista
          titulo="Ligar minha conta da loja online"
          intro="Gere um código aqui e digite na sua conta da loja online para ganhar o desconto de funcionário. Você nunca digita a sua senha na loja."
        />
        <LigarContaDaLoja />
      </div>
    </Casca>
  );
}
