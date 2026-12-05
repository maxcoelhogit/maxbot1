import test from 'node:test';
import assert from 'node:assert/strict';
import { currentMessage, signals, intentHints, reviewDraft, normalizeLinks } from '../config/response-policy.js';
import { MAXBOT_SYSTEM_PROMPT } from '../config/maxbot.js';
import { MONCOES_LOCAL_GUIDANCE } from '../config/orientacoes-local.js';
import { buildEvidenceContext } from '../knowledge/search.js';
import { identifyAutomatedWhatsAppMessage, MAXBOT_WHATSAPP_SIGNATURE } from '../whatsapp-gateway/message-identity.js';
import handler from '../api/chat.js';

const form='https://docs.google.com/forms/d/e/test/viewform';
const examples = [
 ['Bom dia. Sou o morador do apto 64','greeting'],
 ['Segue para aceite','internal'],
 ['Preciso das notas fiscais para fechar o balancete na segunda feira','internal'],
 ['Meu vizinho está fazendo muito barulho','noise'],
 ['A instalação elétrica do meu apto está com algum problema','privateRepair'],
 ['Preciso de um eletricista. Poderia mandar um pra mim?','privateRepair'],
 ['Já registrei uma reclamação ontem e estou aguardando atendimento','existing'],
 ['Então quer dizer que o síndico pode fazer o que quiser?','authority'],
 ['Tem uma pessoa presa no elevador','emergency'],
 ['Obrigado pela informação.','thanks'],
 ['Sou o novo morador do apartamento 33','greeting'],
 ['Pode me mandar o link do formulário?','directLink'],
 ['Segue a nota fiscal dos serviços realizados','internal']
];
for(const [query, key] of examples) test('intenção: '+query,()=>assert.equal(signals(query)[key],true));
const bad=[
 ['Bom dia! Preencha o formulário oficial: '+form,'Bom dia. Sou o morador do apto 64'],
 ['Contate a administradora AXIA.','Preciso das notas fiscais para fechar o balancete na segunda feira'],
 ['Vou repassar ao síndico.','Segue para aceite'],
 ['Registre uma reclamação pelo formulário oficial.','Meu vizinho está fazendo muito barulho'],
 ['Para solicitar um eletricista pela Administração, registre a ocorrência.','Preciso de um eletricista. Poderia mandar um pra mim?'],
 ['Preencha o formulário oficial novamente.','Já registrei uma reclamação ontem'],
 ['Registre uma reclamação.','Então quer dizer que o síndico pode fazer o que quiser?'],
 ['Preencha o formulário.','Tem uma pessoa presa no elevador'],
 ['Obrigado! Formulário oficial: '+form,'Obrigado pela informação.']
];
for(const [a,q] of bad) test('reprova rascunho: '+q,()=>assert.ok(reviewDraft(a,q).length));
const good=[
 ['Bom dia! Seja bem-vindo. Em que posso ajudá-lo?','Sou o novo morador do apartamento 33'],
 ['Entendido. O síndico poderá dar continuidade por aqui.','Segue para aceite'],
 ['Você se refere à taxa condominial ou ao pagamento de um serviço?','Preciso de um boleto'],
 ['O atendimento depende da avaliação do síndico.','Preciso das notas fiscais para fechar o balancete na segunda feira'],
 ['É uma situação recorrente? Se possível e seguro, converse com seu vizinho.','Meu vizinho está fazendo muito barulho'],
 ['A contratação de eletricista particular é responsabilidade da unidade; a Administração atua em rede coletiva.','Preciso de um eletricista. Poderia mandar um pra mim?'],
 ['Não é necessário abrir outro registro. Qual é o assunto?','Já registrei uma reclamação ontem'],
 ['Não. A atuação do síndico obedece à legislação e às normas.','Então quer dizer que o síndico pode fazer o que quiser?'],
 ['Acione a OTIS no 0800 704 8783 e os Bombeiros 193 em risco imediato.','Tem uma pessoa presa no elevador'],
 ['Por nada!','Obrigado pela informação.']
];
for(const [a,q] of good) test('aceita rascunho: '+q,()=>assert.deepEqual(reviewDraft(a,q),[]));
test('não confunde contexto humano com mensagem atual',()=>{
 const s='CONTEXTO RECENTE DE ATENDIMENTO HUMANO\nNotas fiscais para fechar balancete\n\nMENSAGEM ATUAL DO CONTATO\nObrigado';
 assert.equal(currentMessage(s),'Obrigado');
 assert.equal(signals(s).internal,false);
 assert.equal(signals(s).thanks,true);
 assert.doesNotMatch(intentHints(s),/tratativa AXIA/);
});
test('formulário direto depende da intenção e portal permanece disponível',()=>{
 assert.equal(normalizeLinks(form,'Qual o horário de mudança?'),'https://www.edificiomoncoes.com.br/');
 assert.equal(normalizeLinks(form,'Me manda o link do formulário'),form);
 assert.doesNotMatch(buildEvidenceContext('reclamação barulho'),/docs.google.com\/forms/);
});
test('identidade nova é transparente e assinaturas antigas são normalizadas',()=>{
 const old='🔹 MaxBot | Assistente virtual do Edifício Monções\n\nBom dia!';
 const expected=MAXBOT_WHATSAPP_SIGNATURE+'\n\nBom dia!';
 assert.match(MAXBOT_WHATSAPP_SIGNATURE,/Inteligência do Monções/);
 assert.equal(identifyAutomatedWhatsAppMessage(old),expected);
 assert.equal(identifyAutomatedWhatsAppMessage(expected),expected);
});
test('política de decisão precede fonte e fallback mantém fatos',()=>{
 assert.match(MAXBOT_SYSTEM_PROMPT,/ANTES de pensar em canal/);
 assert.match(MAXBOT_SYSTEM_PROMPT,/Não convide a reclamar/);
 assert.match(MONCOES_LOCAL_GUIDANCE,/31 a 34/);
 assert.match(MONCOES_LOCAL_GUIDANCE,/UP Soluções Hidráulicas/);
});
test('API revisa a resposta sem encadear rascunho rejeitado',async()=>{
 const old=globalThis.fetch, key=process.env.OPENAI_API_KEY, model=process.env.OPENAI_MODEL;
 process.env.OPENAI_API_KEY='mock'; delete process.env.OPENAI_MODEL;
 const captured=[];
 globalThis.fetch=async(url,opts)=>{
  if(String(url).includes('docs.google.com')) return {ok:false,status:503};
  const p=JSON.parse(opts.body); captured.push(p);
  return {ok:true,status:200,json:async()=>captured.length===1?{id:'resp_rejected',output_text:'Vou repassar ao síndico.'}:{id:'resp_accepted',output_text:'O síndico poderá dar continuidade por aqui.'}};
 };
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;return this;},status(s){this.statusCode=s;return this;},json(v){this.body=v;return this;},end(){return this;}};
 try {
  await handler({method:'POST',body:{mensagem:'Segue para aceite',thread_id:'resp_prior'}},res);
  assert.equal(res.statusCode,200);
  assert.equal(captured.length,2);
  assert.equal(captured[0].model,'gpt-6.2-sol');
  assert.equal(captured[0].reasoning.effort,'medium');
  assert.equal(captured[1].previous_response_id,'resp_prior');
  assert.equal(captured[1].input,captured[0].input);
  assert.equal(res.body.thread_id,'resp_accepted');
  assert.equal(res.headers['X-MaxBot-Intelligence'],'3.2-20261205');
 } finally {
  globalThis.fetch=old; if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;
  if(model===undefined)delete process.env.OPENAI_MODEL;else process.env.OPENAI_MODEL=model;
 }
});

