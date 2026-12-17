// ============================================================
// App SafeSeg — consulta do Portal SafeSeg no celular
//
// • Só LÊ dados (nunca grava nada no Firestore).
// • Mesmo login do Portal (Firebase Auth).
// • Guarda tudo no aparelho (cache persistente do Firestore em
//   IndexedDB) para abrir e mostrar os dados sem internet.
// • Abre primeiro com o que está guardado e, se tiver internet,
//   sincroniza com o servidor em seguida.
// ============================================================
import {
  initializeApp,
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, query, where, or,
  getDocsFromCache, getDocsFromServer, getDocFromCache, getDocFromServer,
  terminate, clearIndexedDbPersistence, connectFirestoreEmulator,
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, connectAuthEmulator
} from './firebase-sdk.js';

const VERSAO_APP = '1.1.0';

// A apiKey é pública por definição do Firebase — quem protege os dados
// são as Regras do Firestore, que valem igual para o app e para o Portal.
const firebaseConfig = {
  apiKey: "AIzaSyBWLjXZky00EbJOohMkU0MPdlZtxj0mrhs",
  authDomain: "portal-safeseg.firebaseapp.com",
  projectId: "portal-safeseg",
  storageBucket: "portal-safeseg.firebasestorage.app",
  messagingSenderId: "1079674980653",
  appId: "1:1079674980653:web:a34490005877c271eceba4"
};

