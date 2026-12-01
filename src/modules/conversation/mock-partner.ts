/**
 * The offline partner. Deterministic and clearly not a language model: it
 * follows the director's move using the pack's own questions, so the whole
 * conversation flow can be tested without credentials. Its quality says
 * nothing about a live model's.
 */
interface MockData {
  direction_json: { move: string };
  focus_json: { ask: string; follow_ups: string[]; follow_up_index: number; closing: string };
  history_json?: { speaker: string; text: string }[];
}

const ACKS = ['Thanks for telling me that.', 'That sounds interesting.', 'I see, thank you for sharing.', 'That is good to know.'];

export function mockPartner(data: MockData): string {
  const { move } = data.direction_json;
  const f = data.focus_json;
  const turn = (data.history_json ?? []).filter((t) => t.speaker === 'learner').length;
  const ack = ACKS[turn % ACKS.length];
  const followUp = f.follow_ups[f.follow_up_index % f.follow_ups.length];
  let text: string;
  switch (move) {
    case 'ask_subtopic': text = `${ack} ${f.ask}`; break;
    case 'follow_up': text = `${ack} ${followUp}`; break;
    case 'invite_more': text = 'Could you tell me a little more, maybe with an example?'; break;
    case 'simplify': text = `No problem, take your time. ${f.follow_ups[0]}`; break;
    case 'closing_question': text = `${ack} ${f.closing}`; break;
    case 'goodbye': text = 'Thank you for a lovely conversation. You kept going well, so keep practising and goodbye for now.'; break;
    default: text = f.ask;
  }
  return JSON.stringify({ text });
}
