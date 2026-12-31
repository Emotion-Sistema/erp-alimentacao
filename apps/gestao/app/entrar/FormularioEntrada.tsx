"use client";

import { useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { BotaoExemplos, Campo } from "../Campo";
import { chamar } from "../chamar";
import { ConfirmarCodigoDoAplicativo } from "../CampoCodigo6";
import { CodigoDeLiberacao } from "../liberar-aparelho/CodigoDeLiberacao";
import { usarJsPronto } from "../usar-js-pronto";

type RespostaEntrada = { segundoFator?: string; segundoFatorConfigurado?: boolean; erro?: string; dados?: { aparelhoNaoLiberado?: boolean } };

export function FormularioEntrada() {
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  // A marca de que o JavaScript carregou (`data-js="pronto"`; os testes de tela esperam por ela antes de tocar em Entrar).
  const jsPronto = usarJsPronto();
  const [pedirCodigo, setPedirCodigo] = useState(false);
  // Senha provisória ("Definir nova senha", decisão 0011): o servidor não abre a sessão e pede a senha nova; o usuário e a
  // provisória ficam só na memória da página, para o segundo envio.
  const [provisoria, setProvisoria] = useState<{ login: string; senha: string } | null>(null);
  // Aparelho liberado pelo QR (decisão 0075): o campo do código de liberação, aberto pela pessoa ou pela recusa do servidor.
  const [liberar, setLiberar] = useState(false);
  const [liberado, setLiberado] = useState<string | null>(null);

  async function entrarCom(corpo: { login: unknown; senha: unknown; novaSenha?: string }) {
    setErro(null);
    setEnviando(true);
    const r = await chamar<RespostaEntrada>("/api/sessao", "POST", corpo);
    setEnviando(false);
    if (!r.ok) {
      if (r.dados?.erro === "trocar_senha" && typeof corpo.login === "string" && typeof corpo.senha === "string") {
        setProvisoria({ login: corpo.login, senha: corpo.senha });
        return;
      }
      if (r.dados?.dados?.aparelhoNaoLiberado) setLiberar(true);
      setErro(r.mensagem); // inclui o bloqueio por tentativas (429) e o aparelho não liberado (403)
      return;
    }
    setProvisoria(null);
    if (r.dados?.segundoFator === "pendente") {
      if (r.dados.segundoFatorConfigurado) setPedirCodigo(true);
      else window.location.assign("/segundo-fator");
      return;
    }
    window.location.assign("/");
  }

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const dados = new FormData(e.currentTarget);
    await entrarCom({ login: dados.get("login"), senha: dados.get("senha") });
  }

  async function criarSenha(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!provisoria) return;
    const dados = new FormData(e.currentTarget);
    const nova = String(dados.get("novaSenha") ?? "");
    if (nova !== String(dados.get("repetir") ?? "")) {
      setErro("As duas senhas novas não são iguais. Digite de novo.");
      return;
    }
    await entrarCom({ ...provisoria, novaSenha: nova });
  }

  if (provisoria) {
    return (
      <form onSubmit={criarSenha} noValidate aria-label="Criar a sua senha">
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
        <Aviso tipo="info">Você entrou com uma senha provisória. Crie agora a sua senha: só você deve saber.</Aviso>
        <Campo
          rotulo="Sua senha nova"
          explicacao="Pelo menos 10 letras, números ou símbolos, diferente da provisória. Ninguém mais deve saber."
          exemplo="Uma frase que só você lembra, como cafe-com-pao-na-esquina."
          name="novaSenha"
          type="password"
          autoComplete="new-password"
          required
        />
        <Campo rotulo="Repita a senha nova" explicacao="Digite a mesma senha de novo, para conferir." exemplo="A mesma de cima." name="repetir" type="password" autoComplete="new-password" required />
        <Botao type="submit" variante="primario" disabled={enviando}>
          {enviando ? "Salvando..." : "Salvar a senha e entrar"}
        </Botao>
        <Botao type="button" variante="secundario" onClick={() => { setProvisoria(null); setErro(null); }}>
          Voltar
        </Botao>
      </form>
    );
  }

  if (pedirCodigo) {
    return (
      <>
        <p>Para sua segurança, digite o código que aparece no aplicativo autenticador do seu celular.</p>
        <BotaoExemplos />
        <ConfirmarCodigoDoAplicativo aoConfirmar={() => window.location.assign("/")} semJs="/entrar?sem-js=1" />
      </>
    );
  }

  if (liberar) {
    return (
      <>
        {erro && <Aviso tipo="atencao">{erro}</Aviso>}
        <CodigoDeLiberacao
          aoLiberar={(r) => {
            setLiberado(r.nome);
            setLiberar(false);
            setErro(null);
          }}
        />
        <Botao type="button" variante="secundario" onClick={() => (setLiberar(false), setErro(null))} data-testid="voltar-para-entrar">
          Voltar para a entrada
        </Botao>
      </>
    );
  }

  // POST e um destino próprio: antes de a página carregar (ou sem JavaScript), o Enter mandaria o formulário pelo jeito
  // padrão do navegador, um GET com o usuário e a SENHA no endereço (que fica no histórico do aparelho). Assim vão no corpo,
  // e a página só avisa para tentar de novo; quem entra é sempre o `enviar` (a API de sessão, com o limite de tentativas).
  return (
    <form method="post" action="/entrar?sem-js=1" onSubmit={enviar} noValidate data-js={jsPronto ? "pronto" : undefined}>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {liberado && (
        <Aviso tipo="sucesso" data-testid="aparelho-liberado">
          Este aparelho foi liberado como &quot;{liberado}&quot;. Agora entre com a sua matrícula (ou usuário) e a senha.
        </Aviso>
      )}
      <BotaoExemplos />
      {/* Matrícula OU usuário (decisão 0063): só números é a matrícula. A senha continua obrigatória. */}
      <Campo
        rotulo="Matrícula ou usuário"
        explicacao="O número da sua matrícula (está em Minha conta e no alto da tela, ao lado do seu nome) ou o nome de usuário que o gestor criou. Não precisa de letra maiúscula nem dos zeros da frente."
        exemplo="0007 ou maria.silva"
        name="login"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <Campo
        rotulo="Senha"
        explicacao="A senha que o gestor deu a você. Ninguém mais deve saber."
        exemplo="Escreva com cuidado, letra por letra. Se esqueceu, peça ao gerente para criar outra."
        name="senha"
        type="password"
        autoComplete="current-password"
        required
      />
      <Botao type="submit" variante="primario" disabled={enviando}>
        {enviando ? "Entrando..." : "Entrar"}
      </Botao>
      <Botao type="button" variante="secundario" onClick={() => (setLiberar(true), setErro(null))} data-testid="tenho-codigo-de-liberacao">
        Tenho um código de liberação
      </Botao>
    </form>
  );
}
