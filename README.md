# RPG Living Scene

<p>
<img width="2989" height="1376" alt="Gemini_Generated_Image_a78c1e554b6cc0eb" src="https://github.com/user-attachments/assets/e490146c-9b78-4419-9a31-b3e289a86d38" />
</p>

A SillyTavern extension that gives your **group chats a background**. Characters who are present in the scene but aren't the one speaking drop short reactions as **glassy bubbles floating beside the messages** — a quiet remark, a 💭 thought they'd never say out loud, or two of them whispering to each other. Answer a bubble and that character replies properly, in the main chat, with their own card.

**Version 1.11.0**

---

## ✨ Features

- 💬 **Ambient bubbles** — up to a few short reactions per message, generated in **one API call** for the whole cast.
- 💭 **Thoughts** — some reactions are inner thoughts, drawn in their own dreamier style (optional).
- 🗨 **Background whispers** — two present characters can murmur to each other about what just happened, in a tight little side thread.
- 🎭 **Roster** — one click shows who is in the scene: group members, your own NPCs (no card needed) and NPCs the **RPG Diary** already knows. Toggle anyone in or out.
- 🤖 **Auto-presence** — characters mentioned in recent messages count as present automatically, marked *auto* in the roster.
- ✎ **Aliases & notes** — give a character alternate spellings (fixes translated cards and declensions) and a hand-written character note that outranks the card.
- 🧠 **Line memory** — each character sees their own recent bubbles, so their attitude evolves instead of repeating.
- 💬 **Reply from a bubble** — a mini input right in the bubble sends your line to the main chat and triggers **that character's** reply. Your line can quote what they said.
- 🔄 **Reroll** — regenerate a single bubble without touching the others.
- 🪄 **Stir the scene** — a wand by the newest message generates reactions on demand, ignoring the dice.
- 📝 **Injection** — the bubbles are handed to your main model as quiet context (with depth control), so you can answer them and the story keeps them canon.
- 🙋 **Reacts to you too** — optional, with its own lower chance: the room can respond to **your** messages, not just the bot's.
- 🎬 **Small \*actions\*** — bubbles may carry a tiny physical beat (optional, off by default).
- 🌍 **Bilingual UI (RU / EN)** — the AI writes in the interface language.

## 📦 Install

Copy the `RPG-Living-Scene` folder into:

```
SillyTavern/data/<user>/extensions/
```

Reload SillyTavern and enable it in **Extensions → RPG Living Scene**.

## ⚙️ Setup

1. Enable **Living Scene**.
2. Pick the **interface language** (English / Русский).
3. Fill in **API Settings** (URL / key / model) — any OpenAI-compatible text endpoint (default: OpenRouter). A small cheap model is plenty.
4. Open a group chat and press the 🎭 button at the bottom-right to choose who is in the scene.

Everything else is optional tuning: reaction chance, max reactions per message, per-character cooldown, whisper chance, and how far below the message the bubbles start on each side.

## 🧠 How it decides who speaks

- The **current speaker** never gets a bubble.
- Neither does anyone with **attributed direct speech** in the same message — their voice is already on screen. Silent observers stay eligible, however often they're described.
- Anyone who barked recently sits out for a few messages (whispers are exempt).
- One bubble per character per message; a character in a whisper exchange doesn't also get a separate line.
- Reactions that merely echo a line already in the text are dropped.

## 🔗 Works with the suite

- **RPG Diary** — NPC dossiers become scene characters, with their role and personality feeding the prompt.
- **RPG Scene Card** — drives Novel Mode's corner info strip and live atmospheric lighting/weather effects.
- **Suite Themes** — the Roster drawer automatically adapts to all five suite looks (`Wax`, `Detective`, `Cute`, `Midnight Garden`, `Field Journal`).
- **Dual-Model Thoughts** — the left column starts lower by default so the two don't overlap; adjust the offsets in settings if your layout differs.

## 💾 Storage

Presence, custom NPCs, aliases and notes live in the chat's own metadata; the bubbles are stored on the messages they belong to and survive reloads. Bubbles are tied to the swipe they were written for, so swiping away a reply takes its reactions with it.

# 🎬 Who speaks next (group chats)

In a group, somebody has to decide who answers. Left alone, either everyone
answers every line, or one character quietly starts playing all the others.
Living Scene now decides — and it decides from the line you just wrote.

**Version 1.9.0**

---

## How it reads a line

