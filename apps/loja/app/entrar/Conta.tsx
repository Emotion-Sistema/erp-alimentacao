"use client";

/**
 * Sua conta na loja online (E26 parte 2, decisão 0053; RC-21). Conta OPCIONAL: quem não quiser pede como convidado, só
 * com nome e telefone. Entrar sem senha: um código de 6 números chega no e-mail (em ambiente de teste, o código aparece
 * aqui, com o aviso). Na primeira vez: nome, telefone e o aceite. Na conta: os dados, os pedidos (com o link de
 * acompanhamento, E28), "pedir de novo", o desconto de funcionário, o convênio da empresa, sair (deste ou de todos os
 * aparelhos) e apagar a conta.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ENDERECO_DA_PRIVACIDADE, telefoneNaTela, TEXTO_DO_ACEITE, VERSAO_DO_ACEITE, type ContaDoCliente } from "@erp/dominio/cliente-conta";
import { PedidosDaConta } from "../meu-pedido/MeusPedidos";
import { chamar, type Resposta } from "./chamar";
import { ClubeNaConta } from "./Clube";
import { contaSaiuDoAparelho, limparDadosDaConta, marcarContaNoAparelho, vigiarAparelho } from "../meu-pedido/guardados";

/** O carrinho, o endereço e o nome guardados neste navegador (o mesmo nome que a loja usa). */

type Situacao = { conta: ContaDoCliente | null; entrarDisponivel: boolean; simulacao: boolean };

/**
 * Veio da mesa (QR, decisão 0072, parte 5e) ou do totem (QR do totem, PR T3b) para entrar na conta: o caminho de volta, só
 * para a página de uma mesa ou para a página do totem.
 */
function voltaDaMesa(): string | null {
  try {
    const v = new URLSearchParams(window.location.search).get("volta");
    return v && (/^\/mesa\/[A-Za-z0-9_-]{32}$/.test(v) || v === "/totem") ? v : null;
  } catch {
    return null;
  }
}

