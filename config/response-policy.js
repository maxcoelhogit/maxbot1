// Lightweight guardrails: hints are not final classifications; the model owns judgment.
export const PORTAL = 'https://www.edificiomoncoes.com.br/';
const normalize = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function currentMessage(input) {
  return String(input || '').split(/MENSAGEM ATUAL DO CONTATO(?:\r?\n|\\n)/).pop().trim();
}
export function signals(input) {
  const s = normalize(currentMessage(input));
  const directLink = /\b(link|url|endereco do formulario|nao (acho|encontro|consegui localizar)|onde (esta|encontro) o formulario)\b/.test(s);
  const internal = /\b(fech(ar|amento|o) (o )?balancete|para aceite|segue.{0,35}(nota fiscal|recibo|orcamento|boleto)|aprovacao (do sindico|de pagamento)|notas fiscais.{0,50}balancete)\b/.test(s);
  const existing = /\b(ja (registrei|formalizei|preenchi|abri|enviei)|solicitacao (ja )?(registrada|formalizada|aberta)|protocolo.{0,30}(aguardando|pendente)|aguardando (atendimento|retorno))\b/.test(s);
  const greeting = /^(bom dia|boa tarde|boa noite|ola|oi|sou (o |a )?(novo |nova )?(morador|moradora|inquilino|inquilina|proprietario|proprietaria))[\s!,.a-z0-9º-]*$/.test(s) && !/\b(preciso|quero|como|qual|pode|problema|reclamacao|boleto|cadastro|mudanca|duvida|solicito|gostaria|ajud|informa|fazer|barulho|acesso)\w*/.test(s) && s.length<100;
  const authority = /\b(sindico (pode fazer (o que quiser|tudo)|manda em tudo)|poder (do|de um) sindico)\b/.test(s) && !/\b(reclamar|denunciar|formalizar|protocolo)\b/.test(s);
  const thanks = /^(muito )?(obrigad[oa]|valeu|agradeco|agradecido|agradecida)( pela (informacao|ajuda|orientacao))?[!. ]*$/.test(s);
  const noise = (/\b(vizinh[oa]|apartamento|unidade)\b.{0,60}\b(barulho|ruido|som alto|musica alta|gritaria)\b|\b(barulho|ruido|som alto|musica alta|gritaria)\b.{0,60}\b(vizinh[oa]|apartamento|unidade)\b/.test(s)) && !/\b(reclamar|reclamacao|formalizar|denunciar|denuncia|intervencao|providencia|sindico|administracao|resolver|multa|policia|190|amea[cç]a\w*|agress\w*|violencia|perigo|risco|socorro|urgente|imediat\w*|ja (falei|conversei|tentei|registrei|comuniquei)|nao quero (falar|conversar)|nao (adiantou|resolveu)|recusou|todos os dias|toda noite|ha (dias|semanas|meses)|ha \d+ horas)\b/.test(s);
  const privateRepair = /\b(eletricista|encanador|instalacao eletrica|rede eletrica)\b/.test(s);
  const emergency = /\b(pessoa[s]? presa[s]?|alguem preso|pres[oa] no elevador|incendio|fogo|cheiro de gas|choque eletrico|vazamento grave)\b/.test(s);
  return {directLink, internal, existing, greeting, authority, thanks, noise, privateRepair, emergency};
}
export function intentHints(input) {
  const f=signals(input), hints=[];
  if(f.emergency) hints.push('Priorize risco imediato e atendimento competente; não aguarde registro.');
  if(f.internal) hints.push('Há indício de tratativa AXIA/prestador. Não redirecione automaticamente a AXIA nem peça formulário de morador; se contexto conflitar, esclareça a finalidade.');
  if(f.existing) hints.push('Há indicação de registro anterior. Não peça novo formulário para o mesmo assunto nem afirme status sem consulta.');
  if(f.greeting||f.thanks) hints.push('Se for apenas saudação, apresentação ou agradecimento, acolha e encerre/aguarde sem formulário ou lista de serviços.');
  if(f.authority) hints.push('Responda à pergunta sobre competência/autonomia de forma conclusiva; não acrescente convite a reclamação.');
  if(f.noise) hints.push('Relato de ruído, inclusive pedido genérico de ajuda: se for início desse assunto e não houver risco, tentativa anterior ou recusa de diálogo no histórico pertinente, acolha, pergunte se é recorrente e se já conversou com o vizinho, se seguro. Não antecipe formulário, sanções, polícia ou limitações do síndico. Se contexto mudar a natureza do pedido, siga o contexto.');
  if(f.privateRepair) hints.push('Diferencie instalação privativa e rede geral; não ofereça contratação de profissional particular pela Administração.');
  if(!f.directLink) hints.push('Não inclua URL extensa de Google Forms sem necessidade concreta. Se for pertinente orientar ação, prefira o portal.');
  return hints.join('\n');
}
export function reviewDraft(answer,input) {
  const s=normalize(answer), f=signals(input), issues=[];
  if(!f.directLink && /https?:\/\/(?:docs\.google\.com\/forms|forms\.gle\/)/i.test(answer)) issues.push('Link de formulário não solicitado: use apenas portal se necessário.');
  if(!f.directLink && (f.greeting||f.thanks||f.authority||f.noise||f.internal||f.existing) && /\b(formulario oficial|registre (a|uma|sua)|formalize (a|uma|sua)|preencha o formulario)\b/.test(s) && !f.emergency) issues.push('Formalização automática incompatível com a intenção; não crie novo registro ou encaminhamento desnecessário.');
  if(f.noise && !f.emergency && /\b(nao consigo intervir diretamente|nao posso intervir diretamente|nao tenho como intervir diretamente)\b/.test(s) && !/\b(convers\w*|dialog\w*|pontual|recorrent\w*|frequencia)\b/.test(s)) issues.push('Não antecipe incapacidade de agir em pedido genérico de ajuda: considere a frequência e conversa segura, se o histórico não mostrar tentativa, recusa ou risco.');
  if(/\b(vou (repassar|encaminhar|avisar|notificar|solicitar)|ja (repass(ei|amos)|encaminhei|notifiquei|avisei)|posso (repassar|notificar|avisar|encaminhar)|quer que eu (avise|notifique|repasse|encaminhe))\b/.test(s)) issues.push('Promessa de ação humana não executada; substitua por orientação honesta de continuidade pelo canal.');
  if(f.internal && /\b(contate|entre em contato com|fale com|procure) (a )?(administradora )?axia\b/.test(s)) issues.push('Possível redirecionamento da própria AXIA; esclareça finalidade ou acolha a tratativa.');
  if(f.privateRepair && /\b(para solicitar um eletricista pela administracao|podemos mandar um eletricista|vou mandar um eletricista|vamos acionar um eletricista para voce)\b/.test(s)) issues.push('Não prometa serviço privativo; explique responsabilidade e origem coletiva possível.');
  if(f.emergency && /elevador/.test(normalize(currentMessage(input))) && !/0800\s*704\s*8783|193|bombeiros|otis/.test(s)) issues.push('Emergência de elevador: oriente OTIS e serviços de emergência conforme risco.');
  return issues;
}
export function normalizeLinks(answer,input) {
  if(signals(input).directLink) return answer.trim();
  return answer.replace(/https?:\/\/(?:docs\.google\.com\/forms\/[^\s]+|forms\.gle\/[^\s]+)/gi,PORTAL)
    .split('\n').filter((line,i,arr)=>!(line.trim()===PORTAL && arr.slice(0,i).some(x=>x.trim()===PORTAL))).join('\n').trim();
}
