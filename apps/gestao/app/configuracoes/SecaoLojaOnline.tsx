"use client";

/**
 * Seção Loja online (E26 parte 1, decisão 0051; RC-08), nas Configurações num lugar só (decisão 0042, parte 8). Lê em
 * GET /api/loja-online e grava pelas rotas da loja online (delivery.configurar: sócios, administrador e gerente; o
 * servidor confere de novo):
 * - formas de receber, pedido mínimo, frete grátis, limite por faixa e prazo a mais entram juntos na barra "Alterações
 *   não salvas" (POST /api/loja-online/regras);
 * - cada bairro (nome, taxa, tempo de entrega, ativo) grava na hora pela gaveta (POST /api/loja-online/bairros);
 * - a pausa do delivery é a de sempre (POST /api/horarios/pausas, canal delivery), na hora;
 * - os horários do delivery ficam em "Loja e horários" (um link leva até lá).
 * O pagamento online é da E27: aqui só aparece como "Em breve". Nada desta tela cria pedido.
 * Pagar na entrega (E29 parte 5, decisão 0073, H60 e H62): a chave geral e os limites contra pedido falso gravam na hora
 * (POST /api/loja-online/pagar-na-entrega); só os sócios e o programador mudam (os outros veem como está).
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { FAIXAS_DE_MINUTOS, type BairroNaGestao, type ConfigDaLojaOnline, type FaixaDeMinutos, type LojaOnlineNaGestao } from "@erp/dominio/loja-online";
import { centavosDoTexto } from "@erp/dominio/produtos";
import type { ParaDecidirDoPagarNaEntrega, SuspensaoDoPagarNaEntrega } from "@erp/dominio/entregas-na-entrega";
import { chamar } from "../chamar";
import { Campo, Marcador, Selecao } from "../Campo";
import { formatarDataHora } from "../formatar";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { Bloco, emFrase, ErroDaLeitura, usarAvisoRapido, usarPendencia } from "./contexto";

const emTexto = (c: number) => reais(c).replace("R$ ", "");
const hora = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });

type Formulario = { entrega: boolean; retirada: boolean; pagamento: boolean; abertos: string; unidades: string; porcento: string; geral: string; minimo: string; freteGratis: string; limite: string; faixa: FaixaDeMinutos; prazo: string };
const doServidor = (c: ConfigDaLojaOnline): Formulario => ({
  entrega: c.aceitaEntrega,
  retirada: c.aceitaRetirada,
  pagamento: c.pagamentoOnline,
  abertos: String(c.abertosPorCliente),
  unidades: String(c.unidadesPorPedido),
  porcento: String(c.porcentoDoLivre),
  geral: String(c.porcentoGeralDoLivre),
  minimo: c.pedidoMinimoCentavos ? emTexto(c.pedidoMinimoCentavos) : "",
  freteGratis: c.freteGratisAcimaCentavos === null ? "" : emTexto(c.freteGratisAcimaCentavos),
  limite: c.limitePorFaixa === null ? "" : String(c.limitePorFaixa),
  faixa: c.faixaMinutos,
  prazo: String(c.prazoExtraMin),
});

/** Texto digitado em número para o servidor: vazio vira o padrão; o que não é número vai como veio (o servidor explica). */
const inteiro = (v: string, vazio: number | null): number | null | string => {
  const t = v.trim();
  if (!t) return vazio;
  return /^\d{1,6}$/.test(t) ? Number(t) : t;
};

