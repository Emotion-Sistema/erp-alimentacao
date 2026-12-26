import Link from "next/link";
import { pode } from "@erp/dominio";
import { formatarMatricula } from "@erp/dominio/matricula";
import { Casca, nomeDoCargo } from "../Casca";
import { BotaoExemplos } from "../Campo";
import { Bloco } from "../configuracoes/contexto";
import { TopoDaLista } from "../lista-padrao";
import { carregarAtor } from "../sessao-servidor";
import { MeuCodigo } from "./MeuCodigo";
import { MinhaContaNaLoja } from "./MinhaContaNaLoja";
import { BotaoLiberarAparelhoNovo } from "../LiberarAparelhoNovo";
import "../cadastros/horarios/horarios.css";
import "../configuracoes/configuracoes.css";
import "./minha-conta.css";

export const dynamic = "force-dynamic";

/**
 * Minha conta no modelo Configurações, da própria pessoa (decisão 0042, parte 11b): blocos com o título e a explicação à
 * esquerda e o campo à direita (no celular, um embaixo do outro). Seus dados (só para ler), o código da cozinha (grava na
 * hora, pelo botão do bloco) e as compras na conta do funcionário (só quando há). Qualquer pessoa que entrou abre; cada
 * rota mostra e muda só o que é dela.
 */
export default async function PaginaMinhaConta() {
  const ator = await carregarAtor();
  return (
    <Casca ator={ator} titulo="Minha conta">
      <div className="hor-tela mc">
        <TopoDaLista titulo="Minha conta" intro="Seus dados, o seu código do tablet (cozinha e cafeteria) e as compras na conta do funcionário." />
        <BotaoExemplos />
        <section className="cfg-cartao mc-cartao" aria-label="Seus dados e o seu código">
          <Bloco
            id="dados"
            titulo="Seus dados"
            explicacao="Quem você é no sistema. A matrícula é o seu número: ela não muda e serve para entrar no lugar do usuário (a senha continua). Para mudar o nome, o usuário ou os cargos, fale com quem cuida dos funcionários."
          >
            <dl className="mc-dados" data-testid="meus-dados">
              <dt>Nome</dt>
              <dd>{ator.nome}</dd>
              {ator.matricula != null && (
                <>
                  <dt>Matrícula</dt>
                  <dd className="mc-matricula" data-testid="minha-matricula">
                    {formatarMatricula(ator.matricula)}
                  </dd>
                </>
              )}
              <dt>Usuário</dt>
              <dd>{ator.login}</dd>
              <dt>Cargos</dt>
              <dd>
                {ator.cargos.length > 0 ? (
                  <span className="mc-cargos">
                    {/* A pílula neutra de cargo, a mesma de Funcionários (cargo não é situação: sem cor). */}
                    {ator.cargos.map((c) => (
                      <span key={c} className="mc-cargo">
                        {nomeDoCargo(c)}
                      </span>
                    ))}
                  </span>
                ) : (
                  "Nenhum"
                )}
              </dd>
            </dl>
          </Bloco>
          <MeuCodigo />
          {pode(ator.cargoAtivo, "aparelhos.liberar") && (
            <Bloco
              id="liberar-aparelho"
              titulo="Liberar um aparelho novo"
              explicacao="Todo aparelho, para entrar na gestão, lê um QR que aparece aqui. O QR vale 2 minutos e serve uma vez só. Mostre-o só para o aparelho que está na sua frente. A lista dos aparelhos fica em Configurações, Aparelhos."
            >
              <BotaoLiberarAparelhoNovo forte={false} />
            </Bloco>
          )}
          {pode(ator.cargoAtivo, "loja_online.ligar_minha_conta") && (
            <Bloco
              id="loja-online"
              titulo="Loja online"
              explicacao="Funcionário tem desconto na loja online. Para ligar a sua conta de cliente, gere um código de uso único (você nunca digita a senha do sistema na loja)."
            >
              <Link href="/minha-conta/loja-online" className="erp-botao erp-botao--secundario mc-link" data-testid="ir-para-loja-online">
                Ligar minha conta da loja online
              </Link>
            </Bloco>
          )}
        </section>
        <MinhaContaNaLoja />
      </div>
    </Casca>
  );
}
