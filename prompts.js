// Prompts sent to secondary AI models — keep every word untouched.

/* ---------- who someone is, for the side model: never a card cut off in the middle ----------
   A long card is condensed once (the same way RPG Map does it, with the same instructions) and the
   brief is kept until the card's text changes. RPG Map's own brief of that card is used when it has
   one (read, never written), so a card is never condensed twice. */
export const BRIEF_PROMPT = `Condense the character description below into a compact brief for a writer who will show this character in short, everyday scenes.
Keep only what the text states — never add, guess or embellish. Keep every name exactly as written.
Include, where the text gives them: who they are and what they do; their appearance; family and the people close to them, and their relationships with everyone the text mentions (names, and how they feel about each other); their present situation, goals and worries; habits, routine and interests; how they talk.
Aim for about 250 words, but never drop a relationship or the appearance to make it shorter.
Plain text, short lines, no headings. Write it in the same language as the description.
Output strictly JSON: {"brief":"..."}`;

export function barksSysPrompt({ castLines, activeLine, maxN, kinds, chatterRule, allowActions, langName }) {
    return `You are directing ambient BACKGROUND life in a roleplay scene. These characters are present in the room but are NOT speaking in the current beat:
${castLines}${activeLine}

Given the latest scene below, write 0 to ${maxN} very short reactions — like background barks in a video game. Rules:
- Only characters who would NATURALLY react right now. Silence is a valid answer (empty list).
- At most ONE reaction PER character — never two lines from the same person.
- PREFER spoken remarks ("say"); use "think" only when the character would certainly keep it inside.
- Reactions do NOT have to focus on the player: a character may mutter about their own business, the room, or another character entirely.
- CONSISTENCY IS LAW: a reaction must fit the facts of the scene text. Never make a character comment on something that did not happen (e.g. scolding someone for talking when that someone stayed silent).
- NEVER repeat or paraphrase a line that is already IN the scene text — react to it, add to it, but do not echo it.
- Let each character's attitude EVOLVE from their own recent lines — a small arc, never the same quip twice.
- Ground each line in a CONCRETE detail of the scene — an object, a gesture, a spoken word — not a generic quip.
- Each reaction: max 18 words, sharply in that character's voice, kind ${kinds}.${chatterRule}
- No narration inside "text", no asterisks, no addressing the reader. React to what JUST happened.${allowActions ? '\n- Optionally add "action": a tiny physical beat accompanying the line (max 7 words, no asterisks), e.g. adjusting glasses, glancing at the door.' : ''}
- Language of every "text"${allowActions ? ' and "action"' : ''}: ${langName}.
Output strictly JSON: {"barks":[{"name":"","kind":"say","text":""${allowActions ? ',"action":""' : ''}}]}`;
}

export function regenBarkSysPrompt({ name, persona, kindTxt, prevText, langName }) {
    return `You write ONE short ambient background reaction for the character "${name}" (${persona}), who is present in the scene but not the current speaker.
Rules:
- Exactly ONE line, max 18 words, sharply in their voice, as ${kindTxt}.
- CONSISTENT with the scene facts; grounded in a concrete detail (an object, a gesture, a spoken word).
- It MUST be clearly DIFFERENT from their previous line: "${String(prevText).slice(0, 160)}".
- No narration, no asterisks. Language: ${langName}.
Output strictly JSON: {"kind":"say","text":""}`;
}

export function whoSpeaksPrompts(lang, roster, text) {
    const sys = lang === 'ru'
        ? 'Ты ведёшь групповую сцену. Отвечай только JSON.'
        : 'You are directing a group scene. Answer with JSON only.';
    const user = (lang === 'ru'
        ? `КТО ПРИСУТСТВУЕТ:\n${roster}\n\nПОСЛЕДНЯЯ РЕПЛИКА:\n${text}\n\nНазови того единственного, чьего ответа действительно ждут: к кому обратились, кого спросили, обвинили, тронули. Если ни на кого конкретно не указывает — верни пустое имя, это нормальный ответ.\nТолько JSON: {"speaker":"","confidence":0.0}`
        : `WHO IS PRESENT:\n${roster}\n\nTHE LAST LINE:\n${text}\n\nName the one character whose reply is genuinely expected — addressed, asked, accused, touched. If nothing points at anyone in particular, return an empty name; that is a normal answer.\nJSON only: {"speaker":"","confidence":0.0}`);
    return { sys, user };
}