test('3.1 preserves old signature compatibility and requires equal, safe administrative guidance',()=>{
 assert.equal(identifyAutomatedWhatsAppMessage('🔹 MaxBot | Agente virtual de Gestão Condominial\n\nOlá'),MAXBOT_WHATSAPP_SIGNATURE+'\n\nOlá');
 assert.equal(MAXBOT_WHATSAPP_SIGNATURE,'🔹 MaxBot | Inteligência do Monções');
 for(const phrase of ['Não intimide','prazo razoável e proporcional','não exerce poder de polícia','PRIMEIRO a ação imediata','Não é obrigação','Comissão Fiscal','22h–8h','22h–7h','não possui serviço de fiscalização presencial 24 horas']) assert.ok(MAXBOT_SYSTEM_PROMPT.includes(phrase),phrase);
});

test('3.2 generic neighbor help is not a formal intervention request',()=>{
 const q='Max, Meu vizinho está fazendo muito barulho. Poderia fazer alguma coisa?';
 assert.equal(signals(q).noise,true);
 assert.match(intentHints(q),/pedido genérico de ajuda/);
 assert.ok(reviewDraft('Não consigo intervir diretamente. Registre a ocorrência no portal.',q).length);
 assert.deepEqual(reviewDraft('Entendo. Isso tem acontecido com frequência? Você já conversou com seu vizinho? Se for seguro, uma conversa tranquila pode ajudar.',q),[]);
});
test('3.2 no initial dialogue hint after explicit refusal, recurrence, risk or formal request',()=>{
 for(const q of [
 'Meu vizinho está fazendo barulho e já conversei com ele',
 'Meu vizinho está fazendo muito barulho e não quero falar com ele',
 'Meu vizinho está fazendo barulho e me ameaçou',
 'Meu vizinho está fazendo barulho. Quero formalizar uma reclamação.',
 'Meu vizinho está fazendo barulho todos os dias',
 'Meu vizinho está fazendo barulho, quero que o síndico resolva agora'
 ]) assert.equal(signals(q).noise,false,q);
});
test('3.2 preserves explicit emergency and administrative rights',()=>{
 assert.equal(signals('Tem uma pessoa presa no elevador').emergency,true);
 assert.match(MAXBOT_SYSTEM_PROMPT,/Não são etapas obrigatórias/);
 assert.match(MAXBOT_SYSTEM_PROMPT,/ausência de solução imediata não caracteriza/);
 assert.match(MAXBOT_SYSTEM_PROMPT,/não reinicie o roteiro/);
 assert.match(MAXBOT_SYSTEM_PROMPT,/Não introduza polícia, formulário ou sanções nessa primeira resposta/);
 assert.equal(MAXBOT_WHATSAPP_SIGNATURE,'🔹 MaxBot | Inteligência do Monções');
});
