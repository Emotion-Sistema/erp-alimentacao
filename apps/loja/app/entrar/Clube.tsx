"use client";

/**
 * O Clube E-MOTION na conta da loja (decisão 0072; RC-21 §5a). Entrar é opcional e nunca obrigatório para pedir.
 * - Entrar: CPF, nascimento (18 anos ou mais), CEP com "Buscar endereço" (o servidor pergunta só o CEP ao serviço
 *   público; sem resposta, a pessoa digita), endereço, alergias (opcional, com o aceite próprio e destacado: é informação
 *   de saúde), ofertas por notificação (opcional) e o aceite do Clube, com o link da política de privacidade.
 * - Entrada para conferir (H44): quando o cadastro bate com outra conta do Clube, a conta mostra só "Não conseguimos
 *   confirmar sua entrada no Clube. Fale com o gerente da loja." até a gestão decidir.
 * - Membro: o CPF só mascarado, o nascimento, o endereço (corrigir), as alergias (mudar ou tirar), as ofertas (ligar ou
 *   desligar em um toque) e sair do Clube (apaga o cadastro do Clube).
 * - Pontos (decisão 0072, parte 3): o saldo, o próximo vencimento, o extrato e as regras dos pontos em vigor (com o que
 *   acontece no cancelamento e na devolução). Quem saiu do Clube continua vendo os pontos parados.
 * Toda regra é do servidor; a tela só mostra.
 */
import { useState, type FormEvent } from "react";
import { ENDERECO_DA_PRIVACIDADE } from "@erp/dominio/cliente-conta";
import {
  cepNaTela,
  ENTRADA_PARA_CONFERIR,
  TEXTO_DO_ACEITE_DAS_ALERGIAS,
  TEXTO_DO_ACEITE_DAS_OFERTAS,
  TEXTO_DO_ACEITE_DO_CLUBE,
  TEXTOS_PROVISORIOS,
  UFS,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DAS_OFERTAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type AlergiasDoMembro,
  type ClubeDaConta,
  type EnderecoDoMembro,
} from "@erp/dominio/clube-membro";
import { NOME_DO_MOVIMENTO, TEXTO_DO_CODIGO_COM_O_ATENDENTE, TEXTOS_DOS_PONTOS_PROVISORIOS, textoDosPontos, type PontosDaConta } from "@erp/dominio/clube-pontos";
import { NOME_DO_PRESENTE_NO_EXTRATO, PREMIOS_SO_NA_LOJA, TEXTO_DA_CORTESIA, TEXTOS_DOS_PREMIOS_PROVISORIOS, type CortesiaDeAniversario, type PremiosDaConta } from "@erp/dominio/clube-premios";
import { OfertasNoCelular } from "./OfertasNoCelular";
import type { PresenteDeDescontoNaConta } from "@erp/dominio/clube-presentes";
import { chamar } from "./chamar";
import type { Agir } from "./Conta";

type Endereco = { rua: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string };
const VAZIO: Endereco = { rua: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "MG" };
const doMembro = (e: EnderecoDoMembro): Endereco => ({ ...e, complemento: e.complemento ?? "" });
const paraEnviar = (e: Endereco) => ({ rua: e.rua, numero: e.numero, ...(e.complemento.trim() ? { complemento: e.complemento } : {}), bairro: e.bairro, cidade: e.cidade, uf: e.uf });
const dataNaTela = (iso: string) => iso.split("-").reverse().join("/");

export function ClubeNaConta({ clube, ocupado, agir }: { clube: ClubeDaConta; ocupado: boolean; agir: Agir }) {
  return (
    <section className="lo-cartao" aria-labelledby="lo-clube-titulo" data-testid="conta-clube">
      <h2 id="lo-clube-titulo">Clube E-MOTION</h2>
      {clube.membro ? (
        <Membro clube={clube} membro={clube.membro} ocupado={ocupado} agir={agir} />
      ) : clube.conferencia ? (
        // A entrada espera a conferência do gerente (H44 da 0072): só a frase, sem o formulário e sem dizer o motivo.
        <p className="lo-aviso" role="status" data-testid="clube-em-conferencia">
          {ENTRADA_PARA_CONFERIR}
        </p>
      ) : clube.aberto ? (
        <EntrarNoClube clube={clube} ocupado={ocupado} agir={agir} />
      ) : (
        <p className="lo-suave" data-testid="clube-fechado">
          O Clube E-MOTION ainda não começou. Quando começar, você entra por aqui.
        </p>
      )}
      {clube.pontos && <PontosNaConta pontos={clube.pontos} membro={clube.membro !== null} />}
      {clube.premios && <PremiosNaConta premios={clube.premios} saldo={clube.pontos?.saldo ?? 0} cortesia={clube.cortesia} presentes={clube.presentes ?? []} />}
    </section>
  );
}