export function Conta() {
  const [situacao, setSituacao] = useState<Situacao | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [ocupado, setOcupado] = useState(false);
  /** A releitura depois de uma ação: "Carregando…" na tela, com os botões ainda ocupados (B1 da 2ª revisão do PR 814). */
  const [relendo, setRelendo] = useState(false);
  /**
   * Uma ação por vez, até a releitura terminar. O botão desligado já impede o segundo toque; esta marca vale também para o
   * toque duplo rápido, antes de a tela se redesenhar (o segundo "Criar" daria "código vencido"; o segundo "Apagar", "entre
   * de novo").
   */
  const emAcao = useRef(false);
  const [volta, setVolta] = useState<string | null>(null);
  /**
   * A ação deu certo, mas a releitura da conta falhou (sem resposta no tempo limite, sem conexão): a tela de antes já não vale
   * (depois de Entrar, o formulário do código; depois de Apagar, o botão de apagar). Fica só o que deu certo e "Atualizar"
   * (B1 da revisão do PR 814). Guarda a mensagem do que deu certo (pode ser vazia).
   */
  const [desatualizada, setDesatualizada] = useState<string | null>(null);
  /** O erro do "Atualizar" (só dele: no cartão "Deu certo", nenhum erro de outra ação). */
  const [erroAoAtualizar, setErroAoAtualizar] = useState("");
  /** Depois de "Tentar de novo" ou "Atualizar": o foco vai para o aviso ou para o título da tela nova (L1 da revisão do PR 814). */
  const [foco, setFoco] = useState(0);
  const aviso = useRef<HTMLDivElement>(null);
  useEffect(() => setVolta(voltaDaMesa()), []);

  /** Lê a conta. Devolve se leu (falhou: a mensagem fica em `erro`). */
  const carregar = useCallback(async (): Promise<boolean> => {
    const r = await chamar<Situacao>("/api/loja/conta");
    if (r.ok && r.dados) {
      // Sem conta neste aparelho (a sessão terminou em outro, venceu, ou a pessoa saiu): os links da conta saem daqui.
      // E o carrinho (endereço, nome, telefone, chave), se uma conta esteve aqui (3ª rodada da revisão do PR 344, item 4).
      if (!r.dados.conta) contaSaiuDoAparelho();
      else marcarContaNoAparelho();
      setSituacao(r.dados);
      return true;
    }
    setErro(r.mensagem);
    return false;
  }, []);
  /** "Tentar de novo" e "Atualizar": lê a conta de novo e leva o foco para o que aparecer. */
  const recarregar = useCallback(async () => {
    setErro("");
    setErroAoAtualizar("");
    if (await carregar()) setDesatualizada(null);
    else setErroAoAtualizar(SEM_ATUALIZAR);
    // No mesmo desenho da tela nova (o estado entra junto): o efeito abaixo leva o foco.
    setFoco((n) => n + 1);
  }, [carregar]);
  useEffect(() => {
    if (!foco) return;
    const alvo = aviso.current?.querySelector<HTMLElement>("[role=alert]") ?? aviso.current?.parentElement?.querySelector<HTMLElement>("h2");
    if (!alvo) return;
    alvo.setAttribute("tabindex", "-1");
    alvo.focus();
  }, [foco]);
  useEffect(() => vigiarAparelho(), []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  /**
   * Faz a ação e recarrega a conta. Devolve a resposta (para quem precisa do corpo). `telaContinua`: a ação deu certo sem mudar
   * a conta na tela (o código enviado; o "Entrar" que ainda pede o cadastro): se a releitura falhar, a tela de agora continua
   * valendo. Nas outras, ação certa e releitura falha mostram "Deu certo, mas não conseguimos atualizar a tela".
   */
  async function agir<T>(acao: string, corpo: unknown, sucesso = "", erroFixo = "", telaContinua?: (r: Resposta<T>) => boolean): Promise<Resposta<T>> {
    // Outra ação ainda não terminou (a releitura dela também conta): este toque não faz nada.
    if (emAcao.current) return { ok: false, status: 0, mensagem: "", motivo: "ocupado" };
    emAcao.current = true;
    setOcupado(true);
    setErro("");
    setOk("");
    try {
      const r = await chamar<T>(`/api/loja/conta/${acao}`, corpo);
      if (r.ok && sucesso) setOk(sucesso);
      // Os botões continuam ocupados até a releitura terminar (até o tempo limite, sem resposta).
      setRelendo(true);
      const releu = await carregar();
      setRelendo(false);
      if (r.ok && !releu) {
        // A ação deu certo: o erro da releitura não diz "tente de novo" (a pessoa repetiria o que já foi feito).
        setErro("");
        if (!telaContinua?.(r)) setDesatualizada(sucesso);
      }
      // Depois de recarregar (que também pode falhar e escrever o erro dele): o erro desta ação é o que fica na tela.
      if (!r.ok) setErro(erroFixo || r.mensagem);
      return r;
    } finally {
      emAcao.current = false;
      setOcupado(false);
    }
  }

  // Sem a conta ainda: "Carregando…" ou, se a leitura falhou (sem resposta no tempo limite, sem conexão, erro), o motivo e o
  // botão de tentar de novo. Nunca "Carregando…" para sempre.
  if (!situacao)
    return erro ? (
      <div className="lo lo-conta" data-testid="conta-sem-carregar" ref={aviso}>
        <p className="lo-erro" role="alert">
          {erro}
        </p>
        <button type="button" className="lo-botao" onClick={() => void recarregar()}>
          Tentar de novo
        </button>
      </div>
    ) : (
      <p className="lo-suave" role="status">
        Carregando…
      </p>
    );

  if (desatualizada !== null)
    return (
      <div className="lo lo-conta">
        <section className="lo-cartao" aria-labelledby="lo-desatualizada-titulo" data-testid="conta-desatualizada">
          <div ref={aviso}>
            {erroAoAtualizar && (
              <p className="lo-erro" role="alert">
                {erroAoAtualizar}
              </p>
            )}
          </div>
          <h2 id="lo-desatualizada-titulo">Deu certo, mas não conseguimos atualizar a tela</h2>
          {desatualizada && (
            <p className="lo-ok" role="status">
              {desatualizada}
            </p>
          )}
          <p className="lo-suave">Confira a internet e toque em &quot;Atualizar&quot;. Não precisa fazer de novo.</p>
          <button type="button" className="lo-botao" onClick={() => void recarregar()}>
            Atualizar
          </button>
        </section>
      </div>
    );

  return (
    <div className="lo lo-conta">
      <div aria-live="polite" ref={aviso}>
        {relendo && (
          <p className="lo-suave" role="status">
            Carregando…
          </p>
        )}
        {erro && (
          <p className="lo-erro" role="alert">
            {erro}
          </p>
        )}
        {ok && (
          <p className="lo-ok" role="status">
            {ok}
          </p>
        )}
      </div>
      {volta && (
        <section className="lo-cartao" data-testid="voltar-para-a-mesa">
          {volta === "/totem" ? (
            <p>{situacao.conta ? "Pronto: volte para conectar ao totem." : "Entre na sua conta e depois volte para conectar ao totem."}</p>
          ) : (
            <p>{situacao.conta ? "Pronto: volte para a mesa e toque \"Usar meu Clube nesta mesa\"." : "Entre na sua conta e depois volte para a mesa."}</p>
          )}
          <a className="lo-botao lo-botao--link" href={volta}>
            {volta === "/totem" ? "Voltar para o totem" : "Voltar para a mesa"}
          </a>
        </section>
      )}
      {situacao.conta ? (
        <Logado conta={situacao.conta} ocupado={ocupado} agir={agir} />
      ) : situacao.entrarDisponivel ? (
        <Entrar simulacao={situacao.simulacao} ocupado={ocupado} agir={agir} />
      ) : (
        <section className="lo-cartao">
          <p>A conta ainda não está disponível. Você pode pedir sem conta, só com nome e telefone.</p>
          <a className="lo-botao lo-botao--link" href="/cardapio">
            Ver o cardápio
          </a>
        </section>
      )}
    </div>
  );
}

export type Agir = <T>(acao: string, corpo: unknown, sucesso?: string, erroFixo?: string, telaContinua?: (r: Resposta<T>) => boolean) => Promise<Resposta<T>>;
/** O "Atualizar" do cartão "Deu certo" também ficou sem resposta. */
const SEM_ATUALIZAR = "Ainda não conseguimos atualizar. Confira a internet e toque em \"Atualizar\" de novo.";
/** O "Sair" não chegou ao servidor (sem rede, erro): o cookie continua valendo neste aparelho (revisão do PR 353, item 4). */
export const NAO_SAIU = "Não conseguimos sair da conta. Você continua conectado neste aparelho; tente de novo.";

function Entrar({ simulacao, ocupado, agir }: { simulacao: boolean; ocupado: boolean; agir: Agir }) {
  const [email, setEmail] = useState("");
  const [codigo, setCodigo] = useState("");
  const [enviado, setEnviado] = useState(false);
  const [codigoDeTeste, setCodigoDeTeste] = useState("");
  const [cadastro, setCadastro] = useState(false);
  const [nome, setNome] = useState("");
  const [telefone, setTelefone] = useState("");
  const [aceite, setAceite] = useState(false);

  async function pedirCodigo(e: FormEvent) {
    e.preventDefault();
    const r = await agir<{ codigoDeTeste?: string }>("codigo", { email }, "", "", () => true);
    if (r.ok) {
      setEnviado(true);
      setCodigoDeTeste(r.dados?.codigoDeTeste ?? "");
    }
  }
  async function entrar(e: FormEvent) {
    e.preventDefault();
    const r = await agir<{ entrou: boolean; precisaCadastro?: boolean }>(
      "entrar",
      {
        email,
        codigo: codigo.trim(),
        ...(cadastro ? { cadastro: { nome, telefone, aceite, versaoDoAceite: VERSAO_DO_ACEITE } } : {}),
      },
      "",
      "",
      (x) => x.dados?.precisaCadastro === true,
    );
    if (r.ok && r.dados?.precisaCadastro) setCadastro(true);
  }

  return (
    <section className="lo-cartao" aria-labelledby="lo-entrar-titulo">
      <h2 id="lo-entrar-titulo">Entrar ou criar conta</h2>
      <p className="lo-suave">A conta é opcional: guarda seu endereço e o último pedido. Sem senha: o código chega no seu e-mail.</p>
      {!enviado ? (
        <form className="lo-form" onSubmit={(e) => void pedirCodigo(e)}>
          <label className="lo-campo">
            E-mail
            <input className="lo-entrada" type="email" autoComplete="email" inputMode="email" maxLength={120} required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button type="submit" className="lo-botao" disabled={ocupado}>
            Receber o código
          </button>
        </form>
      ) : (
        <form className="lo-form" onSubmit={(e) => void entrar(e)}>
          <p className="lo-suave">Mandamos um código de 6 números para {email}. Ele vale 10 minutos.</p>
          {simulacao && codigoDeTeste && (
            <p className="lo-aviso-teste" data-testid="codigo-de-teste">
              Ambiente de teste (nenhum e-mail sai daqui): o código é <strong>{codigoDeTeste}</strong>.
            </p>
          )}
          <label className="lo-campo">
            Código
            <input className="lo-entrada" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ""))} />
          </label>
          {cadastro && (
            <fieldset className="lo-grupo">
              <legend>Primeira vez por aqui</legend>
              <label className="lo-campo">
                Nome
                <input className="lo-entrada" autoComplete="name" maxLength={80} required value={nome} onChange={(e) => setNome(e.target.value)} />
              </label>
              <label className="lo-campo">
                Telefone com DDD
                <input className="lo-entrada" type="tel" autoComplete="tel" inputMode="tel" maxLength={20} required value={telefone} onChange={(e) => setTelefone(e.target.value)} />
              </label>
              <label className="lo-opcao lo-opcao--texto">
                <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
                {TEXTO_DO_ACEITE}
              </label>
              <a href={ENDERECO_DA_PRIVACIDADE} target="_blank" rel="noopener noreferrer" data-testid="link-privacidade">
                Política de privacidade
              </a>
            </fieldset>
          )}
          <div className="lo-acoes">
            <button type="button" className="lo-botao lo-botao--secundario" onClick={() => setEnviado(false)}>
              Trocar o e-mail
            </button>
            <button type="submit" className="lo-botao" disabled={ocupado || (cadastro && !aceite)}>
              {cadastro ? "Criar a conta" : "Entrar"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function Logado({ conta, ocupado, agir }: { conta: ContaDoCliente; ocupado: boolean; agir: Agir }) {
  const [nome, setNome] = useState(conta.nome);
  const [telefone, setTelefone] = useState(telefoneNaTela(conta.telefone));
  const [codigoFunc, setCodigoFunc] = useState("");
  const [documento, setDocumento] = useState("");
  const [tipoDoc, setTipoDoc] = useState<"cpf" | "codigo">("cpf");
  const [mensagem, setMensagem] = useState("");
  const [apagar, setApagar] = useState(false);

  return (
    <>
      <section className="lo-cartao" aria-labelledby="lo-dados-titulo" data-testid="conta-dados">
        <h2 id="lo-dados-titulo">Olá, {conta.nome}</h2>
        <p className="lo-suave">{conta.email}</p>
        <form
          className="lo-form"
          onSubmit={(e) => {
            e.preventDefault();
            void agir("dados", { nome, telefone }, "Dados salvos.");
          }}
        >
          <label className="lo-campo">
            Nome
            <input className="lo-entrada" autoComplete="name" maxLength={80} value={nome} onChange={(e) => setNome(e.target.value)} />
          </label>
          <label className="lo-campo">
            Telefone com DDD
            <input className="lo-entrada" type="tel" autoComplete="tel" maxLength={20} value={telefone} onChange={(e) => setTelefone(e.target.value)} />
          </label>
          <button type="submit" className="lo-botao lo-botao--secundario" disabled={ocupado}>
            Salvar os dados
          </button>
        </form>
      </section>

      {/* O Clube E-MOTION (decisão 0072): entrar, o cadastro (CPF mascarado), alergias, ofertas e sair. */}
      <ClubeNaConta clube={conta.clube} ocupado={ocupado} agir={agir} />

      {/* Os pedidos online da conta, com o "Acompanhar" (E28, decisão 0068). */}
      {conta.pedidos.length > 0 && <PedidosDaConta pedidos={conta.pedidos} />}

      <section className="lo-cartao" aria-labelledby="lo-pedir-titulo">
        {/* O último carrinho montado com a conta (E26). "Pedir de novo" de cada pedido fica em "Seus pedidos" (E28 parte 2). */}
        <h2 id="lo-pedir-titulo">Último carrinho</h2>
        {conta.carrinho?.length ? (
          <>
            <p className="lo-suave">
              Seu último carrinho tem {conta.carrinho.reduce((t, i) => t + i.quantidade, 0)} {conta.carrinho.length === 1 && conta.carrinho[0]!.quantidade === 1 ? "item" : "itens"}.
              {conta.endereco ? ` Endereço guardado: ${conta.endereco.rua}, ${conta.endereco.numero}.` : ""}
            </p>
            <a className="lo-botao lo-botao--link" href="/cardapio?pedirDeNovo=1" data-testid="pedir-de-novo">
              Montar o último carrinho
            </a>
          </>
        ) : (
          <p className="lo-suave">Quando você montar um pedido logado, o último carrinho e o endereço ficam guardados aqui.</p>
        )}
      </section>

      <section className="lo-cartao" aria-labelledby="lo-func-titulo" data-testid="conta-funcionario">
        <h2 id="lo-func-titulo">Desconto de funcionário</h2>
        {conta.funcionario ? (
          <>
            <p>Sua conta está ligada ao cadastro de funcionário: o desconto vale sobre os produtos e a entrega.</p>
            <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado} onClick={() => void agir("funcionario-desligar", {}, "Desconto de funcionário desligado.")}>
              Desligar
            </button>
          </>
        ) : (
          <form
            className="lo-form"
            onSubmit={(e) => {
              e.preventDefault();
              // O código serve uma vez só: sai do campo na hora do envio.
              const c = codigoFunc;
              setCodigoFunc("");
              void agir("funcionario", { codigo: c }, "Desconto de funcionário ligado.");
            }}
          >
            <p className="lo-suave">Trabalha na E-MOTION? Ligue o desconto com um código gerado na gestão. Você não digita a senha do sistema aqui.</p>
            <ol className="lo-passos" data-testid="passos-do-codigo">
              <li>
                No sistema da loja (a gestão), toque no círculo com a sua inicial, no alto da tela, e escolha <strong>Ligar minha conta da loja online</strong>.
              </li>
              <li>
                Toque em <strong>Gerar código</strong>. Aparece um código de 10 letras e números, que vale 10 minutos.
              </li>
              <li>Digite o código aqui embaixo e toque em &quot;Ligar o desconto&quot;.</li>
            </ol>
            <label className="lo-campo">
              Código gerado na gestão
              <input
                className="lo-entrada lo-entrada--codigo"
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={14}
                placeholder="ABCDE-FGHJK"
                value={codigoFunc}
                onChange={(e) => setCodigoFunc(e.target.value.toUpperCase())}
              />
            </label>
            <button type="submit" className="lo-botao lo-botao--secundario" disabled={ocupado || codigoFunc.replace(/[\s-]/g, "").length < 10}>
              Ligar o desconto
            </button>
          </form>
        )}
      </section>

      <section className="lo-cartao" aria-labelledby="lo-conv-titulo" data-testid="conta-convenio">
        <h2 id="lo-conv-titulo">Convênio da empresa</h2>
        {conta.convenios.empresas.length > 0 && (
          <p data-testid="convenios-ligados">
            Ligado ao convênio de {conta.convenios.empresas.join(" e ")}: o desconto aparece no resumo do pedido quando vale.
          </p>
        )}
        {conta.convenios.codigosAguardando.length > 0 && (
          <div className="lo-suave" data-testid="convenio-aguardando">
            <p>Pedido enviado: a loja vai confirmar com a empresa. O desconto aparece quando for aprovado.</p>
            <p>
              Informe à empresa ou à loja {conta.convenios.codigosAguardando.length === 1 ? "este código" : "estes códigos"}:{" "}
              {conta.convenios.codigosAguardando.map((c, i) => (
                <span key={c}>
                  {i > 0 && ", "}
                  <strong className="lo-codigo" data-testid="codigo-do-pedido">
                    {c}
                  </strong>
                </span>
              ))}
              . Sem ele, o pedido não é aprovado.
            </p>
          </div>
        )}
        {(conta.convenios.empresas.length > 0 || conta.convenios.codigosAguardando.length > 0) && (
          <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado} onClick={() => void agir("convenio-desligar", {}, "Convênio desligado.")}>
            {conta.convenios.empresas.length > 0 ? "Desligar o convênio" : "Desistir do pedido"}
          </button>
        )}
        {conta.convenios.empresas.length === 0 && (
          <form
            className="lo-form"
            onSubmit={(e) => {
              e.preventDefault();
              const doc = documento;
              setDocumento("");
              // O pedido do vínculo: a resposta (o que fazer agora) fica na tela mesmo sem a releitura (L1 da 2ª revisão do PR 814).
              void agir<{ mensagem: string }>("convenio", tipoDoc === "cpf" ? { cpf: doc } : { codigo: doc }, "", "", () => true).then((r) => r.ok && r.dados && setMensagem(r.dados.mensagem));
            }}
          >
            <p className="lo-suave">Sua empresa tem convênio com a E-MOTION? Peça o vínculo com o documento que a empresa cadastrou. A loja confirma com a empresa antes de o desconto valer.</p>
            <fieldset className="lo-grupo">
              <legend>Documento</legend>
              <label className="lo-opcao">
                <input type="radio" name="tipo-doc" checked={tipoDoc === "cpf"} onChange={() => setTipoDoc("cpf")} />
                CPF
              </label>
              <label className="lo-opcao">
                <input type="radio" name="tipo-doc" checked={tipoDoc === "codigo"} onChange={() => setTipoDoc("codigo")} />
                Código ou crachá
              </label>
            </fieldset>
            <label className="lo-campo">
              {tipoDoc === "cpf" ? "CPF" : "Código ou crachá"}
              <input className="lo-entrada" inputMode={tipoDoc === "cpf" ? "numeric" : "text"} maxLength={40} autoComplete="off" value={documento} onChange={(e) => setDocumento(e.target.value)} />
            </label>
            <button type="submit" className="lo-botao lo-botao--secundario" disabled={ocupado || !documento.trim()}>
              Pedir o vínculo
            </button>
            {mensagem && (
              <p className="lo-ok" role="status" data-testid="convenio-resposta">
                {mensagem}
              </p>
            )}
          </form>
        )}
      </section>

      <section className="lo-cartao" aria-labelledby="lo-copia-titulo">
        <h2 id="lo-copia-titulo">Seus dados</h2>
        <p className="lo-suave">
          Baixe um arquivo com tudo o que guardamos de você: a conta, os aceites, o Clube (com o CPF completo), as alergias, os pontos e os
          pedidos. Guarde o arquivo num lugar seguro: ele tem seus dados pessoais.
        </p>
        <button
          type="button"
          className="lo-botao lo-botao--secundario"
          disabled={ocupado}
          data-testid="baixar-copia"
          onClick={() =>
            // A cópia não muda a conta: sem a releitura, a tela de agora continua valendo.
            void agir<unknown>("copia", {}, "Cópia dos seus dados baixada.", "", () => true).then((r) => {
              if (!r.ok || r.dados === undefined) return;
              // O arquivo nasce aqui no aparelho (nada fica guardado no navegador depois do download).
              const url = URL.createObjectURL(new Blob([JSON.stringify(r.dados, null, 2)], { type: "application/json" }));
              const a = document.createElement("a");
              a.href = url;
              a.download = "meus-dados-emotion.json";
              document.body.appendChild(a);
              a.click();
              a.remove();
              setTimeout(() => URL.revokeObjectURL(url), 10_000);
            })
          }
        >
          Baixar uma cópia dos meus dados
        </button>
      </section>

      <section className="lo-cartao" aria-labelledby="lo-sair-titulo">
        <h2 id="lo-sair-titulo">Aparelhos e conta</h2>
        <div className="lo-acoes lo-acoes--inicio">
          <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado} onClick={() => {
              // Antes de pedir ao servidor: mesmo que a resposta falhe, quem tocou Sair não quer os links da conta aqui. E de
              // novo depois que o servidor confirmar: no meio-tempo, outra aba pode ter recarregado ainda com a conta (o
              // cookie valia) e gravado a marca e o carrinho dela (2ª rodada do PR 353, item 1).
              limparDadosDaConta();
              void agir("sair", {}, "Você saiu da conta neste aparelho.", NAO_SAIU).then((r) => r.ok && limparDadosDaConta());
            }}>
            Sair deste aparelho
          </button>
          <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado} onClick={() => {
              limparDadosDaConta();
              void agir("sair-de-todos", {}, "Você saiu da conta em todos os aparelhos.", NAO_SAIU).then((r) => r.ok && limparDadosDaConta());
            }}>
            Sair de todos os aparelhos
          </button>
        </div>
        <label className="lo-opcao lo-opcao--texto">
          <input type="checkbox" checked={apagar} onChange={(e) => setApagar(e.target.checked)} data-testid="confirmar-apagar" />
          Quero apagar a minha conta: nome, e-mail, telefone, endereço, carrinho e o cadastro do Clube somem para sempre.
        </label>
        <button
          type="button"
          className="lo-botao lo-botao--perigo"
          disabled={ocupado || !apagar}
          onClick={() =>
            void agir("apagar", { confirmar: true }, "Sua conta foi apagada.").then((r) => {
              // O carrinho, o endereço e o nome guardados neste navegador também somem, e os links dos pedidos da conta.
              if (r.ok) limparDadosDaConta();
            })
          }
        >
          Apagar a minha conta
        </button>
      </section>
    </>
  );
}