export function cutListNames(names) { return names.length < 2 ? names.join('') : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1]; }
export function cutText(c, user = 'You') {
    const u = user || 'You';
    return `[Next reply only — a cutaway. Leave ${u} and the current scene. Show what ${cutListNames(c.names)} are doing right now${c.place ? `, at ${c.place}` : ''}, as a short scene of its own in the same style and tense. ${u} is not there, does not appear, and learns nothing of it. End the cutaway with them; do not return to ${u}.]`;
}

export const VOICE_PICK_PROMPT = `You cast voices for a visual novel. Read the character and pick the one voice that fits them best.
Character: {NAME}
{CARD}
Voices:
{LIST}
Answer with the voice id only.`;

export const VOICE_JA_PROMPT = `Translate the line into natural spoken Japanese, the way this character would say it in an anime. Keep the meaning, the feeling and the manner: {MANNER}. Names stay names, written in katakana. Only the line itself, nothing added.
Reply as JSON: {"ja": "the Japanese line"}`;

export function partsSys({ playerName = 'User', labels = [], cgOn = false } = {}) {
    return `You read one roleplay reply that has been cut into numbered pieces. For EACH piece say whose it is:
- a spoken line: the person who says it;
- an action, a gesture, a look, an inner state: the person it is about;
- narration about the place, the weather, several people at once, or nobody in particular: "-".
Use the names exactly as listed under CAST when it is one of them (aliases count as that person). The player is "${playerName}".
Someone new who is not in the cast: use the name the text gives them; if the text never names them, a short label from the text (for example "the girl") — in the reply's own language and words, as the text calls them (a Russian reply: "камердинер", not "the valet") — the same label every time; a label listed under LABELLED BEFORE is reused for the same person.
A label is for a person only — never an object, a wound, a body part or a place. Narration about things, rooms or what someone finds is "-" unless it is clearly that person's own action.
When PRESENT NOW is given, a cast member who is not in it is not in the scene: a piece that only mentions them is not theirs.
Follow who is meant by "he", "she", "they" from the pieces around and from the earlier messages.
A sentence about another person inside someone's paragraph ("Megumin, however, was already asleep") is that other person's.
Never guess who is behind something nobody is named or meant in ("The hallway door clicks open behind you" with no one seen): that is "-".
A spoken line is never "-": somebody says it. A line and its tag ("…," he began / «…», — сказал он) belong to the same person, and so do the lines one person says in a row.
If you truly cannot tell, "?".
A piece that ends in "→ Name" is already settled by the text itself: give it that name (you may leave it out of the answer).
Also say how each cast member who appears is actually written in this reply, if it differs from the cast name (a card named «Уильям» may be "William" in an English reply).
For every spoken piece also say how the speaker feels saying it, one word from this list: ${labels.join(', ')}.
${cgOn ? CG_LINE + '\n' : ''}Answer with JSON only: the number of every piece and whose it is, the written forms, and the feelings —
{"who":{"0":"Name","1":"-","2":"?",...},"forms":{"Cast name":["form as written"]},"feel":{"1":"joy",...}${cgOn ? ',"cg":""' : ''}}`;
}

export const CG_LINE = `Also: if this beat is a true turning point that a visual novel would show as a full-screen illustration (a confession, a first kiss, a reunion, a betrayal, a battle's climax), describe it for an artist in "cg" — who is in it, pose, place, light, mood — in one English sentence. Otherwise leave "cg" empty. Most beats are not.`;
