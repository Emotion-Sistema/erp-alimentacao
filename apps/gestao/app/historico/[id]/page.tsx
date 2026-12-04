import Link from "next/link";
import { banco } from "@erp/banco";
import { Aviso, Selo } from "@erp/interface";
import { ErroDeRegra, linhaDoTempo, pode } from "@erp/dominio";
import { NOME_DA_SITUACAO_DO_HISTORICO, NOME_DO_CANAL_DO_HISTORICO, textoDaDuracao, type LinhaDoTempo } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { Casca } from "../../Casca";
import { carregarAtor } from "../../sessao-servidor";
import { formatarDataHora } from "../../formatar";
import { AcoesDaLinha } from "./AcoesDaLinha";

export const dynamic = "force-dynamic";

const hora = (iso: string, fuso: string) => new Intl.DateTimeFormat("pt-BR", { timeStyle: "medium", timeZone: fuso }).format(new Date(iso));

/**
 * Linha do tempo do pedido (E15 parte 2; RC-17): cada evento de cima para baixo, com hora, autor,
 * lugar e o tempo desde o anterior; os tempos de cada parte enviada; atrasos em destaque. Dá para
 * imprimir e baixar em planilha. Só leitura; o domínio confere quem pode ver o pedido.
 */
export default async function Pagina({ params }: { params: Promise<{ id: string }> }) {
  const ator = await carregarAtor();
  // Supervisor, gerente e dono abrem pela Gestão; o caixa, pelo Caixa; o atendente, pelo Atendimento.
  // Em todos os casos o domínio confere ver_todos ou ver_proprios.
  const [app, exige] = pode(ator.cargoAtivo, "pedidos.cancelar")
    ? (["gestao", "pedidos.cancelar"] as const)
    : pode(ator.cargoAtivo, "caixa.operar")
      ? (["caixa", "caixa.operar"] as const)
      : (["atendimento", "pedidos.ver_proprios"] as const);
  const { id } = await params;
  let linha: LinhaDoTempo | null = null;
  let erro = "";
  if (pode(ator.cargoAtivo, exige)) {
    try {
      linha = await linhaDoTempo(banco(), ator, /^\d{1,10}$/.test(id) ? Number(id) : id);
    } catch (e) {
      if (!(e instanceof ErroDeRegra)) throw e;
      erro = e.message;
    }
  }
  return (
    <Casca ator={ator} app={app} exige={exige}>
      <div className="hor-tela historico">
        <p className="historico__voltar">
          <Link href="/historico" className="casca__link">
            Voltar ao histórico
          </Link>
        </p>
        {erro && (
          <>
            <h1>Linha do tempo</h1>
            <Aviso tipo="perigo">{erro}</Aviso>
          </>
        )}
        {linha && (
          <>
            <h1>
              {linha.rotulo} (pedido {linha.id})
            </h1>
            <p className="hor-tela__intro">
              {NOME_DO_CANAL_DO_HISTORICO[linha.canal]}. Aberto por {linha.abertoPor} em {formatarDataHora(linha.abertoEm, linha.fuso)}. Valor enviado: {textoDosCentavos(linha.totalCentavos)}.{" "}
              <Selo variante={linha.situacao === "cancelado" ? "perigo" : linha.situacao === "entregue" ? "sucesso" : "info"}>{NOME_DA_SITUACAO_DO_HISTORICO[linha.situacao]}</Selo>
            </p>
            <AcoesDaLinha linha={linha} />
            {linha.tempos.some((t) => t.etapas.length > 0) && (
              <section className="hor-secao historico__tempos" aria-label="Tempos">
                <h2>Tempos</h2>
                {linha.tempos
                  .filter((t) => t.etapas.length > 0)
                  .map((t) => (
                    <div key={t.parte} className="historico__parte">
                      {linha.tempos.length > 1 && <h3>Parte {t.parte}</h3>}
                      <ul className="historico__etapas">
                        {t.etapas.map((e, i) => (
                          <li key={i} className="historico__etapa" data-atraso={e.atraso ? "sim" : undefined}>
                            <span>{e.rotulo}</span>
                            <strong>
                              {textoDaDuracao(e.segundos)}
                              {e.padraoS ? ` (padrão ${textoDaDuracao(e.padraoS)})` : ""}
                            </strong>
                            {e.atraso && <Selo variante="alerta">Atraso</Selo>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </section>
            )}
            <section className="hor-secao" aria-label="Linha do tempo">
              <h2>Linha do tempo</h2>
              <ol className="historico__eventos" data-testid="linha-do-tempo">
                {linha.eventos.map((e) => (
                  <li key={e.id} className="historico__evento" data-tipo={e.tipo} data-atraso={e.atraso ? "sim" : undefined}>
                    <time dateTime={e.em} className="historico__hora">
                      {hora(e.em, linha.fuso)}
                    </time>
                    <div className="historico__oque">
                      <p className="historico__texto">
                        {e.texto}
                        {e.atraso && (
                          <>
                            {" "}
                            <Selo variante="alerta">Atraso</Selo>
                          </>
                        )}
                      </p>
                      <p className="historico__quem">
                        {[e.quem, e.onde ? `em ${e.onde}` : null, e.parte !== null && linha.tempos.length > 1 ? `parte ${e.parte}` : null].filter(Boolean).join(", ")}
                        {e.desdeAnteriorS !== null && e.desdeAnteriorS > 0 ? `${e.quem || e.onde ? ". " : ""}+${textoDaDuracao(e.desdeAnteriorS)}` : ""}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
    </Casca>
  );
}
