"use client";

/**
 * Os campos aceitam mais letras que o limite (maxLength com folga): o que é colado com espaço ou caractere invisível na
 * frente não é cortado calado; a conferência limpa e avisa o tamanho.
 *
 * Seção Empresa (E31 PR 2, decisão 0082, H11): a razão social, o CNPJ e o nome fantasia que vão na capa do pacote contábil,
 * com o histórico das mudanças. Lê e grava em /api/empresa/dados (configuracao.gerenciar: sócios, administrador e
 * programador; o servidor confere de novo). Gravar é uma linha nova (a antiga fica no histórico); gravar o mesmo não muda
 * nada. A tela confere com a mesma regra do servidor (conferirDadosDaEmpresa) para mostrar o erro no próprio campo.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { cnpjFormatado, conferirDadosDaEmpresa, type CampoDaEmpresa, type TelaDosDadosDaEmpresa } from "@erp/dominio/empresa-cadastro";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { Bloco, ErroDaLeitura, usarPendencia } from "./contexto";

type Formulario = { razaoSocial: string; cnpj: string; nomeFantasia: string };

const doServidor = (t: TelaDosDadosDaEmpresa): Formulario => ({
  razaoSocial: t.atual?.razaoSocial ?? "",
  cnpj: t.atual ? cnpjFormatado(t.atual.cnpj) : "",
  nomeFantasia: t.atual?.nomeFantasia ?? "",
});

export function SecaoEmpresa() {
  const [dados, setDados] = useState<TelaDosDadosDaEmpresa | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [erro, setErro] = useState("");
  const [erros, setErros] = useState<Partial<Record<CampoDaEmpresa, string>>>({});

  const aplicar = useCallback((t: TelaDosDadosDaEmpresa) => {
    setDados(t);
    setForm(doServidor(t));
    setErro("");
    setErros({});
  }, []);
  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErroGeral("");
      const r = await chamar<TelaDosDadosDaEmpresa>("/api/empresa/dados");
      if (!vivo()) return;
      if (r.ok && r.dados) aplicar(r.dados);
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

  const mudou = !!dados && !!form && JSON.stringify(form) !== JSON.stringify(doServidor(dados));
  async function salvar(): Promise<boolean> {
    if (!form) return false;
    const conferido = conferirDadosDaEmpresa(form);
    if (!conferido.ok) {
      setErros(conferido.erros);
      setErro("");
      return false;
    }
    setErros({});
    const r = await chamar<TelaDosDadosDaEmpresa>("/api/empresa/dados", "POST", { razaoSocial: form.razaoSocial, cnpj: form.cnpj, nomeFantasia: form.nomeFantasia });
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    aplicar(r.dados);
    return true;
  }
  usarPendencia("empresa-dados", "Dados da empresa", mudou, salvar, () => dados && aplicar(dados));

  if (erroGeral) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />;
  if (!dados || !form) return <p className="cfg-carregando">Carregando os dados da empresa...</p>;
  const pode = dados.podeMudar;
  const mudar = (m: Partial<Formulario>) => setForm((f) => (f ? { ...f, ...m } : f));

  return (
    <>
      {/* O erro do servidor que não é de um campo (sem conexão, sem permissão, recusa do banco): aviso da seção inteira. */}
      <div aria-live="polite">
        {erro && (
          <Aviso tipo="perigo" data-testid="empresa-erro">
            {erro}
          </Aviso>
        )}
      </div>
      <Bloco id="empresa-situacao" titulo="Para o pacote contábil" explicacao="A razão social e o CNPJ vão na capa do pacote do mês para o contador. Sem eles, o pacote não é gerado.">
        <p className="cfg-fiscal__valor" data-testid="empresa-situacao">
          {dados.atual ? (
            <>
              <SeloDeSituacao situacao="ok">Preenchido</SeloDeSituacao> O pacote contábil usa estes dados.
            </>
          ) : (
            <>
              <SeloDeSituacao situacao="atencao">Falta preencher</SeloDeSituacao> Preencha a razão social e o CNPJ para gerar o pacote contábil.
            </>
          )}
        </p>
      </Bloco>
      <Bloco id="empresa-razao-social" titulo="Razão social" explicacao="O nome da empresa como está no cartão do CNPJ." erro={erros.razaoSocial}>
        <Campo
          rotulo="Razão social"
          explicacao="Copie do cartão do CNPJ ou do contrato social."
          exemplo="PADARIA EXEMPLO LTDA"
          maxLength={300}
          value={form.razaoSocial}
          disabled={!pode}
          onChange={(e) => mudar({ razaoSocial: e.target.value })}
          data-testid="empresa-razao-social"
        />
      </Bloco>
      <Bloco id="empresa-cnpj" titulo="CNPJ" explicacao="Os 14 números do CNPJ da loja. O sistema confere os dois últimos." erro={erros.cnpj}>
        <Campo
          rotulo="CNPJ"
          explicacao="Com ou sem pontos, barra e traço."
          exemplo="11.222.333/0001-81"
          inputMode="numeric"
          maxLength={40}
          value={form.cnpj}
          disabled={!pode}
          onChange={(e) => mudar({ cnpj: e.target.value })}
          data-testid="empresa-cnpj"
        />
      </Bloco>
      <Bloco id="empresa-nome-fantasia" titulo="Nome fantasia" explicacao="O nome que o cliente conhece. Opcional: vazio, a capa mostra só a razão social." erro={erros.nomeFantasia}>
        <Campo
          rotulo="Nome fantasia (opcional)"
          explicacao="Deixe em branco se for igual à razão social."
          exemplo="Padaria Exemplo"
          maxLength={160}
          value={form.nomeFantasia}
          disabled={!pode}
          onChange={(e) => mudar({ nomeFantasia: e.target.value })}
          data-testid="empresa-nome-fantasia"
        />
      </Bloco>
      {!pode && <Aviso tipo="info">Só os sócios, o administrador e o programador mudam os dados da empresa.</Aviso>}
      {dados.historico.length > 0 && (
        <Bloco id="empresa-historico" titulo="Mudanças" explicacao="Cada mudança fica guardada, com quem mudou e quando. Nada se apaga." largo>
          <ol className="cfg-empresa__historico" data-testid="empresa-historico">
            {dados.historico.map((h, i) => (
              <li key={`${h.em}-${i}`}>
                <span>
                  <strong>{h.razaoSocial}</strong>, CNPJ {cnpjFormatado(h.cnpj)}
                  {h.nomeFantasia ? `, nome fantasia ${h.nomeFantasia}` : ""}.{" "}
                </span>
                {i === 0 && <SeloDeSituacao situacao="ok">Vale agora</SeloDeSituacao>}
                <span className="lp-suave cfg-empresa__quem">
                  Mudado por {h.por} em {formatarDataHora(h.em)}.
                </span>
              </li>
            ))}
          </ol>
        </Bloco>
      )}
    </>
  );
}
