// Armazenamento no aparelho (IndexedDB). Nada sai do iPhone.
//
// O banco "diarionutri-db" tem três "gavetas":
//   dias  -> um registro por dia (ver modelo.js)
//   meta  -> informações gerais: perfil, schemaVersion, data do último backup etc.
//   fotos -> fotos das refeições livres, uma por refeição de um dia (desde a versão 2 do banco).
//            Ficam separadas dos dias porque são pesadas: o Calendário lê muitos dias
//            de uma vez e não precisa carregar fotos. As fotos NÃO entram no backup.

import { SCHEMA_VERSION } from "./modelo.js";

// Nome próprio deste app: nunca se mistura com outro app no mesmo endereço
const NOME_BANCO = "diarionutri-db";
// Versão da ESTRUTURA do banco (quais gavetas existem). Não é o schemaVersion dos dias.
// 1: dias e meta. 2: acrescenta a gaveta fotos.
const VERSAO_BANCO = 2;

// Migrações: como converter os dias de uma versão do formato para a seguinte.
// Ex.: quando existir a versão 2, acrescentar
//   1: (dia) => { ...converte um dia da versão 1 para a 2...; return dia; },
// Nunca apagar informação numa migração.
const MIGRACOES = {};

let bancoAberto = null;

function abrirBanco() {
  if (!bancoAberto) {
    bancoAberto = new Promise((ok, erro) => {
      const pedido = indexedDB.open(NOME_BANCO, VERSAO_BANCO);
      // Roda na primeira abertura e quando a versão do banco sobe.
      // Só CRIA o que falta: nunca apaga nem mexe nas gavetas que já existem.
      pedido.onupgradeneeded = () => {
        const db = pedido.result;
        const existe = (nome) => db.objectStoreNames.contains(nome);
        if (!existe("dias")) db.createObjectStore("dias", { keyPath: "data" });
        if (!existe("meta")) db.createObjectStore("meta", { keyPath: "chave" });
        if (!existe("fotos")) db.createObjectStore("fotos", { keyPath: "id" });
      };
      pedido.onsuccess = () => {
        const db = pedido.result;
        // Se uma versão mais nova do app abrir o banco (em outra aba), esta fecha o seu,
        // para não travar a atualização da outra.
        db.onversionchange = () => db.close();
        ok(db);
      };
      pedido.onerror = () => erro(pedido.error);
    });
  }
  return bancoAberto;
}

// Executa uma operação no banco e espera ela terminar de verdade (gravada).
// "operacao" recebe as gavetas e devolve um pedido (ou nada).
async function executar(gavetas, modo, operacao) {
  const db = await abrirBanco();
  return new Promise((ok, erro) => {
    const tx = db.transaction(gavetas, modo);
    const lojas = Object.fromEntries(gavetas.map((g) => [g, tx.objectStore(g)]));
    const pedido = operacao(lojas);
    tx.oncomplete = () => ok(pedido ? pedido.result : undefined);
    tx.onerror = () => erro(tx.error);
    tx.onabort = () => erro(tx.error);
  });
}

// Remove campos vazios: vazio = ausente.
// Também limpa dentro dos grupos (refeicoes, habitos...) e tira os grupos que ficaram vazios.
function limpar(dia) {
  const limpo = {};
  for (const [campo, valor] of Object.entries(dia)) {
    if (valor !== null && typeof valor === "object") {
      const grupo = limpar(valor);
      if (Object.keys(grupo).length > 0) limpo[campo] = grupo;
    } else if (valor !== undefined && valor !== null && valor !== "") {
      limpo[campo] = valor;
    }
  }
  return limpo;
}

// --- meta ---

export async function lerMeta(chave) {
  const registro = await executar(["meta"], "readonly", (l) => l.meta.get(chave));
  return registro ? registro.valor : undefined;
}

export function salvarMeta(chave, valor) {
  return executar(["meta"], "readwrite", (l) => l.meta.put({ chave, valor }));
}

// --- perfil ---

// Devolve o perfil, ou undefined se ainda não foi criado
export function lerPerfil() {
  return lerMeta("perfil");
}

export function salvarPerfil(perfil) {
  return salvarMeta("perfil", perfil);
}

// Ids de refeições e hábitos que aparecem em algum dia.
// Esses nunca são apagados do perfil, só arquivados.
// Uma refeição com foto também conta como histórico.
export async function idsComHistorico() {
  const ids = new Set();
  for (const dia of await todosOsDias()) {
    for (const grupo of ["refeicoes", "refeicoes_texto", "habitos"]) {
      for (const id of Object.keys(dia[grupo] || {})) ids.add(id);
    }
  }
  const chavesFotos = await executar(["fotos"], "readonly", (l) => l.fotos.getAllKeys());
  for (const chave of chavesFotos) ids.add(chave.split("|")[1]);
  return ids;
}

// --- dias ---

