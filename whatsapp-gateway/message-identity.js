export const MAXBOT_WHATSAPP_SIGNATURE = 'MaxBot • Inteligência do Monções';
const PREVIOUS_SIGNATURES = [
  '🔹 MaxBot | Inteligência do Monções',
  '🔹 MaxBot | Agente virtual de Gestão Condominial',
  '🔹 MaxBot | Assistente virtual do Edifício Monções',
  '🤖 MaxBot | Agente Virtual do Edifício Monções',
  '🔹 MaxBot | Agente de Gestão Condominial'
];
export function identifyAutomatedWhatsAppMessage(text) {
  let body = typeof text === 'string' ? text.trim() : '';
  if (!body) return '';
  for (let i=0;i<5;i+=1) {
    const prefix=[MAXBOT_WHATSAPP_SIGNATURE,...PREVIOUS_SIGNATURES].find(signature=>body.startsWith(signature));
    if (!prefix) break;
    body=body.slice(prefix.length).trimStart();
  }
  return MAXBOT_WHATSAPP_SIGNATURE + '\n\n' + body;
}
