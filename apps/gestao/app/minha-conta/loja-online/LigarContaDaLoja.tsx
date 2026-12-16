"use client";

/**
 * O código de uso único da loja online (decisão 0061), em blocos do modelo Configurações: a situação da conta, o código
 * (grande, com o tempo que falta e "Gerar outro") e o passo a passo. O código vem só na resposta de quem gerou: ao
 * recarregar a página ele não aparece de novo (a gestão guarda só o resumo). O tempo que falta é contado pelo relógio do
 * servidor (a diferença para o relógio do aparelho é descontada).
 * Decisão 0062: quem está com a chave "Desconto de funcionário" em "não" vê o aviso e não tem o botão de gerar (o servidor
 * recusa de novo).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { codigoDaLojaNaTela, SEM_DESCONTO_DE_FUNCIONARIO, type CodigoDaLojaGerado, type SituacaoDoCodigoDaLoja } from "@erp/dominio/loja-codigo";
import { chamar } from "../../chamar";
import { Bloco } from "../../configuracoes/contexto";

const dataCurta = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });
const minutosESegundos = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** O código mostrado nesta tela e a diferença entre o relógio do servidor e o do aparelho. */
type Mostrado = { codigo: string; expiraEm: number; diferenca: number };

export function LigarContaDaLoja() {
  const [situacao, setSituacao] = useState<SituacaoDoCodigoDaLoja | null>(null);
  const [erroAoLer, setErroAoLer] = useState("");
  const [mostrado, setMostrado] = useState<Mostrado | null>(null);
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");
  const [agora, setAgora] = useState(() => Date.now());

  const ler = useCallback(async () => {
    setErroAoLer("");
    const r = await chamar<SituacaoDoCodigoDaLoja>("/api/eu/loja-online");
    if (r.ok && r.dados) setSituacao(r.dados);
    else setErroAoLer(r.mensagem);
  }, []);
  useEffect(() => {
    void ler();
  }, [ler]);

  // O relógio da contagem só anda enquanto há um código na tela.
  useEffect(() => {
    if (!mostrado) return;
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [mostrado]);

  async function gerar() {
    setErro("");
    setGerando(true);
    const r = await chamar<CodigoDaLojaGerado>("/api/eu/loja-online/codigo", "POST", {});
    setGerando(false);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return;
    }
    const d = r.dados;
    setAgora(Date.now());
    setMostrado({ codigo: d.codigo, expiraEm: new Date(d.expiraEm).getTime(), diferenca: new Date(d.agora).getTime() - Date.now() });
  }

  if (erroAoLer)
    return (
      <section className="cfg-cartao mc-cartao" aria-label="Ligar minha conta da loja online">
        <div className="lp-estado mc-erro" data-testid="loja-online-erro">
          <Aviso tipo="perigo">{erroAoLer}</Aviso>
          <Botao variante="secundario" onClick={() => void ler()}>
            Tentar de novo
          </Botao>
        </div>
      </section>
    );
  if (!situacao)
    return (
      <section className="cfg-cartao mc-cartao" aria-label="Ligar minha conta da loja online" aria-busy="true">
        <p className="lp-estado" data-testid="loja-online-carregando">
          Carregando…
        </p>
      </section>
    );

  const resta = mostrado ? mostrado.expiraEm - (agora + mostrado.diferenca) : 0;
  const vencido = !!mostrado && resta <= 0;

  return (
    <section className="cfg-cartao mc-cartao" aria-label="Ligar minha conta da loja online">
      <Bloco
        id="situacao"
        titulo="Sua conta da loja online"
        explicacao="O desconto de funcionário vale nos pedidos feitos com a conta ligada, sobre os produtos e a entrega."
      >
        <p className="lol-situacao" data-testid="situacao-da-conta">
          {situacao.ligadaDesde && situacao.semDesconto ? (
            <>
              <SeloDeSituacao situacao="atencao">Ligada, sem desconto</SeloDeSituacao> desde {dataCurta(situacao.ligadaDesde)}. O desconto volta sozinho,
              sem código novo, se a gerência ligar o seu desconto de funcionário de novo.
            </>
          ) : situacao.ligadaDesde ? (
            <>
              <SeloDeSituacao situacao="ok">Ligada</SeloDeSituacao> desde {dataCurta(situacao.ligadaDesde)}. Para ligar outra conta, gere um código e digite
              nela: a de antes deixa de ter o desconto.
            </>
          ) : (
            <>
              <SeloDeSituacao situacao="inativo">Ainda não ligada</SeloDeSituacao> Gere o código abaixo e siga o passo a passo.
            </>
          )}
        </p>
      </Bloco>

      {situacao.semDesconto ? (
        <Bloco id="codigo-da-loja" titulo="Seu código" explicacao="O código liga o desconto de funcionário na sua conta da loja online.">
          <div className="lol-codigo" data-testid="codigo-da-loja">
            <Aviso tipo="info" data-testid="sem-desconto">
              {SEM_DESCONTO_DE_FUNCIONARIO}
            </Aviso>
          </div>
        </Bloco>
      ) : (
      <Bloco
        id="codigo-da-loja"
        titulo="Seu código"
        explicacao="Vale 10 minutos e serve uma vez só. Gerar outro cancela o anterior. Não mande o código para ninguém: quem digitar primeiro fica com o seu desconto."
      >
        <div className="lol-codigo" data-testid="codigo-da-loja">
          {mostrado && !vencido ? (
            <>
              <p className="lol-codigo__valor" aria-label={`Código: ${mostrado.codigo.split("").join(" ")}`} data-testid="codigo-gerado">
                {codigoDaLojaNaTela(mostrado.codigo)}
              </p>
              <p className="lol-codigo__tempo" data-testid="tempo-que-falta">
                <SeloDeSituacao situacao={resta < 60_000 ? "atencao" : "info"}>Vale por {minutosESegundos(resta)}</SeloDeSituacao> até{" "}
                {hora(new Date(mostrado.expiraEm - mostrado.diferenca).toISOString())}
              </p>
              <Botao variante="secundario" disabled={gerando} onClick={() => void gerar()}>
                Gerar outro
              </Botao>
            </>
          ) : (
            <>
              {vencido && (
                <Aviso tipo="atencao" data-testid="codigo-vencido">
                  O código venceu sem ser usado. Gere outro.
                </Aviso>
              )}
              {!mostrado && situacao.abertoAte && (
                <Aviso tipo="info" data-testid="codigo-aberto">
                  Você gerou um código que vale até {hora(situacao.abertoAte)}. Por segurança ele só aparece uma vez: se não anotou, gere outro (o de
                  antes deixa de valer).
                </Aviso>
              )}
              <Botao disabled={gerando} onClick={() => void gerar()}>
                {vencido || situacao.abertoAte ? "Gerar outro" : "Gerar código"}
              </Botao>
            </>
          )}
          <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
        </div>
      </Bloco>
      )}

      <Bloco id="passo-a-passo" titulo="Passo a passo" explicacao="Leva menos de um minuto. Faça com o celular onde você pede na loja online.">
        <ol className="lol-passos" data-testid="passo-a-passo">
          <li>Toque em &quot;Gerar código&quot; nesta tela.</li>
          <li>No celular, abra a loja online e entre na sua conta (o código de entrada chega no seu e-mail).</li>
          <li>Em &quot;Minha conta&quot;, no quadro &quot;Desconto de funcionário&quot;, digite o código desta tela e toque em &quot;Ligar o desconto&quot;.</li>
          <li>Pronto: o desconto aparece no resumo do pedido. Se o código vencer, gere outro.</li>
        </ol>
      </Bloco>
    </section>
  );
}
