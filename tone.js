// Phrase substitutions keep the writer's sentence and its facts intact.
// Each row contains equivalent phrases, followed by the preferred wording
// for professional, friendly and casual writing.
const phrases = [
  [["I'm", "I am", "I’m"], "I am", "I'm", "I'm"],
  [["we're", "we are", "we’re"], "we are", "we're", "we're"],
  [["you're", "you are", "you’re"], "you are", "you're", "you're"],
  [["they're", "they are", "they’re"], "they are", "they're", "they're"],
  [["it's", "it is", "it’s"], "it is", "it's", "it's"],
  [["there's", "there is", "there’s"], "there is", "there's", "there's"],
  [["I will", "I'll", "I’ll"], "I will", "I'll", "I'll"],
  [["we will", "we'll", "we’ll"], "we will", "we'll", "we'll"],
  [["do not", "don't", "don’t"], "do not", "don't", "don't"],
  [["does not", "doesn't", "doesn’t"], "does not", "doesn't", "doesn't"],
  [["cannot", "can't", "can’t"], "cannot", "can't", "can't"],
  [["is not", "isn't", "isn’t"], "is not", "isn't", "isn't"],
  [["are not", "aren't", "aren’t"], "are not", "aren't", "aren't"],
  [["will not", "won't", "won’t"], "will not", "won't", "won't"],
  [["I want to", "I would like to", "I'd like to", "I’d like to"], "I would like to", "I'd like to", "I'd like to"],
  [["I want", "I would like", "I'd like", "I’d like"], "I would like", "I'd like", "I'd like"],
  [["I am looking for", "I'm looking for", "I’m looking for", "I am seeking"], "I am seeking", "I'm looking for", "I'm looking for"],
  [["I would appreciate", "I'd appreciate", "I’d appreciate"], "I would appreciate", "I'd appreciate", "I'd appreciate"],
  [["I am trying to say that", "I'm trying to say that", "I’m trying to say that", "I am trying to convey that"], "I am trying to convey that", "I'm trying to say that", "I'm trying to say that"],
  [["I need help with", "I require assistance with"], "I require assistance with", "I need help with", "I need help with"],
  [["inform you that", "let you know that"], "inform you that", "let you know that", "let you know that"],
  [["make sure that", "ensure that"], "ensure that", "make sure that", "make sure that"],
  [["find out whether", "determine whether"], "determine whether", "find out whether", "find out whether"],
  [["I am sorry", "I'm sorry", "I’m sorry"], "I am sorry", "I'm sorry", "I'm sorry"],
  [["help me", "assist me"], "assist me", "help me", "help me"],
  [["get in touch with", "contact"], "contact", "get in touch with", "get in touch with"],
  [["get back to me", "respond to me"], "respond to me", "get back to me", "get back to me"],
  [["let me know", "inform me"], "inform me", "let me know", "let me know"],
  [["in order to", "to"], "to", "to", "to"],
  [["due to the fact that", "because"], "because", "because", "because"],
  [["prior to", "before"], "before", "before", "before"],
  [["subsequent to", "after"], "after", "after", "after"],
  [["in the event that", "if"], "if", "if", "if"],
  [["regarding this"], "regarding this", "about this", "about this"],
  [["with regard to", "with respect to"], "regarding", "about", "about"],
  [["is scheduled for", "is set for"], "is scheduled for", "is set for", "is set for"],
  [["was scheduled for", "was set for"], "was scheduled for", "was set for", "was set for"],
  [["utilize", "use"], "use", "use", "use"],
  [["additional", "extra"], "additional", "extra", "extra"],
];

const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalize = value => value.toLowerCase().replace(/’/g, "'");
const lookup = new Map();
for (const [variants, professional, friendly, casual] of phrases) {
  for (const variant of variants) lookup.set(normalize(variant), { professional, friendly, casual });
}
const alternatives = [...lookup.keys()].sort((a,b) => b.length-a.length)
  .map(value => escapePattern(value).replace(/'/g, "['’]"));
const pattern = new RegExp('\\b(?:' + alternatives.join('|') + ')\\b', 'gi');
const protectedText = /(`[^`]*`|https?:\/\/[^\s]+|\b[^\s@]+@[^\s@]+\.[^\s@]+|"[^"]*"|“[^”]*”)/g;

function matchCase(source, replacement) {
  if (source === source.toUpperCase() && source.length > 1) return replacement.toUpperCase();
  if (/^[A-Z]/.test(source) && /^[a-z]/.test(replacement)) return replacement[0].toUpperCase()+replacement.slice(1);
  return replacement;
}

export function rewriteTone(sentence, tone) {
  if (!['professional','friendly','casual'].includes(tone)) return null;
  // Handle requests without changing the requested action or its objects.
  const request=sentence.match(/^(Please\s+)(send|share|provide|review|check|confirm|forward|explain|help)\b(.+?)[.!?]?$/i);
  if (request) {
    const opening={professional:'Could you please',friendly:'Could you',casual:'Can you'}[tone];
    return opening+' '+request[2].toLowerCase()+request[3].replace(/[.!?]+$/,'').trimEnd()+'?';
  }
  const question=sentence.match(/^(?:Can|Could) you(?: please)?\s+(.+?)\?$/i);
  if (question) {
    const opening={professional:'Could you please',friendly:'Could you',casual:'Can you'}[tone];
    const result=opening+' '+question[1]+'?';
    return result===sentence?null:result;
  }
  const indirect=sentence.match(/^I need you to\s+(.+?)[.!]$/i);
  if(indirect){
    const opening={professional:'Could you please',friendly:'Could you',casual:'Can you'}[tone];
    return opening+' '+indirect[1]+'?';
  }
  const opinion=sentence.match(/^I think (?:that\s+)?(?=(?:the|this|it|we|you|they|he|she|there|I)\b)/i);
  if(opinion && tone==='professional'){
    const rest=sentence.slice(opinion[0].length);
    return 'In my view, '+rest;
  }
  const result=sentence.split(protectedText).map((part,index) => {
    if (index % 2) return part;
    let revised=part.replace(pattern, (match,offset) => {
      const replacement=lookup.get(normalize(match))[tone];
      // A subject contraction cannot stand at the end of a clause.
      if(/(?:I'm|we're|you're|they're|it's|there's|I'll|we'll)$/i.test(replacement) &&
        !/^\s+[\p{L}\p{N}]/u.test(part.slice(offset+match.length))) return match;
      return matchCase(match,replacement);
    });
    if(index===0){
      revised=revised.replace(/^(Thank you|Thanks)(?=\s+for\b|[.!?,]|$)/i, match =>
        matchCase(match,tone==='casual'?'thanks':'thank you'));
    }
    revised=revised.replace(/\b(approximately|roughly|about)\s+(?=\d)/gi, match =>
      matchCase(match.trim(),tone==='professional'?'approximately':'about')+' ');
    return revised;
  }).join('');
  return result===sentence?null:result;
}
