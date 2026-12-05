"use client";

/**
 * Início do turno do caixa (E17 parte 1; RC-13 §1 e §4; decisão 0038): abrir o caixa (terminal, lista de
 * conferência e fundo de troco contado por cédula), sangria e suprimento com autorização e fechar às
 * cegas. A tela nunca mostra quanto deveria haver na gaveta: só avisa quando passou do limite da casa.
 */
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais, type SituacaoDoCaixa } from "@erp/dominio/caixa";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { AreaDeTexto, BotaoExemplos, Campo, Marcador } from "../Campo";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamarComRepeticao, novaChave } from "../atendimento/acoes-do-pedido";
import { ContagemDeDinheiro, contagemParaEnviar, type Quantidades } from "./ContagemDeDinheiro";
import { PedirAoGerente } from "./PedirAoGerente";

const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });

export function InicioDoTurno() {
  const [dados, setDados] = useState<SituacaoDoCaixa | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [janela, setJanela] = useState<null | "sangria" | "suprimento" | "fechar">(null);

  const recarregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<SituacaoDoCaixa>("/api/caixa");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void recarregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [recarregar]);

  const s = dados?.sessao ?? null;
  return (
    <>
      <h1>Início do turno</h1>
      <p className="hor-tela__intro">
        {s ? "Seu caixa está aberto. Sangria e suprimento pedem a senha do supervisor ou do gerente." : "Confira a lista, conte o troco da gaveta e abra o caixa."}
      </p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {!dados && !erro && <p>Carregando...</p>}
      {dados && !s && (
        <AbrirCaixa
          dados={dados}
          aoAbrir={(d) => {
            setDados(d);
            setOk("Caixa aberto. Bom turno!");
          }}
        />
      )}
      {dados && s && (
        <>
          {s.gavetaCheia && (
            <Aviso tipo="atencao">
              <span data-testid="gaveta-cheia">A gaveta passou do limite da casa ({reais(dados.limiteGavetaCentavos)}). Faça uma sangria.</span>
            </Aviso>
          )}
          <div className="balcao-barra">
            <div className="balcao-acoes">
              <Botao variante="secundario" onClick={() => (setOk(""), setJanela("suprimento"))}>
                Suprimento
              </Botao>
              <Botao variante="secundario" onClick={() => (setOk(""), setJanela("sangria"))}>
                Sangria
              </Botao>
              <Botao variante="primario" onClick={() => (setOk(""), setJanela("fechar"))}>
                Fechar o caixa
              </Botao>
            </div>
          </div>
          <section className="hor-secao" aria-labelledby="cx-aberto" data-testid="caixa-aberto">
            <h2 id="cx-aberto">Caixa aberto</h2>
            <dl className="cx-resumo">
              <div>
                <dt>Terminal</dt>
                <dd>{s.terminal.nome}</dd>
              </div>
              <div>
                <dt>Aberto às</dt>
                <dd>{hora(s.abertaEm)}</dd>
              </div>
            </dl>
          </section>
          <section className="hor-secao" aria-labelledby="cx-mov">
            <h2 id="cx-mov">Sangrias e suprimentos</h2>
            {s.movimentos.length === 0 ? (
              <p className="hor-vazio">Nada lançado neste caixa. Gaveta cheia? Toque em Sangria.</p>
            ) : (
              <div className="balcao-lista" data-testid="movimentos">
                <div className="balcao-lista__cab" aria-hidden="true">
                  <span>O quê</span>
                  <span>Quando</span>
                </div>
                <ul className="hor-cats">
                  {s.movimentos.map((m) => (
                    <li key={m.id} className="hor-cats__item">
                      <div className="hor-cat">
                        <span className="hor-cat__nome">
                          <strong>{m.tipo === "sangria" ? "Sangria" : "Suprimento"}:</strong> {m.motivo}
                        </span>
                        <span className="hor-cat__descricao">Autorizada por {m.autorizadoPor}</span>
                        <span className="hor-cat__acoes">Às {hora(m.em)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </>
      )}
      {janela && janela !== "fechar" && (
        <JanelaDoMovimento
          tipo={janela}
          aoFechar={() => setJanela(null)}
          aoSalvo={(d, texto) => {
            setJanela(null);
            setDados(d);
            setOk(texto);
          }}
        />
      )}
      {janela === "fechar" && (
        <JanelaDeFechar
          aoFechar={() => setJanela(null)}
          aoFechado={() => {
            setJanela(null);
            setOk("Caixa fechado. A contagem ficou registrada; a conferência é do gerente.");
            void recarregar();
          }}
        />
      )}
    </>
  );
}

function AbrirCaixa({ dados, aoAbrir }: { dados: SituacaoDoCaixa; aoAbrir: (d: SituacaoDoCaixa) => void }) {
  const livres = dados.terminais.filter((t) => !t.ocupadoPor);
  const [terminal, setTerminal] = useState<number | null>(livres.length === 1 ? livres[0]!.id : null);
  const [marcados, setMarcados] = useState<boolean[]>(() => dados.checklist.map(() => false));
  const [fundo, setFundo] = useState<Quantidades>({});
  const [motivo, setMotivo] = useState("");
  const [pedeMotivo, setPedeMotivo] = useState(false);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave("caixa-abrir"));

  async function abrir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (terminal === null) return setErro("Escolha o terminal.");
    if (marcados.some((m) => !m)) return setErro("Confira todos os itens da lista antes de abrir.");
    const contagem = contagemParaEnviar(fundo);
    if (!contagem) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamarComRepeticao<SituacaoDoCaixa>("/api/caixa/abrir", {
      terminalId: terminal,
      fundo: contagem,
      checklist: dados.checklist,
      ...(pedeMotivo && motivo.trim() ? { justificativa: motivo } : {}),
      chave,
    });
    setGravando(false);
    if (!r.ok || !r.dados) {
      if (/Escreva o motivo/.test(r.mensagem)) setPedeMotivo(true);
      // Recusado: a próxima tentativa é outro pedido (a chave só protege a mesma tentativa).
      setChave(novaChave("caixa-abrir"));
      return setErro(r.mensagem);
    }
    aoAbrir(r.dados);
  }

  return (
    <form onSubmit={(e) => void abrir(e)} data-testid="abrir-caixa">
      <BotaoExemplos />
      <section className="hor-secao" aria-labelledby="cx-terminal">
        <h2 id="cx-terminal">Terminal</h2>
        <div className="balcao-chips" role="group" aria-label="Terminal">
          {dados.terminais.map((t) => (
            <button
              key={t.id}
              type="button"
              className="balcao-chip"
              aria-pressed={terminal === t.id}
              disabled={!!t.ocupadoPor}
              onClick={() => setTerminal(t.id)}
            >
              {t.nome}
              {t.ocupadoPor ? ` (aberto por ${t.ocupadoPor})` : ""}
            </button>
          ))}
        </div>
      </section>
      <section className="hor-secao" aria-labelledby="cx-lista">
        <h2 id="cx-lista">Lista do início do turno</h2>
        {dados.checklist.length === 0 ? (
          <p className="hor-vazio">A casa não tem lista de conferência. Pode seguir.</p>
        ) : (
          <ul className="cx-lista" data-testid="checklist">
            {dados.checklist.map((item, i) => (
              <li key={i}>
                <label>
                  <input type="checkbox" checked={marcados[i]} onChange={(e) => setMarcados(marcados.map((m, j) => (j === i ? e.target.checked : m)))} /> {item}
                </label>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="hor-secao" aria-labelledby="cx-fundo">
        <h2 id="cx-fundo">Fundo de troco</h2>
        <p className="hor-secao__intro">Conte o dinheiro da gaveta e digite quantas tem de cada cédula e moeda. O sistema soma.</p>
        <ContagemDeDinheiro legenda="Contagem do fundo de troco" colunas={[{ titulo: "Quantidade", valores: fundo, aoMudar: setFundo, testid: "fundo" }]} />
        {pedeMotivo && (
          <Campo
            rotulo="Motivo da diferença"
            explicacao="O troco contado é diferente do que ficou no último fechamento deste terminal. Diga o porquê."
            exemplo="Gerente levou R$ 20,00 de troco para o balcão da sorveteria."
            value={motivo}
            maxLength={300}
            required
            onChange={(e) => setMotivo(e.target.value)}
            data-testid="motivo-fundo"
          />
        )}
      </section>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <Botao type="submit" variante="primario" disabled={gravando} data-testid="abrir">
        {gravando ? "Abrindo..." : "Abrir o caixa"}
      </Botao>
    </form>
  );
}

function JanelaDoMovimento({
  tipo,
  aoFechar,
  aoSalvo,
}: {
  tipo: "sangria" | "suprimento";
  aoFechar: () => void;
  aoSalvo: (d: SituacaoDoCaixa, texto: string) => void;
}) {
  const [sujo, setSujo] = useState(false);
  const [valor, setValor] = useState("");
  const [motivo, setMotivo] = useState("");
  const [envelope, setEnvelope] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave(`caixa-${tipo}`));
  const nome = tipo === "sangria" ? "Sangria" : "Suprimento";

  async function salvar(e: FormEvent) {
    e.preventDefault();
    await enviar({ login, senha });
  }

  async function enviar(autorizacao: { login: string; senha: string } | { autorizacaoId: number }) {
    setErro("");
    const centavos = centavosDoTexto(valor);
    if (!centavos) return setErro("Digite o valor em reais, como 50,00.");
    setGravando(true);
    const r = await chamarComRepeticao<SituacaoDoCaixa>("/api/caixa/movimento", {
      tipo,
      valorCentavos: centavos,
      motivo,
      ...(tipo === "sangria" ? { envelope } : {}),
      autorizacao,
      chave,
    });
    setGravando(false);
    if (!r.ok || !r.dados) {
      setChave(novaChave(`caixa-${tipo}`));
      setSenha("");
      return setErro(r.mensagem);
    }
    aoSalvo(r.dados, `${nome} de ${reais(centavos)} lançada.`);
  }

  return (
    <JanelaModal titulo={nome} sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-movimento">
      <form className="hor-form" onSubmit={(e) => void salvar(e)}>
        <p>{tipo === "sangria" ? "Tirar dinheiro da gaveta (vai para o cofre)." : "Pôr troco na gaveta."}</p>
        <Campo
          rotulo="Valor (R$)"
          explicacao="Quanto sai da gaveta (sangria) ou entra nela (suprimento)."
          exemplo="200,00"
          inputMode="decimal"
          required
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          data-testid="valor"
        />
        <Campo
          rotulo="Motivo"
          explicacao="Por que o dinheiro sai ou entra."
          exemplo={tipo === "sangria" ? "Gaveta cheia; levado ao cofre." : "Troco miúdo para a noite."}
          required
          maxLength={200}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          data-testid="motivo"
        />
        {tipo === "sangria" && (
          <Campo
            rotulo="Número do envelope"
            explicacao="O dinheiro vai num envelope novo, lacrado, para o cofre. Digite o número impresso nele."
            exemplo="A0153"
            required
            maxLength={20}
            autoComplete="off"
            value={envelope}
            onChange={(e) => setEnvelope(e.target.value)}
            data-testid="envelope"
          />
        )}
        <PedirAoGerente
          contexto={centavosDoTexto(valor) ? { operacao: tipo, valorCentavos: centavosDoTexto(valor) } : null}
          falta={motivo.trim().length < 3 ? "Escreva o motivo antes de pedir." : tipo === "sangria" && !envelope.trim() ? "Digite o número do envelope antes de pedir." : undefined}
          aoAprovar={(id) => void enviar({ autorizacaoId: id })}
        />
        <fieldset className="cx-autoriza">
          <legend>Ou quem está ao lado autoriza (supervisor ou gerente)</legend>
          <Campo
            rotulo="Usuário de quem autoriza"
            explicacao="A pessoa digita o próprio usuário e a senha aqui, na sua frente."
            exemplo="maria.supervisora"
            autoComplete="off"
            required
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            data-testid="login-autoriza"
          />
          <Campo
            rotulo="Senha de quem autoriza"
            explicacao="A senha não fica guardada neste aparelho."
            exemplo="A senha de entrar no sistema."
            type="password"
            autoComplete="off"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            data-testid="senha-autoriza"
          />
        </fieldset>
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cadastros__botoes">
          <Cancelar />
          <Botao type="submit" variante="primario" disabled={gravando}>
            {gravando ? "Lançando..." : `Lançar ${nome.toLowerCase()}`}
          </Botao>
        </div>
      </form>
    </JanelaModal>
  );
}

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

function JanelaDeFechar({ aoFechar, aoFechado }: { aoFechar: () => void; aoFechado: () => void }) {
  const [sujo, setSujo] = useState(false);
  const [contado, setContado] = useState<Quantidades>({});
  const [deixado, setDeixado] = useState<Quantidades>({});
  const [envelope, setEnvelope] = useState("");
  const [passagem, setPassagem] = useState(false);
  const [pendencia, setPendencia] = useState("");
  const [pedePendencia, setPedePendencia] = useState(false);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const [chave, setChave] = useState(() => novaChave("caixa-fechar"));

  async function fechar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    const c = contagemParaEnviar(contado);
    // Passagem de caixa: todo o dinheiro contado fica para o próximo operador.
    const d = passagem ? c : contagemParaEnviar(deixado);
    if (!c || !d) return setErro("Digite só números inteiros na contagem (de 0 a 9999).");
    setGravando(true);
    const r = await chamarComRepeticao<{ sessaoId: number }>("/api/caixa/fechar", {
      contado: c,
      deixado: d,
      ...(envelope.trim() && !passagem ? { envelope } : {}),
      ...(passagem ? { passagem: true } : {}),
      ...(pendencia.trim() ? { pendencia } : {}),
      chave,
    });
    setGravando(false);
    if (!r.ok) {
      setChave(novaChave("caixa-fechar"));
      if (/pela metade/.test(r.mensagem)) setPedePendencia(true);
      return setErro(r.mensagem);
    }
    aoFechado();
  }

  return (
    <JanelaModal titulo="Fechar o caixa" sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-fechar">
      <form className="hor-form" onSubmit={(e) => void fechar(e)}>
        <p>Conte todo o dinheiro da gaveta e diga quanto fica de troco para o próximo turno. O sistema não mostra quanto deveria haver: a conferência é do gerente.</p>
        <ContagemDeDinheiro
          legenda="Contagem do fechamento"
          colunas={[
            { titulo: "Contei", valores: contado, aoMudar: setContado, testid: "contado" },
            { titulo: "Fica de troco", valores: deixado, aoMudar: setDeixado, testid: "deixado" },
          ]}
        />
        <Marcador
          rotulo="Passagem de caixa: todo o dinheiro fica para o próximo operador"
          explicacao="Marque quando outro operador vai assumir este terminal agora. Ele abre contando o mesmo dinheiro; nada vai para o cofre."
          exemplo="Troca de turno: a Ana sai e o João assume o Caixa 1."
          checked={passagem}
          onChange={(e) => setPassagem(e.target.checked)}
          data-testid="passagem"
        />
        {pedePendencia && (
          <AreaDeTexto
            rotulo="Pendência das contas pela metade"
            explicacao="Diga por que fecha com essas contas sem receber o resto. O gerente é avisado."
            exemplo="Cliente da mesa 4 volta amanhã para pagar o resto; nome e telefone anotados."
            maxLength={300}
            value={pendencia}
            onChange={(e) => setPendencia(e.target.value)}
            data-testid="pendencia"
          />
        )}
        <Campo
          rotulo="Número do envelope do cofre"
          explicacao="O dinheiro que não fica de troco vai num envelope novo, lacrado, para o cofre. O gerente reconta depois."
          exemplo="A0154"
          maxLength={20}
          autoComplete="off"
          value={envelope}
          onChange={(e) => setEnvelope(e.target.value)}
          data-testid="envelope-fechar"
        />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <div className="cadastros__botoes">
          <Cancelar />
          <Botao type="submit" variante="primario" disabled={gravando} data-testid="confirmar-fechar">
            {gravando ? "Fechando..." : "Fechar o caixa"}
          </Botao>
        </div>
      </form>
    </JanelaModal>
  );
}