// Devolve o registro do dia, ou { data } se nada foi marcado
export async function lerDia(data) {
  const registro = await executar(["dias"], "readonly", (l) => l.dias.get(data));
  return registro || { data };
}

// Grava o dia. Se ficou tudo vazio, apaga o registro.
export function salvarDia(dia) {
  const limpo = limpar(dia);
  if (Object.keys(limpo).length <= 1) {
    return executar(["dias"], "readwrite", (l) => l.dias.delete(dia.data));
  }
  return executar(["dias"], "readwrite", (l) => l.dias.put(limpo));
}

// Todos os dias entre duas datas (incluindo as duas), em ordem
export function lerDiasEntre(inicio, fim) {
  return executar(["dias"], "readonly", (l) => l.dias.getAll(IDBKeyRange.bound(inicio, fim)));
}

export function todosOsDias() {
  return executar(["dias"], "readonly", (l) => l.dias.getAll());
}

// Grava vários dias de uma vez (usado pelos dados fictícios)
export function salvarVariosDias(dias) {
  return executar(["dias"], "readwrite", (l) => {
    for (const dia of dias) l.dias.put(limpar(dia));
  });
}

export function apagarTodosOsDias() {
  return executar(["dias"], "readwrite", (l) => l.dias.clear());
}

// Apaga o perfil, todos os dias e todas as fotos (usado só pela página de dados fictícios)
export function apagarTudo() {
  return executar(["dias", "meta", "fotos"], "readwrite", (l) => {
    l.dias.clear();
    l.fotos.clear();
    l.meta.delete("perfil");
  });
}

// Troca o perfil e TODOS os dias pelos de um backup. Tudo numa operação só:
// se algo der errado no meio, nada muda (os dados antigos continuam).
// As fotos NÃO são tocadas: o backup não tem fotos, e importar não pode apagá-las.
export function substituirTudo(perfil, dias) {
  return executar(["dias", "meta"], "readwrite", (l) => {
    l.dias.clear();
    for (const dia of dias) l.dias.put(limpar(dia));
    l.meta.put({ chave: "perfil", valor: perfil });
  });
}

// --- fotos das refeições livres ---
// Registro: { id: "AAAA-MM-DD|r3", data, refeicao, bytes (ArrayBuffer com o JPEG), largura, altura }
// (ArrayBuffer e não Blob: é guardado de forma mais confiável no iPhone.)

export function idDaFoto(data, refeicao) {
  return `${data}|${refeicao}`;
}

// Devolve a foto da refeição naquele dia, ou undefined
export function lerFoto(data, refeicao) {
  return executar(["fotos"], "readonly", (l) => l.fotos.get(idDaFoto(data, refeicao)));
}

// Grava (ou troca) a foto. "foto" vem de reduzirFoto() em fotos.js.
export function salvarFoto(data, refeicao, foto) {
  const registro = { id: idDaFoto(data, refeicao), data, refeicao, ...foto };
  return executar(["fotos"], "readwrite", (l) => l.fotos.put(registro));
}

export function apagarFoto(data, refeicao) {
  return executar(["fotos"], "readwrite", (l) => l.fotos.delete(idDaFoto(data, refeicao)));
}

// Todas as fotos entre duas datas (incluindo as duas), em ordem de data.
// Os ids começam pela data, então "AAAA-MM-DD" até "AAAA-MM-DD|" + o maior caractere pega tudo.
export function lerFotosEntre(inicio, fim) {
  return executar(["fotos"], "readonly", (l) => l.fotos.getAll(IDBKeyRange.bound(inicio, fim + "|\uffff")));
}

// Converte dias de um formato antigo ("versao") para o atual
export function migrarDias(dias, versao) {
  for (let v = versao; v < SCHEMA_VERSION; v++) {
    dias = dias.map(MIGRACOES[v]);
  }
  return dias;
}

// Pede ao iPhone para não apagar os dados do app quando faltar espaço.
// Devolve true se o armazenamento é persistente.
export async function pedirArmazenamentoPersistente() {
  if (!navigator.storage || !navigator.storage.persist) return false;
  try {
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

// --- início ---

// Abre o banco e, se os dados estiverem num formato antigo, converte.
export async function iniciarDados() {
  const versao = await lerMeta("schemaVersion");
  if (versao === undefined) {
    await salvarMeta("schemaVersion", SCHEMA_VERSION);
    return;
  }
  if (versao > SCHEMA_VERSION) {
    // Dados de uma versão mais nova do app: não mexe em nada
    throw new Error("Os dados são de uma versão mais nova do app. Feche e abra de novo.");
  }
  if (versao < SCHEMA_VERSION) {
    const dias = migrarDias(await todosOsDias(), versao);
    // Grava os dias convertidos e a versão nova juntos: ou tudo, ou nada
    await executar(["dias", "meta"], "readwrite", (l) => {
      for (const dia of dias) l.dias.put(dia);
      l.meta.put({ chave: "schemaVersion", valor: SCHEMA_VERSION });
    });
  }
}