const fbApp = initializeApp(firebaseConfig);
let db;
try {
  db = initializeFirestore(fbApp, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch (e) {
  console.warn('Cache persistente indisponível, usando memória:', e);
  db = initializeFirestore(fbApp, {});
}
const auth = getAuth(fbApp);

// Só para testes no computador (nunca ativa no GitHub Pages)
const EMULADOR = ['localhost', '127.0.0.1'].includes(location.hostname) &&
  new URLSearchParams(location.search).has('emulador');
if (EMULADOR) {
  connectFirestoreEmulator(db, '127.0.0.1', 8085);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
}

// ------------------------------------------------------------
// Utilitários
// ------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MESES_ABREV = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

function pick(obj, ...keys) {
  for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') return obj[k];
  return null;
}
function hojeLocal() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function isoLocal(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function dataDeISO(iso) { const [a, m, d] = String(iso).split('-').map(Number); return new Date(a, (m || 1) - 1, d || 1); }
function dataDeBR(br) {
  if (!br || typeof br !== 'string') return null;
  const p = br.trim().split('/');
  if (p.length !== 3) return null;
  const [dd, mm, aaaa] = p.map(Number);
  if (!dd || !mm || !aaaa) return null;
  return new Date(aaaa, mm - 1, dd);
}
function diasAte(dataBR) {
  const alvo = dataDeBR(dataBR);
  if (!alvo) return null;
  return Math.round((alvo - hojeLocal()) / 86400000);
}
// Mesma regra do Portal: vencido < 0, atenção até 60 dias, sem data = pendente
function statusPorData(dataBR) {
  const dias = diasAte(dataBR);
  if (dias === null) return { cls: 'pending', label: 'Sem data', dias: null };
  if (dias < 0) return { cls: 'danger', label: 'Vencido', dias };
  if (dias <= 60) return { cls: 'warn', label: 'Atenção', dias };
  return { cls: 'ok', label: 'Válido', dias };
}
function textoDias(dias) {
  if (dias === null || dias === undefined) return 'sem data de validade';
  if (dias === 0) return 'vence hoje';
  if (dias === 1) return 'vence amanhã';
  if (dias > 1) return `vence em ${dias} dias`;
  if (dias === -1) return 'venceu ontem';
  return `venceu há ${-dias} dias`;
}
function iniciais(nome) {
  return (nome || '?').split(' ').filter(Boolean).filter((p) => p.length > 2 || p === p.toUpperCase()).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
}
function primeiroNome(n) { return String(n || '').trim().split(/\s+/)[0] || ''; }
function mascararCPF(cpf) {
  const d = String(cpf || '').replace(/\D/g, '');
  if (d.length !== 11) return '';
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}
function normal(t) { return String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
function comTempo(promessa, ms = 25000) {
  return Promise.race([promessa, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('tempo esgotado'), { code: 'timeout' })), ms))]);
}
function quandoTexto(ts) {
  if (!ts) return null;
  const d = new Date(ts), agora = new Date();
  const min = Math.floor((agora - d) / 60000);
  const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (isoLocal(d) === isoLocal(agora)) return `hoje às ${hh}`;
  const ontem = new Date(agora); ontem.setDate(ontem.getDate() - 1);
  if (isoLocal(d) === isoLocal(ontem)) return `ontem às ${hh}`;
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} às ${hh}`;
}
let avisoTimer;
function aviso(msg, ms = 3200) {
  const el = $('aviso');
  el.textContent = msg; el.hidden = false;
  clearTimeout(avisoTimer);
  avisoTimer = setTimeout(() => { el.hidden = true; }, ms);
}

// ------------------------------------------------------------
// Estado
// ------------------------------------------------------------
const S = {
  user: null,
  perfil: null,
  empresas: {},          // id -> nome
  certs: [],             // certificados normalizados
  colaboradores: [],     // agrupados por pessoa
  agenda: [],            // dias de turma
  turmas: [],            // dias agrupados por turma
  solicitacoesPend: null,
  ultimaSync: null,
  sincronizando: false,
  erroSync: null,
  carregouAlgo: false,
  view: 'painel',
  f: { venc: 'warn', colab: 'todos', agenda: 'futuras', empresa: '', buscaVenc: '', buscaColab: '' }
};
const chaveSync = () => `safeseg-app:ultima-sync:${S.user?.uid || ''}`;
const ehAdmin = () => S.perfil?.role === 'admin';

// ------------------------------------------------------------
// Leitura (do aparelho ou do servidor)
// ------------------------------------------------------------
async function lerDados(origem) {
  const doServidor = origem === 'servidor';
  const lerCol = (ref) => doServidor ? comTempo(getDocsFromServer(ref)) : getDocsFromCache(ref);
  const lerDoc = async (ref) => {
    try { return doServidor ? await comTempo(getDocFromServer(ref)) : await getDocFromCache(ref); }
    catch (e) { if (!doServidor) return null; throw e; }
  };

  const perfilSnap = await lerDoc(doc(db, 'usuarios', S.user.uid));
  if (!perfilSnap || !perfilSnap.exists()) {
    if (doServidor) throw Object.assign(new Error('Este login não tem perfil liberado no Portal SafeSeg.'), { code: 'sem-perfil' });
    return null; // ainda não há nada guardado no aparelho
  }
  const perfil = { uid: S.user.uid, ...perfilSnap.data() };
  const out = { perfil, empresas: {}, certsBrutos: [], agenda: [], solicitacoesPend: null };

  if (perfil.role === 'admin') {
    const empSnap = await lerCol(collection(db, 'empresas'));
    empSnap.forEach((d) => { out.empresas[d.id] = d.data().nome || '(empresa sem nome)'; });
    await Promise.all(empSnap.docs.map(async (e) => {
      const cs = await lerCol(collection(db, 'empresas', e.id, 'certificados'));
      cs.forEach((c) => out.certsBrutos.push({ id: c.id, empresaId: e.id, ...c.data() }));
    }));
    const ag = await lerCol(collection(db, 'agenda'));
    ag.forEach((d) => out.agenda.push({ id: d.id, ...d.data() }));
    try {
      const sol = await lerCol(collection(db, 'solicitacoesTreinamento'));
      out.solicitacoesPend = sol.docs.filter((d) => d.data().status === 'pendente').length;
    } catch (e) { out.solicitacoesPend = null; }
  } else if (perfil.role === 'cliente' && perfil.empresaId) {
    const empSnap = await lerDoc(doc(db, 'empresas', perfil.empresaId));
    out.empresas[perfil.empresaId] = (empSnap && empSnap.exists() && empSnap.data().nome) || 'Sua empresa';
    const cs = await lerCol(collection(db, 'empresas', perfil.empresaId, 'certificados'));
    cs.forEach((c) => out.certsBrutos.push({ id: c.id, empresaId: perfil.empresaId, ...c.data() }));
    // Mesma consulta do Portal: o Firestore só libera se vier filtrada assim
    const qAg = query(collection(db, 'agenda'), or(where('tipo', '==', 'aberto'), where('empresaId', '==', perfil.empresaId)));
    const ag = await lerCol(qAg);
    ag.forEach((d) => out.agenda.push({ id: d.id, ...d.data() }));
  } else {
    throw Object.assign(new Error('Este login não está configurado como administrador nem como cliente no Portal.'), { code: 'sem-perfil' });
  }
  return out;
}

function aplicarDados(d) {
  S.perfil = d.perfil;
  S.empresas = d.empresas;
  S.solicitacoesPend = d.solicitacoesPend;
  S.carregouAlgo = true;

  // Certificados normalizados
  S.certs = d.certsBrutos.map((c) => {
    const data = pick(c, 'validade', 'dataVencimento', 'vencimento', 'dataValidade');
    const st = statusPorData(data);
    const inativo = c.status === 'inativo';
    const renovado = !!c.substituidoPor;
    return {
      id: c.id,
      empresaId: c.empresaId,
      empresa: S.empresas[c.empresaId] || '(empresa)',
      colaborador: pick(c, 'colaborador', 'nome', 'aluno', 'funcionario') || '(sem nome)',
      cpf: pick(c, 'cpf', 'CPF') || '',
      nr: pick(c, 'nr', 'norma', 'curso', 'treinamento') || '—',
      nomeCurso: pick(c, 'nomeCurso', 'descricao', 'tituloCurso') || '',
      cont: pick(c, 'cont', 'CONT', 'controle'),
      emissao: pick(c, 'dataEmissao', 'emissao', 'dataConclusao', 'dataTreinamento', 'data'),
      validade: data,
      st,
      inativo,
      renovado,
      conta: !inativo && !renovado  // entra nos números e nos vencimentos
    };
  });

  // Agrupa por pessoa (mesma chave do Portal: empresa + nome)
  const mapa = new Map();
  for (const c of S.certs) {
    const k = `${c.empresaId}__${c.colaborador}`;
    if (!mapa.has(k)) mapa.set(k, { chave: k, nome: c.colaborador, empresa: c.empresa, empresaId: c.empresaId, cpf: c.cpf, certs: [] });
    const col = mapa.get(k);
    col.certs.push(c);
    if (!col.cpf && c.cpf) col.cpf = c.cpf;
  }
  const peso = { danger: 4, warn: 3, pending: 2, ok: 1 };
  S.colaboradores = [...mapa.values()].map((col) => {
    const ativos = col.certs.filter((c) => c.conta);
    const cont = { ok: 0, warn: 0, danger: 0, pending: 0 };
    ativos.forEach((c) => cont[c.st.cls]++);
    let pior = 'ok';
    ativos.forEach((c) => { if (peso[c.st.cls] > peso[pior]) pior = c.st.cls; });
    col.certs.sort((a, b) => (a.conta === b.conta ? 0 : a.conta ? -1 : 1) || (diasAte(a.validade) ?? 99999) - (diasAte(b.validade) ?? 99999));
    return { ...col, cont, pior, inativo: ativos.length === 0 };
  }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));

  // Agenda: um documento por dia → agrupa por turma
  S.agenda = d.agenda.filter((a) => a.data);
  const grupos = new Map();
  for (const a of S.agenda) {
    const k = a.turmaId || `${a.curso || ''}__${a.empresaId || ''}__${a.data}`;
    if (!grupos.has(k)) grupos.set(k, { chave: k, curso: a.curso || 'Treinamento', tipo: a.tipo, empresaId: a.empresaId || '', dias: [], participantes: [] });
    const g = grupos.get(k);
    g.dias.push(a.data);
    if (Array.isArray(a.participantes)) a.participantes.forEach((p) => { const nome = typeof p === 'string' ? p : p?.nome; if (nome && !g.participantes.includes(nome)) g.participantes.push(nome); });
  }
  S.turmas = [...grupos.values()].map((g) => {
    g.dias = [...new Set(g.dias)].sort();
    g.primeiro = g.dias[0]; g.ultimo = g.dias[g.dias.length - 1];
    g.aberta = g.tipo === 'aberto';
    g.local = g.aberta ? 'Turma aberta · CT SafeSeg' : (S.empresas[g.empresaId] || (ehAdmin() ? '(empresa)' : 'Turma da sua empresa'));
    return g;
  });
}

// ------------------------------------------------------------
// Sincronização
// ------------------------------------------------------------
async function abrirDoAparelho() {
  try {
    const d = await lerDados('cache');
    if (d) { aplicarDados(d); renderTudo(); }
  } catch (e) {
    console.warn('Leitura do aparelho:', e);
  }
}

async function sincronizar({ silencioso = false } = {}) {
  if (S.sincronizando) return;
  if (!navigator.onLine) {
    atualizarSyncUI();
    if (!silencioso) aviso('Sem internet agora. Os dados guardados continuam aqui.');
    return;
  }
  S.sincronizando = true; S.erroSync = null;
  atualizarSyncUI();
  try {
    const d = await lerDados('servidor');
    aplicarDados(d);
    S.ultimaSync = Date.now();
    localStorage.setItem(chaveSync(), String(S.ultimaSync));
    renderTudo();
    if (!silencioso) aviso('Dados atualizados com o Portal.');
  } catch (e) {
    console.error('Erro ao sincronizar:', e);
    S.erroSync = e;
    if (e.code === 'sem-perfil') {
      mostrarErroPerfil(e.message);
    } else if (!silencioso) {
      aviso(e.code === 'permission-denied' ? 'O Portal recusou a leitura. Confira se o seu acesso continua liberado.' : 'Não deu para sincronizar agora. Tente de novo em instantes.', 4200);
    }
  } finally {
    S.sincronizando = false;
    atualizarSyncUI();
  }
}

function atualizarSyncUI() {
  const ponto = $('syncPonto'), txt = $('syncTexto'), btn = $('btnSync');
  const online = navigator.onLine;
  const quando = quandoTexto(S.ultimaSync);
  ponto.className = 'sync-ponto';
  btn.classList.toggle('girando', S.sincronizando);
  $('faixaOffline').hidden = online;
  if (S.sincronizando) {
    ponto.classList.add('girando');
    txt.textContent = 'Sincronizando com o Portal…';
  } else if (!online) {
    ponto.classList.add('off');
    txt.textContent = quando ? `Sem internet · dados de ${quando}` : 'Sem internet · nada guardado ainda';
    $('faixaOfflineTexto').textContent = quando
      ? `Sem internet. Mostrando os dados sincronizados ${quando}.`
      : 'Sem internet. Conecte uma vez para baixar os dados do Portal.';
  } else if (S.erroSync) {
    ponto.classList.add('erro');
    txt.textContent = quando ? `Falha ao atualizar · dados de ${quando}` : 'Falha ao sincronizar';
  } else {
    if (quando) ponto.classList.add('ok');
    txt.textContent = quando ? `Atualizado ${quando}` : 'Ainda não sincronizado';
  }
}

// ------------------------------------------------------------
// Renderização
// ------------------------------------------------------------
function renderTudo() {
  renderTopo();
  renderPainel();
  renderVencimentos();
  renderAgenda();
  renderColaboradores();
  atualizarSyncUI();
}

function renderTopo() {
  if (!S.perfil) return;
  $('topoNome').textContent = ehAdmin() ? 'SafeSeg' : (S.empresas[S.perfil.empresaId] || 'SafeSeg');
  const h = new Date().getHours();
  const ola = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  const nome = primeiroNome(S.perfil.nome);
  const hoje = new Date();
  $('saudacao').innerHTML = `${ola}${nome ? `, <b>${esc(nome)}</b>` : ''} · ${SEMANA[hoje.getDay()]}, ${hoje.getDate()} de ${MESES[hoje.getMonth()]}`;
}

function vazioHTML(titulo, texto) {
  return `<div class="vazio"><b>${esc(titulo)}</b>${esc(texto || '')}</div>`;
}
function semDadosHTML() {
  return navigator.onLine
    ? vazioHTML('Baixando os dados do Portal…', 'Na primeira vez pode levar alguns segundos.')
    : vazioHTML('Nada guardado neste aparelho ainda.', 'Conecte à internet uma vez para baixar os dados do Portal.');
}

function itemCertHTML(c, comEmpresa = true) {
  const quando = c.st.dias === null ? 'sem validade' : textoDias(c.st.dias);
  return `<button class="item" data-colab="${esc(`${c.empresaId}__${c.colaborador}`)}">
    <div class="avatar">${esc(iniciais(c.colaborador))}</div>
    <div class="item-corpo">
      <div class="item-titulo">${esc(c.colaborador)}</div>
      <div class="item-sub">${esc(c.nr)}${comEmpresa && ehAdmin() ? ' · ' + esc(c.empresa) : ''}</div>
    </div>
    <div class="item-lado"><span class="selo selo--${c.st.cls}">${esc(c.st.label)}</span><span class="item-data">${esc(quando)}</span></div>
  </button>`;
}

function turmasFuturas() {
  const hoje = isoLocal(hojeLocal());
  return S.turmas.filter((t) => t.ultimo >= hoje).map((t) => ({ ...t, proximo: t.dias.find((d) => d >= hoje) }))
    .sort((a, b) => a.proximo.localeCompare(b.proximo));
}

function renderPainel() {
  const ativos = S.certs.filter((c) => c.conta);
  const n = { ok: 0, warn: 0, danger: 0, pending: 0 };
  ativos.forEach((c) => n[c.st.cls]++);
  const comPend = S.colaboradores.filter((c) => !c.inativo && (c.cont.danger + c.cont.warn + c.cont.pending) > 0).length;
  const pessoasAtivas = S.colaboradores.filter((c) => !c.inativo).length;
  const vazio = !S.carregouAlgo;
  $('kpiValidos').textContent = vazio ? '—' : n.ok;
  $('kpiAtencao').textContent = vazio ? '—' : n.warn;
  $('kpiVencidos').textContent = vazio ? '—' : n.danger;
  $('kpiPendencia').textContent = vazio ? '—' : comPend;
  $('kpiPendenciaLbl').textContent = vazio ? 'Pessoas com pendência' : `Pessoas com pendência (de ${pessoasAtivas})`;
  const badge = $('badgeVenc');
  badge.hidden = !n.danger; badge.textContent = n.danger > 99 ? '99+' : n.danger;

  // Mini indicadores
  const hoje = hojeLocal(), em30 = new Date(hoje); em30.setDate(em30.getDate() + 30);
  const h = isoLocal(hoje), h30 = isoLocal(em30);
  const turmas30 = S.turmas.filter((t) => t.dias.some((d) => d >= h && d <= h30)).length;
  const minis = [];
  if (ehAdmin()) minis.push({ v: Object.keys(S.empresas).length, l: 'Empresas atendidas', ir: 'colaboradores' });
  minis.push({ v: pessoasAtivas, l: 'Pessoas com certificado', ir: 'colaboradores' });
  minis.push({ v: turmas30, l: 'Turmas nos próximos 30 dias', ir: 'agenda' });
  if (ehAdmin() && S.solicitacoesPend !== null) minis.push({ v: S.solicitacoesPend, l: 'Pedidos de turma pendentes', ir: '' });
  if (n.pending) minis.push({ v: n.pending, l: 'Certificados sem data de validade', ir: 'vencimentos', f: 'pending' });
  $('miniKpis').innerHTML = vazio ? '' : minis.map((m) => `<button class="mini" ${m.ir ? `data-ir="${m.ir}"` : 'disabled'} ${m.f ? `data-filtro="${m.f}"` : ''}><div class="mini-val">${m.v}</div><div class="mini-lbl">${esc(m.l)}</div></button>`).join('');

  // Próximos vencimentos (a partir de hoje)
  const prox = ativos.filter((c) => c.st.dias !== null && c.st.dias >= 0).sort((a, b) => a.st.dias - b.st.dias).slice(0, 5);
  $('painelVencimentos').innerHTML = vazio ? semDadosHTML()
    : prox.length ? prox.map((c) => itemCertHTML(c)).join('')
    : vazioHTML('Nenhum vencimento pela frente.', 'Nenhum certificado com data futura cadastrada.');

  // Próximas turmas
  const fut = turmasFuturas().slice(0, 3);
  $('painelTurmas').innerHTML = vazio ? semDadosHTML()
    : fut.length ? fut.map((t) => turmaHTML(t, true)).join('')
    : vazioHTML('Nenhuma turma agendada.', 'Quando uma turma for criada no Portal, ela aparece aqui.');

  // Previsão de 6 meses
  const meses = [];
  for (let i = 0; i < 6; i++) { const r = new Date(hoje.getFullYear(), hoje.getMonth() + i, 1); meses.push({ a: r.getFullYear(), m: r.getMonth(), total: 0 }); }
  ativos.forEach((c) => { const d = dataDeBR(c.validade); if (!d) return; const alvo = meses.find((x) => x.a === d.getFullYear() && x.m === d.getMonth()); if (alvo) alvo.total++; });
  const maior = Math.max(1, ...meses.map((x) => x.total));
  $('previsao').innerHTML = vazio ? '' : meses.map((x) => `<div class="prev-col"><div class="prev-num">${x.total || ''}</div><div class="prev-barra ${x.total ? '' : 'zero'}" style="height:${x.total ? Math.max(6, Math.round(x.total / maior * 82)) : 2}%"></div><div class="prev-mes">${MESES_ABREV[x.m]}</div></div>`).join('');

  // Ranking (só admin)
  $('cardRanking').hidden = !ehAdmin() || vazio;
  if (ehAdmin()) {
    const porEmp = {};
    ativos.forEach((c) => { porEmp[c.empresa] = porEmp[c.empresa] || { t: 0, v: 0 }; porEmp[c.empresa].t++; if (c.st.cls === 'danger') porEmp[c.empresa].v++; });
    const rk = Object.entries(porEmp).filter(([, s]) => s.v > 0).map(([nome, s]) => ({ nome, pct: Math.round(s.v / s.t * 100), v: s.v, t: s.t }))
      .sort((a, b) => b.pct - a.pct || b.v - a.v).slice(0, 6);
    $('ranking').innerHTML = rk.length ? rk.map((r) => {
      const cor = r.pct >= 30 ? 'var(--danger)' : r.pct >= 10 ? 'var(--warn)' : 'var(--ok)';
      return `<div class="rank"><div class="rank-nome">${esc(r.nome)} <span style="color:var(--fraco);font-size:12px">${r.v}/${r.t}</span></div><div class="rank-trilho"><div style="width:${r.pct}%;background:${cor}"></div></div><div class="rank-pct">${r.pct}%</div></div>`;
    }).join('') : vazioHTML('Nenhuma empresa com certificado vencido.', '');
  }
}

function renderVencimentos() {
  const ativos = S.certs.filter((c) => c.conta);
  const cnt = {
    danger: ativos.filter((c) => c.st.cls === 'danger').length,
    30: ativos.filter((c) => c.st.dias !== null && c.st.dias >= 0 && c.st.dias <= 30).length,
    warn: ativos.filter((c) => c.st.cls === 'warn').length,
    pending: ativos.filter((c) => c.st.cls === 'pending').length,
    ok: ativos.filter((c) => c.st.cls === 'ok').length
  };
  $('cntDanger').textContent = cnt.danger; $('cnt30').textContent = cnt[30]; $('cntWarn').textContent = cnt.warn;
  $('cntPending').textContent = cnt.pending; $('cntOk').textContent = cnt.ok;
  document.querySelectorAll('#chipsVenc .chip').forEach((b) => b.classList.toggle('ativo', b.dataset.f === S.f.venc));

  if (!S.carregouAlgo) { $('listaVenc').innerHTML = semDadosHTML(); return; }
  const f = S.f.venc, busca = normal(S.f.buscaVenc);
  let lista = ativos.filter((c) => {
    if (f === 'danger' && c.st.cls !== 'danger') return false;
    if (f === '30' && !(c.st.dias !== null && c.st.dias >= 0 && c.st.dias <= 30)) return false;
    if (f === 'warn' && c.st.cls !== 'warn') return false;
    if (f === 'pending' && c.st.cls !== 'pending') return false;
    if (f === 'ok' && c.st.cls !== 'ok') return false;
    if (busca && !normal(`${c.colaborador} ${c.empresa} ${c.nr} ${c.nomeCurso}`).includes(busca)) return false;
    return true;
  });
  lista.sort((a, b) => {
    const da = a.st.dias, dbb = b.st.dias;
    if (da === null && dbb === null) return a.colaborador.localeCompare(b.colaborador, 'pt-BR');
    if (da === null) return 1; if (dbb === null) return -1;
    return f === 'danger' ? dbb - da : da - dbb;
  });
  const total = lista.length;
  lista = lista.slice(0, 300);
  const msgVazio = { danger: 'Nenhum certificado vencido.', 30: 'Nada vence nos próximos 30 dias.', warn: 'Nada vence nos próximos 60 dias.', pending: 'Todos os certificados têm data de validade.', ok: 'Nenhum certificado válido encontrado.', todos: 'Nenhum certificado encontrado.' }[f];
  $('listaVenc').innerHTML = total
    ? lista.map((c) => itemCertHTML(c)).join('') + (total > 300 ? `<div class="vazio">Mostrando 300 de ${total}. Use a busca para achar os demais.</div>` : '')
    : vazioHTML(busca ? 'Nada encontrado com essa busca.' : msgVazio, '');
}

function turmaHTML(t, compacto = false) {
  const hoje = isoLocal(hojeLocal());
  const ref = t.proximo || t.primeiro;
  const d = dataDeISO(ref);
  const dias = Math.round((d - hojeLocal()) / 86400000);
  const ehHoje = t.dias.includes(hoje);
  let quando = '';
  if (ehHoje) quando = '<span class="tag tag--hoje">Hoje</span>';
  else if (dias === 1) quando = '<span class="tag tag--privado">Amanhã</span>';
  const nDias = t.dias.length;
  const diasTxt = nDias > 1 ? `${nDias} dias: ${t.dias.map((x) => dataDeISO(x).getDate()).join(', ')}` : `${SEMANA[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]}`;
  return `<button class="turma ${ehHoje ? 'hoje' : ''}" data-turma="${esc(t.chave)}" ${compacto ? 'style="margin-bottom:0;border:0;background:none;padding:10px 0;border-top:1px solid var(--linha);border-radius:0"' : ''}>
    <div class="turma-data"><div class="dia">${String(d.getDate()).padStart(2, '0')}</div><div class="sem">${MESES_ABREV[d.getMonth()]}</div></div>
    <div class="turma-info">
      <div class="turma-curso">${esc(t.curso)}</div>
      <div class="turma-meta">${esc(t.local)} · ${esc(diasTxt)}</div>
      <div>${quando}<span class="tag ${t.aberta ? 'tag--aberto' : 'tag--privado'}">${t.aberta ? 'Aberta' : 'Fechada'}</span></div>
    </div>
  </button>`;
}

function renderAgenda() {
  document.querySelectorAll('#chipsAgenda .chip').forEach((b) => b.classList.toggle('ativo', b.dataset.f === S.f.agenda));
  if (!S.carregouAlgo) { $('listaAgenda').innerHTML = semDadosHTML(); return; }
  const hoje = isoLocal(hojeLocal());
  let lista;
  if (S.f.agenda === 'futuras') lista = turmasFuturas();
  else lista = S.turmas.filter((t) => t.ultimo < hoje).sort((a, b) => b.primeiro.localeCompare(a.primeiro)).slice(0, 80);
  if (!lista.length) {
    $('listaAgenda').innerHTML = S.f.agenda === 'futuras'
      ? vazioHTML('Nenhuma turma agendada.', 'Quando uma turma for criada no Portal, ela aparece aqui.')
      : vazioHTML('Nenhuma turma realizada registrada.', '');
    return;
  }
  let html = '', mesAtual = '';
  for (const t of lista) {
    const d = dataDeISO(t.proximo || t.primeiro);
    const m = `${MESES[d.getMonth()]} ${d.getFullYear()}`;
    if (m !== mesAtual) { html += `<div class="mes">${esc(m)}</div>`; mesAtual = m; }
    html += turmaHTML(t);
  }
  $('listaAgenda').innerHTML = html;
}

function renderColaboradores() {
  // empresas no filtro (só admin)
  const sel = $('filtroEmpresa');
  sel.parentElement.hidden = !ehAdmin();
  if (ehAdmin()) {
    const nomes = [...new Set(S.colaboradores.map((c) => c.empresa))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const atual = S.f.empresa;
    sel.innerHTML = '<option value="">Todas as empresas</option>' + nomes.map((n) => `<option ${n === atual ? 'selected' : ''}>${esc(n)}</option>`).join('');
  }
  const base = S.colaboradores.filter((c) => !S.f.empresa || c.empresa === S.f.empresa);
  const pend = (c) => !c.inativo && (c.cont.danger + c.cont.warn + c.cont.pending) > 0;
  const ok = (c) => !c.inativo && !pend(c);
  $('cntColabTodos').textContent = base.filter((c) => !c.inativo).length;
  $('cntColabPend').textContent = base.filter(pend).length;
  $('cntColabOk').textContent = base.filter(ok).length;
  $('cntColabInat').textContent = base.filter((c) => c.inativo).length;
  document.querySelectorAll('#chipsColab .chip').forEach((b) => b.classList.toggle('ativo', b.dataset.f === S.f.colab));

  if (!S.carregouAlgo) { $('listaColab').innerHTML = semDadosHTML(); return; }
  const busca = normal(S.f.buscaColab);
  const f = S.f.colab;
  let lista = base.filter((c) => {
    if (f === 'todos' && c.inativo) return false;
    if (f === 'pendencia' && !pend(c)) return false;
    if (f === 'emdia' && !ok(c)) return false;
    if (f === 'inativos' && !c.inativo) return false;
    if (busca && !normal(`${c.nome} ${c.empresa} ${c.certs.map((x) => x.nr).join(' ')}`).includes(busca)) return false;
    return true;
  });
  if (f === 'pendencia') { const p = { danger: 0, warn: 1, pending: 2, ok: 3 }; lista.sort((a, b) => p[a.pior] - p[b.pior] || a.nome.localeCompare(b.nome, 'pt-BR')); }
  const total = lista.length;
  lista = lista.slice(0, 300);
  $('listaColab').innerHTML = total ? lista.map((c) => {
    const conts = ['danger', 'warn', 'pending', 'ok'].filter((k) => c.cont[k]).map((k) => `<span class="cont ${k}">${c.cont[k]} ${{ danger: 'vencido' + (c.cont[k] > 1 ? 's' : ''), warn: 'vencendo', pending: 'sem data', ok: 'válido' + (c.cont[k] > 1 ? 's' : '') }[k]}</span>`).join('');
    const sub = ehAdmin() ? c.empresa : `${c.certs.filter((x) => x.conta).length} certificado(s)`;
    return `<button class="item" data-colab="${esc(c.chave)}">
      <div class="avatar">${esc(iniciais(c.nome))}<i class="${c.inativo ? 'pending' : c.pior}"></i></div>
      <div class="item-corpo"><div class="item-titulo">${esc(c.nome)}</div><div class="item-sub">${esc(sub)}</div><div class="contagens">${c.inativo ? '<span class="cont pending">inativo</span>' : conts}</div></div>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" style="color:var(--fraco);flex:none"><path d="M9 6l6 6-6 6"/></svg>
    </button>`;
  }).join('') + (total > 300 ? `<div class="vazio">Mostrando 300 de ${total}. Use a busca para achar os demais.</div>` : '')
    : vazioHTML(busca ? 'Ninguém encontrado com essa busca.' : 'Nenhuma pessoa neste filtro.', '');
}

// ------------------------------------------------------------
// Gaveta (detalhes)
// ------------------------------------------------------------
let focoAntes = null;
function abrirGaveta(titulo, sub, corpoHTML) {
  focoAntes = document.activeElement;
  $('gavetaTitulo').textContent = titulo;
  $('gavetaSub').textContent = sub || '';
  $('gavetaCorpo').innerHTML = corpoHTML;
  $('gavetaFundo').hidden = false; $('gaveta').hidden = false;
  $('gavetaCorpo').scrollTop = 0;
  document.body.style.overflow = 'hidden';
  $('btnFecharGaveta').focus();
  history.pushState({ gaveta: true }, '');
}
function fecharGaveta(doHistorico = false) {
  if ($('gaveta').hidden) return;
  $('gavetaFundo').hidden = true; $('gaveta').hidden = true;
  document.body.style.overflow = '';
  if (focoAntes && focoAntes.focus) focoAntes.focus();
  if (!doHistorico && history.state && history.state.gaveta) history.back();
}

function abrirColaborador(chave) {
  const col = S.colaboradores.find((c) => c.chave === chave);
  if (!col) return;
  const cpf = mascararCPF(col.cpf);
  const sub = [ehAdmin() ? col.empresa : '', cpf ? `CPF ${cpf}` : ''].filter(Boolean).join(' · ');
  const corpo = col.certs.map((c) => {
    const selo = c.inativo ? '<span class="selo selo--pending">Inativo</span>'
      : c.renovado ? '<span class="selo selo--pending">Renovado</span>'
      : `<span class="selo selo--${c.st.cls}">${esc(c.st.label)}</span>`;
    const det = [
      c.validade ? `<span>Validade <b>${esc(c.validade)}</b></span>` : '<span>Sem data de validade</span>',
      c.conta && c.st.dias !== null ? `<span>${esc(textoDias(c.st.dias))}</span>` : '',
      c.emissao && /\d{2}\/\d{2}\/\d{4}/.test(c.emissao) ? `<span>Emissão <b>${esc(c.emissao)}</b></span>` : '',
      c.cont ? `<span>Controle <b>${esc(c.cont)}</b></span>` : ''
    ].filter(Boolean).join('');
    return `<div class="cert ${c.conta ? '' : 'apagado'}"><div class="cert-linha"><div><div class="cert-nr">${esc(c.nr)}</div>${c.nomeCurso ? `<div class="cert-nome">${esc(c.nomeCurso)}</div>` : ''}</div>${selo}</div><div class="cert-det">${det}</div></div>`;
  }).join('');
  const nota = col.certs.some((c) => !c.conta) ? '<p class="nota-peq">Certificados renovados ou inativos aparecem apagados e não entram nos números do painel.</p>' : '';
  abrirGaveta(col.nome, sub, corpo + nota);
}

function abrirTurma(chave) {
  const t = S.turmas.find((x) => x.chave === chave);
  if (!t) return;
  const hoje = isoLocal(hojeLocal());
  const dias = t.dias.map((x) => { const d = dataDeISO(x); return `<div class="linha-info"><span>${SEMANA[d.getDay()]}</span>${d.getDate()} de ${MESES[d.getMonth()]} de ${d.getFullYear()}${x === hoje ? ' · <b style="color:var(--amber)">hoje</b>' : ''}</div>`; }).join('');
  const parts = t.participantes.length
    ? `<h2 style="font-size:20px;color:#fff;margin:16px 0 4px">Participantes (${t.participantes.length})</h2>` + t.participantes.map((p) => `<div class="linha-info">${esc(p)}</div>`).join('')
    : '';
  abrirGaveta(t.curso, `${t.local} · ${t.aberta ? 'turma aberta' : 'turma fechada'}`,
    `<div class="menu-conta"><h2 style="font-size:20px;color:#fff;margin:8px 0 4px">${t.dias.length > 1 ? `${t.dias.length} dias de turma` : 'Dia da turma'}</h2>${dias}${parts}</div>`);
}

let promptInstalar = null;
function abrirConta() {
  const p = S.perfil || {};
  const ativos = S.certs.length;
  const linhas = [
    ['Nome', esc(p.nome || '—')],
    ['E-mail', esc(S.user?.email || '—')],
    ['Acesso', ehAdmin() ? 'Administrador (todas as empresas)' : `Cliente · ${esc(S.empresas[p.empresaId] || '')}`],
    ['Última sincronização', esc(quandoTexto(S.ultimaSync) || 'ainda não sincronizado')],
    ['Guardado no aparelho', `${ativos} certificado(s) · ${S.turmas.length} turma(s)`],
    ['Versão do app', VERSAO_APP]
  ].map(([k, v]) => `<div class="linha-info"><span>${k}</span><div style="text-align:right">${v}</div></div>`).join('');
  const linkPortal = ehAdmin() ? '../index.html' : '../portal/dashboard-cliente.html';
  const instalado = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  abrirGaveta('Sua conta', 'App SafeSeg · consulta do Portal', `<div class="menu-conta">${linhas}
    <button class="btn btn--claro" id="gSync">Sincronizar agora</button>
    ${!instalado && promptInstalar ? '<button class="btn btn--borda" id="gInstalar">Instalar na tela inicial</button>' : ''}
    <a class="btn btn--borda" href="${linkPortal}" style="text-decoration:none">Abrir o Portal completo</a>
    <button class="btn btn--perigo" id="gSair">Sair deste aparelho</button>
    <p class="nota-peq">Painel, Vencimentos, Agenda e Certificados funcionam sem internet. Para emitir, editar ou cadastrar, use a aba Menu, que abre as telas do Portal com internet. Ao sair, os dados guardados neste aparelho são apagados.</p>
  </div>`);
  $('gSync').onclick = () => { fecharGaveta(); sincronizar(); };
  if ($('gInstalar')) $('gInstalar').onclick = instalar;
  $('gSair').onclick = confirmarSair;
}
function confirmarSair() {
  $('gavetaTitulo').textContent = 'Sair deste aparelho?';
  $('gavetaSub').textContent = '';
  $('gavetaCorpo').innerHTML = `<div class="menu-conta"><p style="margin:8px 0 4px;color:var(--suave)">Os dados guardados para uso sem internet serão apagados deste celular. Para ver de novo, entre com o e-mail e a senha do Portal, com internet.</p>
    <button class="btn btn--perigo" id="gSairSim">Sair e apagar os dados</button>
    <button class="btn btn--borda" id="gSairNao">Cancelar</button></div>`;
  $('gSairNao').onclick = () => fecharGaveta();
  $('gSairSim').onclick = sair;
}
async function sair() {
  $('gSairSim').disabled = true; $('gSairSim').textContent = 'Saindo…';
  try { localStorage.removeItem(chaveSync()); } catch (e) {}
  try { await signOut(auth); } catch (e) {}
  try { await terminate(db); await clearIndexedDbPersistence(db); } catch (e) { console.warn('Limpeza do cache:', e); }
  location.replace(location.pathname);
}
async function instalar() {
  if (!promptInstalar) return;
  promptInstalar.prompt();
  try { await promptInstalar.userChoice; } catch (e) {}
  promptInstalar = null;
  fecharGaveta();
}

function mostrarErroPerfil(msg) {
  $('painelVencimentos').innerHTML = vazioHTML('Acesso não liberado', msg);
}


// ------------------------------------------------------------
// Painel completo: todas as telas do QG (lidas do próprio QG,
// então um card novo no QG aparece aqui sozinho)
// ------------------------------------------------------------
const CHAVE_CMD = 'safeseg-app:comandos';
const SVG_OK = new Set(['svg', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'g']);
const SETA = '<svg class="cmd-seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 6l6 6-6 6"/></svg>';
let comandos = null;
function iconeLimpo(svg) {
  if (!svg) return '';
  const c = svg.cloneNode(true);
  const todos = [c, ...c.querySelectorAll('*')];
  if (todos.some((el) => !SVG_OK.has(el.tagName.toLowerCase()))) return '';
  todos.forEach((el) => [...el.attributes].forEach((a) => { if (/^on/i.test(a.name) || /href/i.test(a.name)) el.removeAttribute(a.name); }));
  return c.outerHTML;
}
function lerComandosDoQG(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const base = new URL('../', location.href);
  return [...doc.querySelectorAll('.cat-section')].map((sec) => ({
    titulo: (sec.querySelector('.cat-title')?.textContent || '').replace(/^\s*\d+\s*·\s*/, '').trim(),
    itens: [...sec.querySelectorAll('a.sys-card[href]')].map((a) => {
      let url;
      try { url = new URL(a.getAttribute('href'), base); } catch (e) { return null; }
      if (!/^https?:$/.test(url.protocol)) return null;
      return {
        nome: (a.querySelector('.sys-name')?.textContent || '').trim(),
        desc: (a.querySelector('.sys-desc')?.textContent || '').trim(),
        busca: (a.dataset.name || '').toLowerCase(),
        icone: iconeLimpo(a.querySelector('.sys-icon svg')),
        url: url.href,
        fora: url.origin !== location.origin
      };
    }).filter((x) => x && x.nome && !x.url.startsWith(new URL('./', location.href).href))
  })).filter((s) => s.titulo && s.itens.length);
}
async function carregarComandos() {
  if (!comandos) { try { comandos = JSON.parse(localStorage.getItem(CHAVE_CMD) || 'null'); } catch (e) { comandos = null; } }
  if (navigator.onLine) {
    try {
      const r = await fetch('../index.html', { cache: 'no-store' });
      if (r.ok) {
        const novos = lerComandosDoQG(await r.text());
        if (novos.length) { comandos = novos; try { localStorage.setItem(CHAVE_CMD, JSON.stringify(novos)); } catch (e) {} }
      }
    } catch (e) { /* sem rede: fica a lista guardada */ }
  }
  if (S.view === 'comandos') renderComandos();
}
function renderComandos() {
  const off = !navigator.onLine;
  $('avisoCmd').innerHTML = off ? '<p class="nota-peq" style="margin:0 2px 6px">Sem internet agora. As telas do Portal abrem quando a conexão voltar; os dados do Painel, Vencimentos, Agenda e Certificados continuam aqui.</p>' : '';
  if (!ehAdmin()) {
    const it = { nome: 'Portal do Cliente', desc: 'Certificados, documentos e pedidos de treinamento da sua empresa', url: new URL('../portal/dashboard-cliente.html', location.href).href, icone: '' };
    $('listaCmd').innerHTML = `<div class="cmd-secao">Sua empresa</div>${cmdHTML(it)}`;
    return;
  }
  if (!comandos) {
    $('listaCmd').innerHTML = vazioHTML(off ? 'Lista ainda não guardada' : 'Carregando as telas…', off ? 'Abra esta aba uma vez com internet para guardar a lista no aparelho.' : '');
    return;
  }
  const q = normal($('buscaCmd').value.trim());
  const html = comandos.map((sec) => {
    const itens = sec.itens.filter((i) => !q || normal(`${i.nome} ${i.desc} ${i.busca} ${sec.titulo}`).includes(q));
    return itens.length ? `<div class="cmd-secao">${esc(sec.titulo)}</div>${itens.map(cmdHTML).join('')}` : '';
  }).join('');
  $('listaCmd').innerHTML = html || vazioHTML('Nada encontrado', 'Tente outra palavra.');
}
function cmdHTML(i) {
  const ic = i.icone || '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>';
  return `<a class="cmd${navigator.onLine ? '' : ' fora'}" href="${esc(i.url)}"${i.fora ? ' target="_blank" rel="noopener"' : ''}><span class="cmd-ic">${ic}</span><span class="cmd-corpo"><span class="cmd-nome">${esc(i.nome)}</span>${i.desc ? `<span class="cmd-desc" style="display:block">${esc(i.desc)}</span>` : ''}</span>${SETA}</a>`;
}

// ------------------------------------------------------------
// Navegação e eventos
// ------------------------------------------------------------
function irPara(view, filtro) {
  S.view = view;
  if (filtro) {
    if (view === 'vencimentos') S.f.venc = filtro === 'proximos' ? 'warn' : filtro;
    if (view === 'colaboradores') S.f.colab = filtro;
  }
  document.querySelectorAll('.view').forEach((v) => { v.hidden = v.dataset.view !== view; });
  document.querySelectorAll('.aba').forEach((a) => a.classList.toggle('ativa', a.dataset.aba === view));
  if (view === 'vencimentos') renderVencimentos();
  if (view === 'colaboradores') renderColaboradores();
  if (view === 'comandos') { renderComandos(); carregarComandos(); }
  window.scrollTo(0, 0);
}

document.addEventListener('click', (e) => {
  const aba = e.target.closest('.aba');
  if (aba) { irPara(aba.dataset.aba); return; }
  const ir = e.target.closest('[data-ir]');
  if (ir && ir.dataset.ir) { irPara(ir.dataset.ir, ir.dataset.filtro); return; }
  const colab = e.target.closest('[data-colab]');
  if (colab) { abrirColaborador(colab.dataset.colab); return; }
  const turma = e.target.closest('[data-turma]');
  if (turma) { abrirTurma(turma.dataset.turma); return; }
  const chip = e.target.closest('.chip');
  if (chip) {
    const grupo = chip.parentElement.id;
    if (grupo === 'chipsVenc') { S.f.venc = chip.dataset.f; renderVencimentos(); }
    if (grupo === 'chipsColab') { S.f.colab = chip.dataset.f; renderColaboradores(); }
    if (grupo === 'chipsAgenda') { S.f.agenda = chip.dataset.f; renderAgenda(); }
  }
});
$('buscaVenc').addEventListener('input', (e) => { S.f.buscaVenc = e.target.value; renderVencimentos(); });
$('buscaColab').addEventListener('input', (e) => { S.f.buscaColab = e.target.value; renderColaboradores(); });
$('buscaCmd').addEventListener('input', renderComandos);
document.addEventListener('click', (e) => {
  const c = e.target.closest('a.cmd');
  if (c && !navigator.onLine) { e.preventDefault(); aviso('Sem internet agora. Esta tela do Portal abre quando a conexão voltar.'); }
});
$('filtroEmpresa').addEventListener('change', (e) => { S.f.empresa = e.target.value; renderColaboradores(); });
$('btnSync').addEventListener('click', () => sincronizar());
$('syncChip').addEventListener('click', () => sincronizar());
$('btnMenu').addEventListener('click', abrirConta);
$('btnFecharGaveta').addEventListener('click', () => fecharGaveta());
$('gavetaFundo').addEventListener('click', () => fecharGaveta());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharGaveta(); });
window.addEventListener('popstate', () => fecharGaveta(true));

window.addEventListener('online', () => { atualizarSyncUI(); if (S.view === 'comandos') carregarComandos(); if (S.user) sincronizar({ silencioso: true }); });
window.addEventListener('offline', () => { atualizarSyncUI(); if (S.view === 'comandos') renderComandos(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !S.user) return;
  renderTudo(); // datas relativas ("vence em 3 dias") podem ter mudado
  if (!S.ultimaSync || Date.now() - S.ultimaSync > 5 * 60000) sincronizar({ silencioso: true });
});
setInterval(() => { if (S.user && document.visibilityState === 'visible') atualizarSyncUI(); }, 60000);

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); promptInstalar = e; });

// ------------------------------------------------------------
// Login
// ------------------------------------------------------------
$('btnVerSenha').addEventListener('click', () => {
  const inp = $('loginSenha'), mostrar = inp.type === 'password';
  inp.type = mostrar ? 'text' : 'password';
  $('btnVerSenha').textContent = mostrar ? 'Ocultar' : 'Mostrar';
  $('btnVerSenha').setAttribute('aria-pressed', mostrar);
});
$('formLogin').addEventListener('submit', async (e) => {
  e.preventDefault();
  const email = $('loginEmail').value.trim(), senha = $('loginSenha').value;
  const erro = $('loginErro');
  erro.hidden = true;
  if (!email || !senha) { erro.textContent = 'Preencha o e-mail e a senha.'; erro.hidden = false; return; }
  if (!navigator.onLine) { erro.textContent = 'Sem internet. O primeiro acesso precisa de conexão.'; erro.hidden = false; return; }
  const btn = $('btnEntrar');
  btn.disabled = true; btn.textContent = 'Entrando…';
  try {
    await signInWithEmailAndPassword(auth, email, senha);
  } catch (err) {
    const c = err.code || '';
    erro.textContent = c.includes('network') ? 'Sem conexão com o servidor. Tente de novo.'
      : c.includes('too-many-requests') ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.'
      : 'E-mail ou senha incorretos.';
    erro.hidden = false;
    $('loginSenha').select();
  } finally {
    btn.disabled = false; btn.textContent = 'Entrar';
  }
});

function mostrarTela(qual) {
  $('splash').hidden = true;
  $('telaLogin').hidden = qual !== 'login';
  $('app').hidden = qual !== 'app';
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    S.user = null;
    mostrarTela('login');
    return;
  }
  const trocouUsuario = S.user && S.user.uid !== user.uid;
  S.user = user;
  if (trocouUsuario) location.reload();
  S.ultimaSync = Number(localStorage.getItem(chaveSync())) || null;
  mostrarTela('app');
  renderTudo();
  await abrirDoAparelho();
  sincronizar({ silencioso: true });
});

// ------------------------------------------------------------
// Funcionamento offline (service worker)
// ------------------------------------------------------------
if ('serviceWorker' in navigator) {
  const tinhaControle = !!navigator.serviceWorker.controller;
  let recarregou = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!tinhaControle || recarregou) return;
    recarregou = true;
    aviso('App atualizado para a versão nova.');
    setTimeout(() => location.reload(), 900);
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker:', e));
  });
}