export function LojaOnline() {
  const [dados, setDados] = useState<LojaOnlineNaGestao | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [erros, setErros] = useState<{ receber?: string; pagamento?: string; minimo?: string; frete?: string; limite?: string; prazo?: string }>({});
  const [erroBairro, setErroBairro] = useState("");
  const [erroPausa, setErroPausa] = useState("");
  const [gaveta, setGaveta] = useState<{ bairro?: BairroNaGestao } | null>(null);
  const [pausar, setPausar] = useState(false);
  const avisar = usarAvisoRapido();

  /** Dados novos do servidor: as regras só voltam ao formulário se a pessoa não estiver mexendo nelas. */
  const aplicar = useCallback((d: LojaOnlineNaGestao, regrasTambem: boolean) => {
    setDados(d);
    if (regrasTambem) {
      setForm(doServidor(d.config));
      setErros({});
    }
  }, []);
  const carregar = useCallback(
    async (vivo: () => boolean = () => true, regrasTambem = true) => {
      setErroGeral("");
      const r = await chamar<LojaOnlineNaGestao>("/api/loja-online");
      if (!vivo()) return;
      if (r.ok && r.dados) aplicar(r.dados, regrasTambem);
      else setErroGeral(r.mensagem);
    },
    [aplicar],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const base = dados ? doServidor(dados.config) : null;
  const partes =
    base && form
      ? ([
          (form.entrega !== base.entrega || form.retirada !== base.retirada) && "Formas de receber",
          (form.pagamento !== base.pagamento || form.abertos.trim() !== base.abertos || form.unidades.trim() !== base.unidades || form.porcento.trim() !== base.porcento || form.geral.trim() !== base.geral) &&
            "Pagamento online",
          centavosDoTexto(form.minimo || "0") !== centavosDoTexto(base.minimo || "0") && "Pedido mínimo",
          (form.freteGratis.trim() ? centavosDoTexto(form.freteGratis) : null) !== (base.freteGratis ? centavosDoTexto(base.freteGratis) : null) && "Frete grátis",
          (form.limite.trim() !== base.limite || form.faixa !== base.faixa) && "Limite de pedidos",
          form.prazo.trim() !== base.prazo && "Prazo a mais",
        ].filter(Boolean) as string[])
      : [];

  async function salvarRegras(): Promise<boolean> {
    if (!form) return false;
    const novos: typeof erros = {};
    const minimo = form.minimo.trim() ? centavosDoTexto(form.minimo) : 0;
    if (minimo === null) novos.minimo = "Digite o valor em reais, como 30,00 (vazio: sem mínimo).";
    const frete = form.freteGratis.trim() ? centavosDoTexto(form.freteGratis) : null;
    if (form.freteGratis.trim() && frete === null) novos.frete = "Digite o valor em reais, como 80,00 (vazio: nunca).";
    if (!form.entrega && !form.retirada) novos.receber = "Escolha entrega, retirada ou as duas. Para parar de vender por um tempo, use a pausa.";
    setErros(novos);
    if (Object.keys(novos).length) return false;
    const r = await chamar<LojaOnlineNaGestao>("/api/loja-online/regras", "POST", {
      aceitaEntrega: form.entrega,
      aceitaRetirada: form.retirada,
      pedidoMinimoCentavos: minimo,
      freteGratisAcimaCentavos: frete,
      limitePorFaixa: inteiro(form.limite, null),
      faixaMinutos: form.faixa,
      prazoExtraMin: inteiro(form.prazo, 0),
      pagamentoOnline: form.pagamento,
      abertosPorCliente: inteiro(form.abertos, 2),
      unidadesPorPedido: inteiro(form.unidades, 30),
      porcentoDoLivre: inteiro(form.porcento, 50),
      porcentoGeralDoLivre: inteiro(form.geral, 80),
    });
    if (!r.ok || !r.dados) {
      // O erro aparece no bloco a que ele se refere.
      const m = r.mensagem;
      setErros(/aguardando|unidades|estoque livre/i.test(m) ? { pagamento: m } : /mínimo/i.test(m) ? { minimo: m } : /frete/i.test(m) ? { frete: m } : /limite|faixa/i.test(m) ? { limite: m } : /prazo/i.test(m) ? { prazo: m } : { receber: m });
      return false;
    }
    aplicar(r.dados, true);
    return true;
  }
  usarPendencia("loja-online-regras", `Loja online: ${emFrase(partes)}`, partes.length > 0, salvarRegras, () => {
    if (dados) aplicar(dados, true);
  });

  async function retomar(id: number) {
    setErroPausa("");
    const r = await chamar("/api/horarios/pausas/retomar", "POST", { id });
    if (!r.ok) return setErroPausa(r.mensagem);
    await carregar(() => true, false);
    avisar("Loja online retomada.");
  }

  if (erroGeral && !dados) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />;
  if (!dados || !form) return <p className="cfg-carregando">Carregando a loja online...</p>;
  const mudar = (m: Partial<Formulario>) => setForm((f) => (f ? { ...f, ...m } : f));
  const ativos = dados.bairros.filter((b) => b.ativo);
  const desativados = dados.bairros.filter((b) => !b.ativo);
  const linhaDoBairro = (b: BairroNaGestao) => (
    <li key={b.id} className={["cfg-linha", !b.ativo && "cfg-linha--inativa"].filter(Boolean).join(" ")} data-testid={`bairro-${b.id}`}>
      <span className="cfg-linha__nome">{b.nome}</span>
      <span className="lo-bairro__valor">{b.taxaCentavos ? reais(b.taxaCentavos) : "Grátis"}</span>
      <span className="lo-bairro__valor">{b.minutosEntrega} min</span>
      <SeloDeSituacao situacao={b.ativo ? "ok" : "inativo"}>{b.ativo ? "Atende" : "Desativado"}</SeloDeSituacao>
      <Botao variante="secundario" aria-label={`Mudar ${b.nome}`} onClick={() => setGaveta({ bairro: b })}>
        Mudar
      </Botao>
    </li>
  );

  return (
    <>
      {erroGeral && <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />}
      <Bloco id="loja-online-agora" titulo="Loja online agora" explicacao="Se a loja online está recebendo pedidos neste momento, pelo horário do delivery e pela pausa. O pagamento online chega na próxima etapa.">
        <div className="cfg-leitura" data-testid="loja-online-agora">
          <p className="cfg-leitura__valor">
            <SeloDeSituacao situacao={dados.agora.aberta ? "ok" : "atencao"}>{dados.agora.aberta ? "Aberta" : "Fechada"}</SeloDeSituacao> {dados.agora.texto}
          </p>
          <p className="cfg-leitura__quem">
            {dados.pedidosNaFaixa === 1 ? "1 pedido do delivery" : `${dados.pedidosNaFaixa} pedidos do delivery`} desde as {hora(dados.faixaComecou)}
            {dados.config.limitePorFaixa !== null ? ` (limite: ${dados.config.limitePorFaixa} a cada ${dados.config.faixaMinutos} min).` : "."}
          </p>
          <p className="cfg-leitura__quem">
            Os dias e horários do delivery ficam em <a href="/configuracoes?secao=loja&tela=horarios">Loja e horários</a>.
          </p>
        </div>
      </Bloco>

      <Bloco
        id="loja-online-pausa"
        titulo="Pausar a loja online"
        explicacao="Para parar de receber pedidos online por um tempo (chuva, cozinha cheia). O balcão e as mesas continuam vendendo. Vale na hora."
        erro={erroPausa}
      >
        <div className="hor-no-bloco" data-testid="loja-online-pausas">
          {dados.pausas.length === 0 ? (
            <p className="hor-vazio">A loja online não está pausada.</p>
          ) : (
            <ul className="cfg-linhas">
              {dados.pausas.map((p) => (
                <li key={p.id} className="cfg-linha" data-testid={`pausa-online-${p.id}`}>
                  <span className="cfg-linha__nome">
                    {p.motivo}
                    <span className="cfg-nota"> {p.ate ? `até ${hora(p.ate)}` : "até alguém retomar"}, por {p.por}</span>
                  </span>
                  {dados.podePausar && (
                    <Botao variante="secundario" onClick={() => void retomar(p.id)}>
                      Retomar
                    </Botao>
                  )}
                </li>
              ))}
            </ul>
          )}
          {dados.podePausar && (
            <div className="cfg-botoes">
              <Botao variante="secundario" onClick={() => setPausar(true)}>
                <Icone nome="relogio" />
                Pausar a loja online
              </Botao>
            </div>
          )}
        </div>
      </Bloco>

      <Bloco id="loja-online-receber" titulo="Formas de receber" explicacao="Como o cliente recebe o pedido online. Para parar tudo por um tempo, use a pausa." erro={erros.receber}>
        <Marcador
          rotulo="Entrega no endereço"
          explicacao="O cliente escolhe o bairro da lista abaixo e paga a taxa dele."
          exemplo="Ligada: aparece a opção Entrega."
          checked={form.entrega}
          onChange={(e) => mudar({ entrega: e.target.checked })}
          data-testid="lo-entrega"
        />
        <Marcador
          rotulo="Retirar na loja"
          explicacao="O cliente busca no balcão, sem taxa."
          exemplo="Ligada: aparece a opção Retirar na loja."
          checked={form.retirada}
          onChange={(e) => mudar({ retirada: e.target.checked })}
          data-testid="lo-retirada"
        />
      </Bloco>

      <Bloco
        id="loja-online-pagamento"
        titulo="Pagamento online"
        explicacao="O cliente paga por Pix (ou cartão) na própria loja online. O pedido só vai para a cozinha quando o banco confirma o pagamento. Com convênio em que a empresa paga, a parte dela vai para a fatura do mês. Funciona quando o servidor tem um provedor de pagamento ligado."
        erro={erros.pagamento}
      >
        <Marcador
          rotulo="Aceitar pagamento online"
          explicacao="Desligado: a loja mostra o pedido e o total, mas não recebe pedidos."
          exemplo="Ligado: aparece o botão Pagar com Pix."
          checked={form.pagamento}
          onChange={(e) => mudar({ pagamento: e.target.checked })}
          data-testid="lo-pagamento-online"
        />
        <Campo
          rotulo="Pedidos esperando o pagamento, por cliente"
          explicacao="Quantos pedidos sem pagar o mesmo telefone, conta ou internet pode ter ao mesmo tempo."
          exemplo="2"
          inputMode="numeric"
          className="cfg-minutos"
          value={form.abertos}
          onChange={(e) => mudar({ abertos: e.target.value })}
          data-testid="lo-abertos"
        />
        <Campo
          rotulo="Unidades por pedido online"
          explicacao="Pedido maior que isso fala com a loja."
          exemplo="30"
          inputMode="numeric"
          className="cfg-minutos"
          value={form.unidades}
          onChange={(e) => mudar({ unidades: e.target.value })}
          data-testid="lo-unidades"
        />
        <Campo
          rotulo="Parte do estoque livre que um pedido online pode reservar (%)"
          explicacao="Um pedido esperando o pagamento não segura mais que isso do que está livre de cada ingrediente."
          exemplo="50"
          inputMode="numeric"
          className="cfg-minutos"
          value={form.porcento}
          onChange={(e) => mudar({ porcento: e.target.value })}
          data-testid="lo-porcento"
        />
        <Campo
          rotulo="Parte do estoque livre que todos os pedidos online juntos podem reservar (%)"
          explicacao="Somados, os pedidos esperando o pagamento não seguram mais que isso do que está livre de cada ingrediente. O resto fica para o balcão e as mesas."
          exemplo="80"
          inputMode="numeric"
          className="cfg-minutos"
          value={form.geral}
          onChange={(e) => mudar({ geral: e.target.value })}
          data-testid="lo-porcento-geral"
        />
      </Bloco>

      <Bloco id="loja-online-minimo" titulo="Pedido mínimo" explicacao="Valor mínimo dos produtos (sem a taxa de entrega) para fechar o pedido online. Vazio: sem mínimo." erro={erros.minimo}>
        <Campo
          rotulo="Pedido mínimo (R$)"
          explicacao="Vazio: sem mínimo."
          exemplo="30,00"
          inputMode="decimal"
          className="cfg-dinheiro"
          prefixo="R$"
          value={form.minimo}
          onChange={(e) => mudar({ minimo: e.target.value })}
          data-testid="lo-minimo"
        />
      </Bloco>

      <Bloco id="loja-online-frete" titulo="Frete grátis" explicacao="A partir deste valor em produtos, a entrega sai sem taxa em qualquer bairro atendido. Vazio: nunca." erro={erros.frete}>
        <Campo
          rotulo="Frete grátis a partir de (R$)"
          explicacao="Vazio: a taxa do bairro vale sempre."
          exemplo="80,00"
          inputMode="decimal"
          className="cfg-dinheiro"
          prefixo="R$"
          value={form.freteGratis}
          onChange={(e) => mudar({ freteGratis: e.target.value })}
          data-testid="lo-frete"
        />
      </Bloco>

      <Bloco
        id="loja-online-limite"
        titulo="Limite de pedidos por faixa"
        explicacao="Quantos pedidos do delivery a cozinha aceita a cada faixa de horário. Passou do limite, a loja online pede para o cliente tentar na faixa seguinte. Vazio: sem limite."
        erro={erros.limite}
      >
        <div className="cfg-fiscal__par">
          <Campo
            rotulo="Pedidos por faixa"
            explicacao="Vazio: sem limite."
            exemplo="12"
            inputMode="numeric"
            maxLength={3}
            className="cfg-minutos"
            value={form.limite}
            onChange={(e) => mudar({ limite: e.target.value })}
            data-testid="lo-limite"
          />
          <Selecao
            rotulo="Faixa de"
            explicacao="O tamanho de cada faixa de horário."
            exemplo="30 minutos: das 12:00 às 12:30, das 12:30 às 13:00..."
            opcoes={FAIXAS_DE_MINUTOS.map((m) => ({ valor: String(m), texto: `${m} minutos` }))}
            value={String(form.faixa)}
            onChange={(e) => mudar({ faixa: Number(e.target.value) as FaixaDeMinutos })}
            data-testid="lo-faixa"
          />
        </div>
      </Bloco>

      <Bloco id="loja-online-prazo" titulo="Prazo a mais" explicacao="Minutos somados à previsão que o cliente vê (a previsão já vem da fila real da cozinha e do tempo de entrega do bairro)." erro={erros.prazo}>
        <Campo
          rotulo="Prazo a mais (minutos)"
          explicacao="0 a 180. Use em dia de chuva ou de cozinha cheia."
          exemplo="10"
          inputMode="numeric"
          maxLength={3}
          className="cfg-minutos"
          sufixo="min"
          value={form.prazo}
          onChange={(e) => mudar({ prazo: e.target.value })}
          data-testid="lo-prazo"
        />
      </Bloco>

      <Bloco
        id="loja-online-bairros"
        titulo="Bairros atendidos"
        explicacao="A área de entrega: cada bairro com a taxa e o tempo do motoboy até lá. Endereço em bairro fora da lista não pode pedir entrega. Desativar tira o bairro da loja online; nada se apaga."
        largo
        erro={erroBairro}
        acao={
          <Botao variante="secundario" onClick={() => setGaveta({})}>
            <Icone nome="mais" />
            Novo bairro
          </Botao>
        }
      >
        {dados.bairros.length === 0 ? (
          <p className="hor-vazio">Nenhum bairro ainda. Cadastre os bairros atendidos para a loja online fazer entregas.</p>
        ) : (
          <>
            <ul className="cfg-linhas" aria-label="Bairros atendidos" data-testid="bairros-ativos">
              {ativos.map(linhaDoBairro)}
            </ul>
            {desativados.length > 0 && (
              <div className="cfg-grupo" role="group" aria-label="Bairros desativados" data-testid="bairros-desativados">
                <p className="cfg-subtitulo">Desativados</p>
                <ul className="cfg-linhas">{desativados.map(linhaDoBairro)}</ul>
              </div>
            )}
          </>
        )}
      </Bloco>

      <Bloco
        id="loja-online-contas"
        titulo="Contas de clientes"
        explicacao="Quantos clientes criaram conta na loja online. Nome, e-mail e telefone ficam só com o cliente: ninguém na gestão vê. Cada cliente apaga a própria conta quando quiser."
      >
        <div className="cfg-leitura" data-testid="lo-contas">
          <p className="cfg-leitura__valor">{dados.contasDeClientes === 1 ? "1 conta" : `${dados.contasDeClientes} contas`}</p>
          <p className="cfg-leitura__quem">Sem lista de pessoas (decisão 0053).</p>
        </div>
      </Bloco>

      <Bloco id="loja-online-pagamento" titulo="Pagamento" explicacao="O pagamento online (Pix e cartão) chega na etapa seguinte, com a confirmação do provedor de pagamento. Até lá, a loja online mostra o pedido e o total, mas não recebe pedidos.">
        <ul className="cfg-linhas">
          <li className="cfg-linha" data-testid="lo-pagamento-online">
            <span className="cfg-linha__nome">Pagamento online</span>
            <SeloDeSituacao situacao="inativo">Em breve</SeloDeSituacao>
          </li>
        </ul>
      </Bloco>

      <PagarNaEntrega
        dados={dados}
        aoSalvo={(d) => {
          aplicar(d, false);
          avisar(d.config.pagarNaEntrega ? "Pagar na entrega ligado." : "Pagar na entrega desligado.");
        }}
      />

      <p className="lp-suave" data-testid="lo-quem">
        {dados.ultimaMudanca ? `Regras mudadas por último por ${dados.ultimaMudanca.por} em ${formatarDataHora(dados.ultimaMudanca.em)}.` : "Regras de fábrica: nunca mudaram."}
      </p>

      {gaveta && (
        <GavetaDoBairro
          bairro={gaveta.bairro}
          aoFechar={() => setGaveta(null)}
          aoSalvo={(d, nome, criado) => {
            setGaveta(null);
            setErroBairro("");
            aplicar(d, false);
            avisar(criado ? `Bairro ${nome} cadastrado.` : `Bairro ${nome} salvo.`);
          }}
        />
      )}
      {pausar && (
        <JanelaDaPausa
          aoFechar={() => setPausar(false)}
          aoSalvo={() => {
            setPausar(false);
            void carregar(() => true, false);
            avisar("Loja online pausada.");
          }}
        />
      )}
    </>
  );
}

/** Pagar na entrega: a chave geral (desligada por padrão) e os limites. Só os sócios mudam; grava na hora. */
function PagarNaEntrega({ dados, aoSalvo }: { dados: LojaOnlineNaGestao; aoSalvo: (d: LojaOnlineNaGestao) => void }) {
  const c = dados.config;
  const [ligado, setLigado] = useState(c.pagarNaEntrega);
  const [maximo, setMaximo] = useState(emTexto(c.naEntregaMaximoCentavos));
  const [antes, setAntes] = useState(String(c.naEntregaPedidosAntes));
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  useEffect(() => {
    setLigado(c.pagarNaEntrega);
    setMaximo(emTexto(c.naEntregaMaximoCentavos));
    setAntes(String(c.naEntregaPedidosAntes));
  }, [c.pagarNaEntrega, c.naEntregaMaximoCentavos, c.naEntregaPedidosAntes]);
  const pode = dados.podeMudarPagarNaEntrega;
  const mudou = ligado !== c.pagarNaEntrega || maximo !== emTexto(c.naEntregaMaximoCentavos) || antes !== String(c.naEntregaPedidosAntes);
  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const r = await chamar<LojaOnlineNaGestao>("/api/loja-online/pagar-na-entrega", "POST", {
      pagarNaEntrega: ligado,
      naEntregaMaximoCentavos: centavosDoTexto(maximo) ?? maximo,
      naEntregaPedidosAntes: inteiro(antes, 0),
    });
    setGravando(false);
    if (r.ok && r.dados) aoSalvo(r.dados);
    else setErro(r.mensagem);
  }
  return (
    <Bloco
      id="loja-online-pagar-na-entrega"
      titulo="Pagar na entrega"
      explicacao="O cliente paga ao motoboy, na porta: dinheiro (com troco), cartão ou Pix na maquininha. Nada é cobrado online; o caixa recebe do motoboy e marca Pago na prestação de contas. Só os sócios ligam."
    >
      <form className="cfg-grupo" onSubmit={(e) => void salvar(e)} data-testid="lo-pagar-na-entrega">
        <p className="cfg-linha">
          <span className="cfg-linha__nome">Agora</span>
          <SeloDeSituacao situacao={c.pagarNaEntrega ? "ok" : "inativo"}>{c.pagarNaEntrega ? "Ligado" : "Desligado"}</SeloDeSituacao>
        </p>
        <Marcador
          rotulo="Aceitar pagar na entrega"
          explicacao="Ligado: na entrega, o cliente com conta escolhe pagar ao motoboy. Desligado: só Pix e cartão online."
          exemplo="Desligado de fábrica."
          checked={ligado}
          disabled={!pode}
          onChange={(e) => setLigado(e.target.checked)}
          data-testid="lo-na-entrega-ligado"
        />
        <Campo
          rotulo="Valor máximo do pedido"
          explicacao="Pedidos acima deste valor só com pagamento online (contra pedido falso). De R$ 10,00 a R$ 1.000,00."
          exemplo="150,00"
          prefixo="R$"
          inputMode="decimal"
          value={maximo}
          disabled={!pode}
          onChange={(e) => setMaximo(e.target.value)}
          data-testid="lo-na-entrega-maximo"
        />
        <Campo
          rotulo="Pedidos concluídos antes"
          explicacao="Quantos pedidos concluídos (pagos e entregues) a conta precisa ter antes de poder pagar na entrega. 0: qualquer conta."
          exemplo="1"
          inputMode="numeric"
          value={antes}
          disabled={!pode}
          onChange={(e) => setAntes(e.target.value)}
          data-testid="lo-na-entrega-antes"
        />
        <p className="lp-suave">
          Sempre só para quem entrou na conta, um pedido em aberto por vez e com no máximo R$ 200,00 de troco. Um pedido não entregue ou
          cancelado suspende a conta e o telefone até um sócio liberar.
        </p>
        {!pode && <p className="lp-suave">Só os sócios (e o programador) mudam o pagar na entrega.</p>}
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        {pode && (
          <Botao type="submit" variante="secundario" disabled={!mudou || gravando} data-testid="lo-na-entrega-salvar">
            {gravando ? "Salvando…" : "Salvar pagar na entrega"}
          </Botao>
        )}
      </form>
      {pode && <ParaDecidir />}
      {pode && <ContasSuspensas />}
    </Bloco>
  );
}

