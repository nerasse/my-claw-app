import { connection } from './connection';
import { instructionsStore } from './instructions';
import {
  encodeInstructionsGet,
  encodeInstructionsSet,
  type InstructionEntry,
  type InstructionsFileFrame,
  type InstructionsSavedFrame,
} from './protocol';

const files = ['USER.md', 'SOUL.md'] as const;
export type ProfileFile = typeof files[number];
export type ProfileTemplate = { file: ProfileFile; sha: string; origin: 'own' | 'fallback' };
export type ProfileDraft = ProfileTemplate & { content: string; notes: string };

export const frenchProfile = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('fr');

/** The server compares the actual contents against its shipped templates. Missing verdicts
 * (older servers), inherited layers and disabled files belong in the manual editor. */
export function profileTemplates(entries: InstructionEntry[]): ProfileTemplate[] {
  const available: ProfileTemplate[] = [];
  for (const file of files) {
    const current = entries.find(e => e.workspace === 'default' && e.file === file);
    if (current?.template === true && !current.off && !current.empty && typeof current.sha === 'string' && current.sha &&
        (current.origin === 'own' || current.origin === 'fallback')) {
      available.push({ file, sha: current.sha, origin: current.origin });
    }
  }
  return available;
}

export type ProfileQuestion = {
  key: string;
  prompt: string;
  label: string;
  options?: string[];
};

export function profileQuestions(fr: boolean): Record<ProfileFile, ProfileQuestion[]> {
  return {
    'USER.md': [
      { key: 'name', prompt: fr ? 'Comment t’appeler ?' : 'What should I call you?', label: fr ? 'Prénom ou pseudo' : 'Preferred name' },
      { key: 'language', prompt: fr ? 'Dans quelle langue te répondre ?' : 'Which language do you prefer?', label: fr ? 'Langue' : 'Language' },
      { key: 'region', prompt: fr ? 'Dans quel pays vis-tu ?' : 'Which country are you in?', label: fr ? 'Pays' : 'Country' },
      { key: 'zone', prompt: fr ? 'Quel fuseau horaire utiliser ?' : 'Which time zone should I use?', label: fr ? 'Fuseau horaire' : 'Time zone' },
      { key: 'work', prompt: fr ? 'Sur quoi travailles-tu ?' : 'What are you working on?', label: fr ? 'Activité' : 'Work' },
      { key: 'interests', prompt: fr ? 'Qu’est-ce qui t’intéresse ?' : 'What are you interested in?', label: fr ? 'Centres d’intérêt' : 'Interests' },
    ],
    'SOUL.md': [
      { key: 'assistant', prompt: fr ? 'Quel nom donner à ton assistant ?' : 'What should your assistant be called?', label: fr ? 'Nom de l’assistant' : 'Assistant name' },
      { key: 'tone', prompt: fr ? 'Comment te parler ?' : 'How should I address you?', label: fr ? 'Ton' : 'Tone',
        options: fr ? ['Tutoiement', 'Vouvoiement'] : ['Casual', 'Professional'] },
      { key: 'detail', prompt: fr ? 'Quelle longueur de réponse ?' : 'How much detail do you like?', label: fr ? 'Réponses' : 'Answers',
        options: fr ? ['Courtes', 'Détaillées'] : ['Brief', 'Detailed'] },
      { key: 'ideas', prompt: fr ? 'Souhaites-tu des suggestions ?' : 'When should I suggest next steps?', label: 'Suggestions',
        options: fr ? ['Spontanées', 'Sur demande'] : ['Proactively', 'Only when asked'] },
      { key: 'approval', prompt: fr ? 'Avant quelles actions faut-il te demander ton accord ?' : 'Which actions should I ask you about first?', label: fr ? 'Demander avant' : 'Ask before' },
    ],
  };
}

/** A form answer is always one Markdown item, including when pasted from multiple lines. */
export function profileNotes(questions: ProfileQuestion[], answers: Record<string, string>): string {
  return questions.flatMap(({key, label}) => {
    const answer = answers[key]?.trim().replace(/\s+/g, ' ');
    return answer ? [`- **${label}** — ${answer}`] : [];
  }).join('\n');
}

export class ProfileConflict extends Error {}

/** A queued frame is not an acknowledgement. The wire protocol identifies a response by
 * workspace and filename, so the guide never pipelines two requests. */
async function exchange(
  template: ProfileTemplate,
  text: string,
  expected: 'instructions.file' | 'instructions.saved',
  signal: AbortSignal,
): Promise<InstructionsFileFrame | InstructionsSavedFrame> {
  if (signal.aborted || await connection.getState() !== 'connected' || signal.aborted) throw new Error();
  const { file } = template;
  // A layer policy change is broadcast as a new listing. Disabling a file
  // leaves its hash unchanged, so the server's write guard alone cannot catch it.
  if (expected === 'instructions.saved') {
    const latest = profileTemplates(instructionsStore.getSnapshot().entries).find(entry => entry.file === file);
    if (!latest || latest.sha !== template.sha || latest.origin !== template.origin) throw new ProfileConflict();
  }
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      offFrame();
      offState();
      signal.removeEventListener('abort', fail);
    };
    const fail = () => { stop(); reject(new Error()); };
    const timer = setTimeout(fail, 15000);
    const offState = connection.onState(status => { if (status.state !== 'connected') fail(); });
    const offFrame = connection.onFrame(frame => {
      if (frame.type === 'error' && frame.scope === 'instructions') return fail();
      if (frame.type !== expected || frame.file !== file || frame.workspace !== 'default') return;
      stop();
      resolve(frame);
    });
    signal.addEventListener('abort', fail);
    connection.send(text).then(sent => { if (!sent) fail(); }, fail);
  });
}

export async function previewProfile(
  templates: ProfileTemplate[],
  answers: Record<string, string>,
  signal: AbortSignal,
  fr = frenchProfile,
): Promise<ProfileDraft[]> {
  const questions = profileQuestions(fr);
  const drafts: ProfileDraft[] = [];
  for (const template of templates) {
    const {file, origin, sha} = template;
    const notes = profileNotes(questions[file], answers);
    if (!notes) continue;
    const frame = await exchange(template, encodeInstructionsGet('default', file), 'instructions.file', signal);
    if (frame.type !== 'instructions.file' || frame.origin !== origin || frame.sha !== sha ||
        frame.editable !== true || typeof frame.content !== 'string') throw new ProfileConflict();
    // Preserve the server's own SOUL.md, especially its boundaries, across template revisions.
    const heading = file === 'SOUL.md'
      ? frame.content.trimEnd() + (fr ? '\n\n## Préférences de conversation' : '\n\n## Conversation preferences')
      : fr ? '# Mon profil' : '# About me';
    drafts.push({...template, content: `${heading}\n\n${notes}\n`, notes});
  }
  return drafts;
}

export async function saveProfile(
  drafts: ProfileDraft[],
  signal: AbortSignal,
  onSaved: (file: ProfileFile) => void,
): Promise<void> {
  for (const draft of drafts) {
    const {file, content, origin, sha} = draft;
    const request = encodeInstructionsSet('default', file, content, origin === 'own' ? sha : undefined);
    const frame = await exchange(draft, request, 'instructions.saved', signal);
    if (frame.type !== 'instructions.saved') throw new Error();
    if (frame.conflict) throw new ProfileConflict();
    if (frame.ok !== true || !frame.sha) throw new Error();
    if (signal.aborted) return;
    onSaved(file);
  }
}