- 🗣️ **Addressed by name** — *"Albert, pour me a drink"* → Albert answers. Nicknames
  from the roster count too.
- 👀 **Looked at, turned to, nodded at** — *"\*Jenny looked at Albert and nodded.\*"* →
  Albert answers. A look is an address.
- 💬 **Named inside speech, in the third person** — *"Sebastian helped me a lot"* → nobody
  is summoned. Talking **about** someone is not talking **to** them.
- 🧍 **Alone with one character** → they answer, no name needed.
- ➡️ **Nobody new addressed** → the conversation carries on with whoever you were
  already talking to.
- 🤫 **Still nothing** → nobody is triggered and the turn stays yours. Silence is a
  valid answer, and the default one.
- 🧠 Unsure? One short request to the **side model** (the same one that writes the
  bubbles) settles it. Small prompt, one line back — a local model is plenty.

Muted members never answer, and neither does anyone you switched off in the roster.

## ⚙️ Settings

| Setting | What it does |
|---|---|
| Hand the turn to whoever is addressed | The feature itself. Works with the bubbles off. |
| After my message | Decide once you have written. |
| Let characters answer each other | They may reply to each other, not only to you. |
| Replies in a row without me | 0–5. How far a conversation may run before it is your turn again. |
| Confidence needed | 0–1. Lower it to act on a mere mention, raise it for name-only. |
| Never the same character twice running | Keeps one voice from holding the floor. |
| Ask the side model when unclear | Turn off to keep it rules-only and free. |
| Ask them to speak only as themselves | Injects a short note so one character stops writing everyone else's lines. |
| Still nobody → a random enabled member | Lets SillyTavern draw a random unmuted member. Off by default. |

## 📋 One requirement

The group's own reply order must be set to **Manual** — *"characters reply… when you
say so"*. On any automatic order SillyTavern picks speakers by itself, and two
directors means three characters queued instead of one.

There is a button for it in the settings: **Set this group to reply manually**. Some
themes hide that dropdown; the button writes the same field. The line under it always
shows the current state.

# 📖 Visual Novel & Cinema Mode

<img width="1887" height="899" alt="Screenshot_13" src="https://github.com/user-attachments/assets/89949274-5093-4ccb-8498-792592cd2d9d" />


**Version 1.11.0**

---

- 💬 **Ambient reactions in Novel Mode** — background speech, `💭` thoughts, and `🗨` whispers from present characters appear directly inside the novel overlay, styled to match the selected box (`Parchment`, `Grimoire`, `Twilight`, `Ribbon`, `Glass`), with reply prefill, single-bark reroll, dismiss, and a compact collapse pill on narrow screens. Reactions hide automatically during full-screen CGs, hidden UI, exploration, or player choices.
- 🎞️ **Cinema Mode**:
  - **Auto-read (`A`)** — automatically advances to the next line after TTS playback finishes (plus a brief beat) or after a reading-length timer with a thin progress bar; pauses automatically on player choices, input focus, or open overlays.
  - **Hide UI (`H`)** — fades out all novel panels for unobstructed artwork/CG viewing; clicking the stage or pressing `H` / `Escape` restores the interface without skipping the current line.
  - **Journal voice replay** — each voiced row in the Novel Journal has a direct play/stop button.
- 🌦️ **Scene Atmosphere** *(optional, `Atmosphere from Scene Card`)* — reads time of day and weather from RPG Scene Card to tint lighting (`dawn`, `day`, `dusk`, `night`) and render subtle particles (`rain`, `storm`, `snow`, `fog`, `motes`, softened indoors), while hiding the card's own background particle layer behind Novel Mode.
- 🎙️ **Unified RU / EN voice matching** — Cyrillic and Latin spellings of the same character name automatically resolve to one shared voice (prioritizing the character card), and duplicate saved voice entries are merged automatically on load and chat switch.
- 🎨 **Suite-themed Roster + polish** — the Roster drawer adapts cleanly across all five suite themes (`Wax`, `Detective`, `Cute`, `Midnight Garden`, `Field Journal`); layered `Escape` handling keeps Memories viewer/gallery navigation isolated, and bubble tracking is `requestAnimationFrame`-coalesced for smooth scrolling.

## Screenshots
<img width="1898" height="873" alt="626275503-6747279d-a001-446b-a3b4-4b0f798e4f7f" src="https://github.com/user-attachments/assets/4709868b-6f66-4ce9-a524-fb3fd9b96e99" />