/** Os pontos da conta: saldo, o próximo vencimento, o extrato e as regras em vigor (só mostra; quem conta é o servidor). */
function PontosNaConta({ pontos, membro }: { pontos: PontosDaConta; membro: boolean }) {
  return (
    <div className="lo-form" data-testid="pontos-do-clube">
      <h3>Seus pontos</h3>
      <p>
        Saldo: <strong data-testid="saldo-de-pontos">{textoDosPontos(pontos.saldo)}</strong>
        {pontos.saldo < 0 && <span className="lo-suave"> (os próximos pontos que você ganhar cobrem a diferença)</span>}
      </p>
      {!membro && pontos.saldo > 0 && <p className="lo-suave" data-testid="pontos-parados">Você saiu do Clube: os pontos ficam parados e voltam a valer se você entrar de novo antes de vencerem.</p>}
      {pontos.proximoVencimento && (
        <p className="lo-suave" data-testid="proximo-vencimento">
          {textoDosPontos(pontos.proximoVencimento.pontos)} vencem em {pontos.proximoVencimento.em}.
        </p>
      )}
      {pontos.extrato.length > 0 ? (
        <table className="lo-extrato" data-testid="extrato-de-pontos">
          <caption className="lo-suave">Últimos movimentos{pontos.extratoCortado ? " (os mais antigos não aparecem aqui)" : ""}</caption>
          <thead>
            <tr>
              <th scope="col">Dia</th>
              <th scope="col">O quê</th>
              <th scope="col">Pontos</th>
            </tr>
          </thead>
          <tbody>
            {pontos.extrato.map((m, i) => (
              <tr key={i} data-testid={`movimento-${m.tipo}`}>
                <td>{m.em}</td>
                <td>
                  {m.presente ? NOME_DO_PRESENTE_NO_EXTRATO[m.presente] : NOME_DO_MOVIMENTO[m.tipo]}
                  {m.pedidoId !== null && ` (pedido ${m.pedidoId})`}
                  {m.venceEm && <span className="lo-suave"> (vencem em {m.venceEm})</span>}
                </td>
                <td className={m.pontos < 0 ? "lo-extrato__sai" : "lo-extrato__entra"}>{m.pontos > 0 ? `+${m.pontos.toLocaleString("pt-BR")}` : m.pontos.toLocaleString("pt-BR")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="lo-suave">Nenhum movimento ainda.</p>
      )}
      <details className="lo-clube-detalhe" data-testid="regras-dos-pontos">
        <summary>Regras dos pontos</summary>
        <ul>
          {pontos.regras.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="lo-suave">{TEXTOS_DOS_PONTOS_PROVISORIOS}</p>
      </details>
    </div>
  );
}

/**
 * Os prêmios para trocar (parte 4 da 0072): o nome, os pontos e se dá para trocar com o saldo de agora. A troca é feita no
 * carrinho do cardápio ("Trocar pontos"); aqui só se mostra (quem confere tudo é o servidor, de novo no "Pagar").
 */
function PremiosNaConta({ premios, saldo, cortesia, presentes }: { premios: PremiosDaConta; saldo: number; cortesia: CortesiaDeAniversario | null; presentes: PresenteDeDescontoNaConta[] }) {
  return (
    <div className="lo-form" data-testid="premios-do-clube">
      <h3>Prêmios</h3>
      {/* Responsável, 24/12/2026: troca só para consumir ou retirar na loja; a cortesia só quando pedida (no carrinho). */}
      <p className="lo-suave" data-testid="premios-so-na-loja-conta">{PREMIOS_SO_NA_LOJA}</p>
      {cortesia && (
        <p className="lo-aviso-forte" data-testid="cortesia-na-conta">
          {TEXTO_DA_CORTESIA(textoDosPontos(cortesia.pontos), `${cortesia.ate.slice(8, 10)}/${cortesia.ate.slice(5, 7)}`)} Peça no carrinho, no botão &quot;Quero minha cortesia de aniversário&quot;.
        </p>
      )}
      {!premios.podeTrocar ? (
        <p className="lo-suave">A troca de pontos não está disponível agora.</p>
      ) : premios.premios.length === 0 ? (
        <p className="lo-suave">Ainda não há prêmios para trocar.</p>
      ) : (
        <ul className="lo-premios">
          {premios.premios.map((p) => (
            <li key={p.id} data-testid={`premio-${p.id}`}>
              <strong>{p.nome}</strong> <span>{textoDosPontos(p.pontos)}</span>
              {p.descricao && <span className="lo-suave"> {p.descricao}</span>}
              <span className="lo-suave" data-testid="situacao-do-premio">
                {" "}
                {!p.disponivel ? `(${p.motivo ?? "indisponível agora"})` : saldo >= p.pontos ? "(dá para trocar no carrinho)" : `(faltam ${textoDosPontos(p.pontos - Math.max(saldo, 0))})`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {presentes.length > 0 && (
        <div data-testid="presentes-de-desconto-na-conta">
          <h4>Seus presentes</h4>
          <ul className="lo-premios">
            {presentes.map((p) => (
              <li key={p.id} data-testid={`presente-na-conta-${p.id}`}>
                <strong>{p.nome}</strong> <span>{p.texto}</span>
                <span className="lo-suave">
                  {" "}
                  (até {p.ate.slice(8, 10)}/{p.ate.slice(5, 7)}; use no carrinho de um pedido para retirar na loja ou no pedido pelo QR Code da mesa)
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="lo-clube-detalhe" data-testid="regras-dos-premios">
        <summary>Regras dos prêmios</summary>
        <ul>
          {premios.regras.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="lo-suave">{TEXTOS_DOS_PREMIOS_PROVISORIOS}</p>
      </details>
    </div>
  );
}

/** CEP e endereço, com a busca pelo CEP (o servidor responde; sem resposta, a pessoa digita). */
function CamposDoEndereco({ cep, setCep, end, setEnd, buscaDeCep, ocupado }: { cep: string; setCep: (v: string) => void; end: Endereco; setEnd: (e: Endereco) => void; buscaDeCep: boolean; ocupado: boolean }) {
  const [buscando, setBuscando] = useState(false);
  const [aviso, setAviso] = useState("");
  async function buscar() {
    setBuscando(true);
    setAviso("");
    const r = await chamar<{ rua: string; bairro: string; cidade: string; uf: string }>("/api/loja/conta/cep", { cep });
    setBuscando(false);
    if (r.ok && r.dados) setEnd({ ...end, rua: r.dados.rua || end.rua, bairro: r.dados.bairro || end.bairro, cidade: r.dados.cidade, uf: r.dados.uf });
    else setAviso(r.mensagem);
  }
  const campo = (rotulo: string, k: keyof Endereco, extra: { maxLength: number; autoComplete?: string; obrigatorio?: boolean }) => (
    <label className="lo-campo">
      {rotulo}
      <input className="lo-entrada" maxLength={extra.maxLength} autoComplete={extra.autoComplete} required={extra.obrigatorio !== false} value={end[k]} onChange={(e) => setEnd({ ...end, [k]: e.target.value })} />
    </label>
  );
  return (
    <fieldset className="lo-grupo">
      <legend>Endereço</legend>
      <div className="lo-clube-cep">
        <label className="lo-campo">
          CEP
          <input className="lo-entrada" inputMode="numeric" autoComplete="postal-code" maxLength={9} required value={cep} onChange={(e) => setCep(e.target.value)} />
        </label>
        {buscaDeCep && (
          <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado || buscando || cep.replace(/\D/g, "").length !== 8} onClick={() => void buscar()}>
            {buscando ? "Buscando…" : "Buscar endereço"}
          </button>
        )}
      </div>
      {aviso && (
        <p className="lo-aviso" role="status" data-testid="aviso-do-cep">
          {aviso}
        </p>
      )}
      {campo("Rua", "rua", { maxLength: 120, autoComplete: "address-line1" })}
      {campo("Número", "numero", { maxLength: 10 })}
      {campo("Complemento (opcional)", "complemento", { maxLength: 60, autoComplete: "address-line2", obrigatorio: false })}
      {campo("Bairro", "bairro", { maxLength: 80 })}
      {campo("Cidade", "cidade", { maxLength: 80, autoComplete: "address-level2" })}
      <label className="lo-campo">
        Estado (UF)
        <select className="lo-entrada" value={end.uf} onChange={(e) => setEnd({ ...end, uf: e.target.value })}>
          {UFS.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
      </label>
    </fieldset>
  );
}

/** As alergias (dado sensível): a lista da casa e "outra"; com alguma marcada, o aceite próprio aparece destacado. */
function CamposDasAlergias({ clube, marcadas, setMarcadas, outra, setOutra, aceite, setAceite }: {
  clube: ClubeDaConta;
  marcadas: string[];
  setMarcadas: (v: string[]) => void;
  outra: boolean;
  setOutra: (v: boolean) => void;
  aceite: boolean;
  setAceite: (v: boolean) => void;
}) {
  const alguma = marcadas.length > 0 || outra;
  return (
    <fieldset className="lo-grupo" data-testid="alergias">
      <legend>Alergias (opcional)</legend>
      <p className="lo-suave">Marque o que você evita. Serve só para avisar você no cardápio e a equipe no preparo do seu pedido.</p>
      <div className="lo-clube-alergias">
        {clube.alergenicosDaCasa.map((a) => (
          <label key={a.codigo} className="lo-opcao">
            <input type="checkbox" checked={marcadas.includes(a.codigo)} onChange={(e) => setMarcadas(e.target.checked ? [...marcadas, a.codigo] : marcadas.filter((c) => c !== a.codigo))} />
            {a.nome}
          </label>
        ))}
        <label className="lo-opcao">
          <input type="checkbox" checked={outra} onChange={(e) => setOutra(e.target.checked)} />
          Outra alergia
        </label>
      </div>
      {alguma && (
        <div className="lo-clube-sensivel">
          <label className="lo-opcao lo-opcao--texto">
            <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} data-testid="aceite-alergias" />
            {TEXTO_DO_ACEITE_DAS_ALERGIAS}
          </label>
          <p className="lo-suave">{TEXTOS_PROVISORIOS}</p>
        </div>
      )}
    </fieldset>
  );
}

function EntrarNoClube({ clube, ocupado, agir }: { clube: ClubeDaConta; ocupado: boolean; agir: Agir }) {
  const [cpf, setCpf] = useState("");
  const [nascimento, setNascimento] = useState("");
  const [cep, setCep] = useState("");
  const [end, setEnd] = useState<Endereco>(VAZIO);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [outra, setOutra] = useState(false);
  const [aceiteAlergias, setAceiteAlergias] = useState(false);
  const [ofertas, setOfertas] = useState(false);
  const [aceite, setAceite] = useState(false);
  const alergias: AlergiasDoMembro | null = marcadas.length || outra ? { alergenicos: marcadas, outra } : null;

  function enviar(e: FormEvent) {
    e.preventDefault();
    void agir(
      "clube-entrar",
      {
        cpf,
        nascimento,
        cep,
        endereco: paraEnviar(end),
        ...(alergias ? { alergias } : {}),
        aceites: {
          clube: VERSAO_DO_ACEITE_DO_CLUBE,
          ...(alergias && aceiteAlergias ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}),
          ...(ofertas ? { ofertas: VERSAO_DO_ACEITE_DAS_OFERTAS } : {}),
        },
      },
      "Pronto: você está no Clube E-MOTION.",
    );
  }

  return (
    <form className="lo-form" onSubmit={enviar} data-testid="entrar-no-clube">
      <p>
        {clube.desconto ? (
          <>
            Membro do Clube tem <strong data-testid="desconto-do-clube">{clube.desconto}</strong> nos pedidos feitos aqui, logado.
          </>
        ) : (
          "Membro do Clube junta benefícios nos pedidos feitos aqui, logado."
        )}{" "}
        É opcional: sem o Clube você pede normalmente.
      </p>
      <label className="lo-campo">
        CPF
        <input className="lo-entrada" inputMode="numeric" autoComplete="off" maxLength={14} required value={cpf} onChange={(e) => setCpf(e.target.value)} />
      </label>
      <label className="lo-campo">
        Data de nascimento
        <input className="lo-entrada" type="date" required value={nascimento} onChange={(e) => setNascimento(e.target.value)} />
      </label>
      <p className="lo-suave">O Clube é para quem tem 18 anos ou mais.</p>
      <CamposDoEndereco cep={cep} setCep={setCep} end={end} setEnd={setEnd} buscaDeCep={clube.buscaDeCep} ocupado={ocupado} />
      <CamposDasAlergias clube={clube} marcadas={marcadas} setMarcadas={setMarcadas} outra={outra} setOutra={setOutra} aceite={aceiteAlergias} setAceite={setAceiteAlergias} />
      <label className="lo-opcao lo-opcao--texto">
        <input type="checkbox" checked={ofertas} onChange={(e) => setOfertas(e.target.checked)} data-testid="aceite-ofertas" />
        {TEXTO_DO_ACEITE_DAS_OFERTAS} (opcional)
      </label>
      <details className="lo-clube-detalhe" data-testid="regras-dos-pontos-antes">
        <summary>Regras dos pontos</summary>
        <ul>
          {clube.regrasDosPontos.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p className="lo-suave">{TEXTOS_DOS_PONTOS_PROVISORIOS}</p>
      </details>
      <label className="lo-opcao lo-opcao--texto">
        <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} data-testid="aceite-clube" />
        {TEXTO_DO_ACEITE_DO_CLUBE}
      </label>
      <p className="lo-suave">
        {TEXTOS_PROVISORIOS}{" "}
        <a href={ENDERECO_DA_PRIVACIDADE} target="_blank" rel="noopener noreferrer">
          Política de privacidade
        </a>
      </p>
      <button type="submit" className="lo-botao" disabled={ocupado || !aceite || (!!alergias && !aceiteAlergias)}>
        Entrar no Clube
      </button>
    </form>
  );
}

function Membro({ clube, membro, ocupado, agir }: { clube: ClubeDaConta; membro: NonNullable<ClubeDaConta["membro"]>; ocupado: boolean; agir: Agir }) {
  const [cep, setCep] = useState(cepNaTela(membro.cep));
  const [end, setEnd] = useState<Endereco>(doMembro(membro.endereco));
  const [marcadas, setMarcadas] = useState<string[]>(membro.alergias?.alergenicos ?? []);
  const [outra, setOutra] = useState(membro.alergias?.outra ?? false);
  const [aceiteAlergias, setAceiteAlergias] = useState(false);
  const [sair, setSair] = useState(false);
  // O código do Clube para o pedido com o atendente (parte 5b da 0072; decisão de 25/12/2026: só o aviso de alergia e a
  // cortesia): 6 números, vale 5 minutos, uma vez.
  const [codigo, setCodigo] = useState<{ codigo: string; minutos: number } | null>(null);
  const nomes = new Map(clube.alergenicosDaCasa.map((a) => [a.codigo, a.nome]));
  const alergiasNaTela = membro.alergias ? [...membro.alergias.alergenicos.map((c) => nomes.get(c) ?? c), ...(membro.alergias.outra ? ["outra alergia"] : [])] : [];

  return (
    <div className="lo-form" data-testid="membro-do-clube">
      <p>
        Você está no Clube desde {dataNaTela(membro.entrouEm.slice(0, 10))}.{" "}
        {clube.aberto && clube.desconto ? (
          <>
            Desconto de <strong data-testid="desconto-do-clube">{clube.desconto}</strong>: aparece no resumo do pedido.
          </>
        ) : (
          "O Clube está pausado agora: o desconto volta quando a loja ligar de novo."
        )}
      </p>
      <section className="lo-clube-codigo" aria-label="Código do Clube na loja" data-testid="codigo-do-clube">
        <p className="lo-suave" data-testid="codigo-do-clube-para-que">
          {TEXTO_DO_CODIGO_COM_O_ATENDENTE}
        </p>
        {codigo ? (
          <p>
            <strong className="lo-clube-codigo__numero" data-testid="codigo-do-clube-numero">
              {codigo.codigo.slice(0, 3)} {codigo.codigo.slice(3)}
            </strong>{" "}
            <span className="lo-suave">Vale {codigo.minutos} minutos e serve uma vez.</span>
          </p>
        ) : null}
        <button
          type="button"
          className="lo-botao lo-botao--secundario"
          disabled={ocupado}
          // O código não muda a conta: sem a releitura, ele continua na tela (B2 da 2ª revisão do PR 814).
          onClick={() => void agir<{ codigo: string; minutos: number }>("clube-codigo", {}, "", "", () => true).then((r) => r.ok && r.dados && setCodigo(r.dados))}
        >
          {codigo ? "Mostrar outro código" : "Mostrar meu código do Clube"}
        </button>
      </section>
      <dl className="lo-clube-dados">
        <dt>CPF</dt>
        <dd data-testid="cpf-do-membro">{membro.cpf}</dd>
        <dt>Nascimento</dt>
        <dd>{dataNaTela(membro.nascimento)}</dd>
        <dt>Endereço</dt>
        <dd data-testid="endereco-do-membro">
          {membro.endereco.rua}, {membro.endereco.numero}
          {membro.endereco.complemento ? `, ${membro.endereco.complemento}` : ""} · {membro.endereco.bairro} · {membro.endereco.cidade}/{membro.endereco.uf} · CEP {cepNaTela(membro.cep)}
        </dd>
        <dt>Alergias</dt>
        <dd data-testid="alergias-do-membro">{alergiasNaTela.length ? alergiasNaTela.join(", ") : "Nenhuma guardada"}</dd>
        <dt>Ofertas por notificação</dt>
        <dd data-testid="ofertas-do-membro">{membro.ofertas ? "Ligadas" : "Desligadas"}</dd>
      </dl>
      <p className="lo-suave">Para corrigir o CPF ou a data de nascimento, saia do Clube e entre de novo.</p>

      <details className="lo-clube-detalhe">
        <summary>Corrigir o endereço</summary>
        <form
          className="lo-form"
          onSubmit={(e) => {
            e.preventDefault();
            void agir("clube-endereco", { cep, endereco: paraEnviar(end) }, "Endereço do Clube salvo.");
          }}
        >
          <CamposDoEndereco cep={cep} setCep={setCep} end={end} setEnd={setEnd} buscaDeCep={clube.buscaDeCep} ocupado={ocupado} />
          <button type="submit" className="lo-botao lo-botao--secundario" disabled={ocupado}>
            Salvar o endereço
          </button>
        </form>
      </details>

      <details className="lo-clube-detalhe">
        <summary>{membro.alergias ? "Mudar as alergias" : "Guardar alergias"}</summary>
        <form
          className="lo-form"
          onSubmit={(e) => {
            e.preventDefault();
            void agir("clube-alergias", { alergias: { alergenicos: marcadas, outra }, versao: VERSAO_DO_ACEITE_DAS_ALERGIAS }, "Alergias salvas.").then((r) => r.ok && setAceiteAlergias(false));
          }}
        >
          <CamposDasAlergias clube={clube} marcadas={marcadas} setMarcadas={setMarcadas} outra={outra} setOutra={setOutra} aceite={aceiteAlergias} setAceite={setAceiteAlergias} />
          <button type="submit" className="lo-botao lo-botao--secundario" disabled={ocupado || !(marcadas.length || outra) || !aceiteAlergias}>
            Salvar as alergias
          </button>
        </form>
      </details>
      {membro.alergias && (
        <button
          type="button"
          className="lo-botao lo-botao--secundario"
          disabled={ocupado}
          onClick={() =>
            void agir("clube-alergias", { alergias: null }, "Alergias apagadas.").then((r) => {
              if (r.ok) {
                setMarcadas([]);
                setOutra(false);
              }
            })
          }
        >
          Tirar minhas alergias
        </button>
      )}

      {membro.ofertas ? (
        <>
          {/* Parte 6b da 0072: as ofertas chegam só nos aparelhos em que a pessoa ligar (a permissão só no toque). */}
          <OfertasNoCelular />
          <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado} onClick={() => void agir("clube-ofertas", { ofertas: false }, "Ofertas desligadas.")}>
            Desligar as ofertas
          </button>
        </>
      ) : (
        <div className="lo-form">
          <p className="lo-suave">{TEXTO_DO_ACEITE_DAS_OFERTAS}</p>
          <button type="button" className="lo-botao lo-botao--secundario" disabled={ocupado} onClick={() => void agir("clube-ofertas", { ofertas: true, versao: VERSAO_DO_ACEITE_DAS_OFERTAS }, "Ofertas ligadas.")}>
            Ligar as ofertas
          </button>
        </div>
      )}

      <label className="lo-opcao lo-opcao--texto">
        <input type="checkbox" checked={sair} onChange={(e) => setSair(e.target.checked)} data-testid="confirmar-sair-do-clube" />
        Quero sair do Clube: CPF, nascimento, endereço do Clube e alergias são apagados. A conta continua.
      </label>
      <button type="button" className="lo-botao lo-botao--perigo" disabled={ocupado || !sair} onClick={() => void agir("clube-sair", { confirmar: true }, "Você saiu do Clube.")}>
        Sair do Clube
      </button>
    </div>
  );
}