/**
 * O Não entregue com "Outro motivo" (H79): não suspende sozinho; o sócio decide, com o motivo, se suspende a conta e o telefone
 * (aí vale como os outros incidentes, até liberar) ou não. Grava na hora.
 */
function ParaDecidir() {
  const [lista, setLista] = useState<ParaDecidirDoPagarNaEntrega[] | null>(null);
  const [aberta, setAberta] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const carregar = useCallback(async () => {
    const r = await chamar<ParaDecidirDoPagarNaEntrega[]>("/api/loja-online/pagar-na-entrega/para-decidir");
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  async function decidir(lojaPedidoId: number, suspender: boolean) {
    setErro("");
    const r = await chamar("/api/loja-online/pagar-na-entrega/decidir", "POST", { lojaPedidoId, suspender, motivo: motivo.trim() });
    if (!r.ok) return setErro(r.mensagem);
    setAberta(null);
    setMotivo("");
    setOk(suspender ? "Conta suspensa para pagar na entrega." : "Decidido: a conta continua podendo pagar na entrega.");
    void carregar();
  }
  if (lista && lista.length === 0 && !ok && !erro) return null;
  return (
    <div className="cfg-grupo" data-testid="lo-na-entrega-para-decidir">
      <p className="cfg-subtitulo">Não entregues por outro motivo: decida se suspende</p>
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <ul className="cfg-linhas">
        {lista?.map((x) => (
          <li key={x.lojaPedidoId} className="cfg-linha" data-testid={`para-decidir-${x.lojaPedidoId}`}>
            <span className="cfg-linha__nome">
              {x.rotulo}
              {x.bairro ? ` (${x.bairro})` : ""}: {x.motoboy} escreveu &quot;{x.observacao ?? "outro motivo"}&quot;, {formatarDataHora(x.em)}
            </span>
            {aberta === x.lojaPedidoId ? (
              <form className="cfg-grupo" onSubmit={(e) => e.preventDefault()}>
                <Campo
                  rotulo="Motivo da decisão"
                  explicacao="Ao menos 10 letras. Fica registrado com o seu nome e a hora."
                  exemplo="A moto quebrou: não foi culpa do cliente"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={300}
                />
                <Botao variante="secundario" disabled={motivo.trim().length < 10} onClick={() => void decidir(x.lojaPedidoId, false)}>
                  Não suspender
                </Botao>
                <Botao variante="secundario" disabled={motivo.trim().length < 10} onClick={() => void decidir(x.lojaPedidoId, true)}>
                  Suspender
                </Botao>
              </form>
            ) : (
              <Botao variante="secundario" onClick={() => (setAberta(x.lojaPedidoId), setMotivo(""), setErro(""))} aria-label={`Decidir ${x.rotulo}`}>
                Decidir
              </Botao>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** As contas suspensas para pagar na entrega (revisão do PR 414, M2): o sócio libera com o motivo, grava na hora. */
function ContasSuspensas() {
  const [lista, setLista] = useState<SuspensaoDoPagarNaEntrega[] | null>(null);
  const [aberta, setAberta] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const carregar = useCallback(async () => {
    const r = await chamar<SuspensaoDoPagarNaEntrega[]>("/api/loja-online/pagar-na-entrega/suspensos");
    if (r.ok && r.dados) setLista(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);
  async function liberar(e: FormEvent, lojaPedidoId: number) {
    e.preventDefault();
    setErro("");
    const r = await chamar("/api/loja-online/pagar-na-entrega/liberar", "POST", { lojaPedidoId, motivo: motivo.trim() });
    if (!r.ok) return setErro(r.mensagem);
    setAberta(null);
    setMotivo("");
    setOk("Conta liberada para pagar na entrega.");
    void carregar();
  }
  return (
    <div className="cfg-grupo" data-testid="lo-na-entrega-suspensas">
      <p className="cfg-subtitulo">Contas suspensas</p>
      {ok && <Aviso tipo="sucesso">{ok}</Aviso>}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {lista && lista.length === 0 && <p className="lp-suave">Nenhuma conta suspensa.</p>}
      <ul className="cfg-linhas">
        {lista?.map((x) => (
          <li key={x.lojaPedidoId} className="cfg-linha" data-testid={`suspensa-${x.lojaPedidoId}`}>
            <span className="cfg-linha__nome">
              {x.rotulo}
              {x.bairro ? ` (${x.bairro})` : ""}: {x.porque}, {formatarDataHora(x.em)}
            </span>
            {aberta === x.lojaPedidoId ? (
              <form className="cfg-grupo" onSubmit={(e) => void liberar(e, x.lojaPedidoId)}>
                <Campo
                  rotulo="Motivo da liberação"
                  explicacao="Ao menos 10 letras. Fica registrado com o seu nome e a hora."
                  exemplo="O cliente estava no hospital; confirmado por telefone"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  maxLength={300}
                />
                <Botao type="submit" variante="secundario" disabled={motivo.trim().length < 10}>
                  Liberar
                </Botao>
              </form>
            ) : (
              <Botao variante="secundario" onClick={() => (setAberta(x.lojaPedidoId), setMotivo(""), setErro(""))} aria-label={`Liberar ${x.rotulo}`}>
                Liberar
              </Botao>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** Gaveta do bairro: nome, taxa, tempo de entrega e se atende. Grava na hora (uma versão nova, com quem e quando). */
function GavetaDoBairro({ bairro, aoFechar, aoSalvo }: { bairro?: BairroNaGestao; aoFechar: () => void; aoSalvo: (d: LojaOnlineNaGestao, nome: string, criado: boolean) => void }) {
  const [sujo, setSujo] = useState(false);
  const [nome, setNome] = useState(bairro?.nome ?? "");
  const [taxa, setTaxa] = useState(bairro ? emTexto(bairro.taxaCentavos) : "");
  const [minutos, setMinutos] = useState(bairro ? String(bairro.minutosEntrega) : "");
  const [ativo, setAtivo] = useState(bairro?.ativo ?? true);
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const idDoForm = useId();

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (nome.trim().length < 2) return setErro("Escreva o nome do bairro.");
    const c = centavosDoTexto(taxa.trim() || "0");
    if (c === null) return setErro("Digite a taxa em reais, como 6,00 (0 = entrega grátis).");
    if (!/^\d{1,3}$/.test(minutos.trim())) return setErro("Digite o tempo de entrega em minutos, como 20.");
    setGravando(true);
    const r = await chamar<LojaOnlineNaGestao>("/api/loja-online/bairros", "POST", {
      ...(bairro ? { id: bairro.id } : {}),
      nome: nome.trim(),
      taxaCentavos: c,
      minutosEntrega: Number(minutos.trim()),
      ativo,
    });
    setGravando(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoSalvo(r.dados, nome.trim(), !bairro);
  }

  return (
    <JanelaModal
      titulo={bairro ? `Mudar o bairro ${bairro.nome}` : "Novo bairro"}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-bairro"
      rodape={
        <>
          <BotaoCancelar />
          <Botao type="submit" form={idDoForm} disabled={gravando}>
            {bairro ? "Salvar" : "Cadastrar"}
          </Botao>
        </>
      }
    >
      <form id={idDoForm} className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
        <Campo rotulo="Nome do bairro" explicacao="Como o cliente procura na lista." exemplo="São Mateus" value={nome} maxLength={60} onChange={(e) => setNome(e.target.value)} autoComplete="off" data-testid="bairro-nome" />
        <Campo
          rotulo="Taxa de entrega (R$)"
          explicacao="0 = entrega grátis neste bairro."
          exemplo="6,00"
          inputMode="decimal"
          className="cfg-dinheiro"
          prefixo="R$"
          value={taxa}
          onChange={(e) => setTaxa(e.target.value)}
          data-testid="bairro-taxa"
        />
        <Campo
          rotulo="Tempo de entrega (minutos)"
          explicacao="Do balcão até o cliente. Soma na previsão que o cliente vê."
          exemplo="20"
          inputMode="numeric"
          maxLength={3}
          className="cfg-minutos"
          sufixo="min"
          value={minutos}
          onChange={(e) => setMinutos(e.target.value)}
          data-testid="bairro-minutos"
        />
        {bairro && (
          <Marcador
            rotulo="Atende este bairro"
            explicacao="Desligado: o bairro sai da loja online (o histórico fica)."
            exemplo="Desligue quando o motoboy não puder ir até lá."
            checked={ativo}
            onChange={(e) => setAtivo(e.target.checked)}
            data-testid="bairro-ativo"
          />
        )}
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
      </form>
    </JanelaModal>
  );
}

const TEMPOS_DA_PAUSA = [
  { valor: "30", texto: "30 minutos" },
  { valor: "60", texto: "1 hora" },
  { valor: "120", texto: "2 horas" },
  { valor: "", texto: "Até alguém retomar" },
];

/** "Pausar a loja online": a pausa de sempre (decisão 0016), só do canal delivery. */
function JanelaDaPausa({ aoFechar, aoSalvo }: { aoFechar: () => void; aoSalvo: () => void }) {
  const [sujo, setSujo] = useState(false);
  const [tempo, setTempo] = useState("30");
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    if (motivo.trim().length < 2) return setErro("Escreva o motivo (ex.: chuva forte).");
    setGravando(true);
    const r = await chamar("/api/horarios/pausas", "POST", { canal: "delivery", categoriaId: null, minutos: tempo ? Number(tempo) : null, motivo: motivo.trim() });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    aoSalvo();
  }

  return (
    <JanelaModal titulo="Pausar a loja online" sujo={sujo} aoMexer={() => setSujo(true)} aoFechar={aoFechar} data-testid="janela-pausa-online">
      <form className="hor-form" onSubmit={(e) => void salvar(e)} noValidate>
        <Selecao
          rotulo="Por quanto tempo"
          explicacao="Com prazo, a loja online volta sozinha."
          exemplo="1 hora"
          opcoes={TEMPOS_DA_PAUSA}
          value={tempo}
          onChange={(e) => setTempo(e.target.value)}
          data-testid="pausa-tempo"
        />
        <Campo rotulo="Motivo" explicacao="Fica no histórico, com quem pausou." exemplo="Chuva forte" value={motivo} maxLength={120} onChange={(e) => setMotivo(e.target.value)} data-testid="pausa-motivo" />
        <div aria-live="polite">{erro && <Aviso tipo="perigo">{erro}</Aviso>}</div>
        <div className="cadastros__botoes">
          <Botao type="submit" disabled={gravando}>
            Pausar
          </Botao>
          <BotaoCancelar />
        </div>
      </form>
    </JanelaModal>
  );
}
