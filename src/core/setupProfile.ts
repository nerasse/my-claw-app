import { connection } from './connection';
import { instructionsStore } from './instructions';
import {
  encodeInstructionsGet,
  encodeInstructionsSet,
  type InstructionEntry,
  type InstructionsFileFrame,
  type InstructionsSavedFrame,
} from './protocol';

const files = ['USER.md', 'SOUL.md', 'AGENTS.md'] as const;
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
  /** Choose one value. A second tap can clear it. */
  options?: string[];
  /** Examples the owner can tap, then edit in the free-text field. */
  suggestions?: string[];
  placeholder?: string;
};

export function profileQuestions(fr: boolean): Record<ProfileFile, ProfileQuestion[]> {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return {
    'USER.md': [
      {
        key: 'name', prompt: fr ? 'Comment t’appeler ?' : 'What should I call you?',
        label: fr ? 'Prénom ou pseudo' : 'Preferred name', placeholder: fr ? 'Par exemple, Lou' : 'For example, Alex',
      },
      {
        key: 'language', prompt: fr ? 'Dans quelle langue te répondre ?' : 'Which language do you prefer?',
        label: fr ? 'Langue' : 'Language',
        suggestions: fr ? ['Français', 'Anglais', 'La langue de mon message'] : ['English', 'French', 'Match my message'],
      },
      {
        key: 'region', prompt: fr ? 'Quel pays prendre en compte pour tes recherches ?' : 'Which country should I use for local searches?',
        label: fr ? 'Pays' : 'Country', placeholder: fr ? 'Par exemple, Belgique' : 'For example, Canada',
      },
      {
        key: 'zone', prompt: fr ? 'Quelle heure locale utiliser ?' : 'Which time zone should I use?',
        label: fr ? 'Fuseau horaire' : 'Time zone', suggestions: zone ? [zone] : undefined,
        placeholder: fr ? 'Par exemple, Europe/Paris' : 'For example, America/Toronto',
      },
      {
        key: 'work', prompt: fr ? 'Sur quoi veux-tu de l’aide en priorité ?' : 'What would you like help with first?',
        label: fr ? 'Priorité' : 'Priority',
        suggestions: fr ? ['Trouver un emploi', 'Organiser ma semaine', 'Rédiger des comptes rendus']
          : ['Find a job', 'Plan my week', 'Write meeting notes'],
      },
      {
        key: 'interests', prompt: fr ? 'Quels sujets t’intéressent ?' : 'What are you interested in?',
        label: fr ? 'Centres d’intérêt' : 'Interests',
        suggestions: fr ? ['Concerts près de chez moi', 'Voyages', 'Sport'] : ['Local concerts', 'Travel', 'Sports'],
      },
    ],
    'SOUL.md': [
      {
        key: 'assistant', prompt: fr ? 'Quel nom donner à ton assistant ?' : 'What should your assistant be called?',
        label: fr ? 'Nom de l’assistant' : 'Assistant name', suggestions: ['MyClaw', 'Milo', 'Nova'],
      },
      {
        key: 'persona', prompt: fr ? 'Comment décrirais-tu sa personnalité ?' : 'How would you describe its personality?',
        label: fr ? 'Personnalité' : 'Personality',
      },
      { key: 'tone', prompt: fr ? 'Comment te parler ?' : 'How should I address you?', label: fr ? 'Ton' : 'Tone',
        options: fr ? ['Tutoiement', 'Vouvoiement'] : ['Casual', 'Professional'] },
      { key: 'detail', prompt: fr ? 'Quelle longueur de réponse ?' : 'How much detail do you like?', label: fr ? 'Réponses' : 'Answers',
        options: fr ? ['Courtes', 'Avec un exemple', 'Détaillées'] : ['Brief', 'With an example', 'Detailed'] },
      { key: 'ideas', prompt: fr ? 'Souhaites-tu des suggestions ?' : 'When should I suggest next steps?', label: 'Suggestions',
        options: fr ? ['Spontanées', 'Sur demande'] : ['Proactively', 'Only when asked'] },
      {
        key: 'approval', prompt: fr ? 'Quand veux-tu que je te demande confirmation ?' : 'When should I ask for confirmation?',
        label: fr ? 'Demander confirmation' : 'Ask first',
        suggestions: fr ? ['Avant d’envoyer un message', 'Avant de modifier un fichier', 'Avant un achat']
          : ['Before sending a message', 'Before editing a file', 'Before a purchase'],
      },
    ],
    'AGENTS.md': [
      {
        key: 'planning', prompt: fr ? 'Pour une tâche en plusieurs étapes, par quoi commencer ?' : 'How should I start a larger task?',
        label: fr ? 'Première étape' : 'First step',
        suggestions: fr ? ['Résumer le but', 'Proposer un plan', 'Lister les priorités']
          : ['Summarize the goal', 'Suggest a plan', 'List the priorities'],
      },
      {
        key: 'research', prompt: fr ? 'Quand je cherche une information, que veux-tu voir ?' : 'What should I include in research results?',
        label: fr ? 'Résultats de recherche' : 'Research results',
        suggestions: fr ? ['Les liens vers les sources', 'Les dates de publication', 'Les nouveautés en premier']
          : ['Links to sources', 'Publication dates', 'Newest items first'],
      },
      {
        key: 'comparison', prompt: fr ? 'Comment t’aider à choisir entre plusieurs options ?' : 'How should I help you choose?',
        label: fr ? 'Comparaisons' : 'Comparisons',
        options: fr ? ['Un tableau comparatif', 'Le pour et le contre', 'Une recommandation expliquée']
          : ['A comparison table', 'Pros and cons', 'A recommendation with reasons'],
      },
      {
        key: 'recap', prompt: fr ? 'À la fin d’une tâche, que veux-tu retrouver ?' : 'What would you like at the end of a task?',
        label: fr ? 'Bilan' : 'Wrap-up',
        suggestions: fr ? ['Un résumé en trois points', 'Une liste à cocher', 'La prochaine étape']
          : ['Three key takeaways', 'A checklist', 'The next step'],
      },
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
  const headings: Record<ProfileFile, string> = {
    'USER.md': fr ? 'Mon profil' : 'About me',
    'SOUL.md': fr ? 'Préférences de conversation' : 'Conversation preferences',
    'AGENTS.md': fr ? 'Préférences de travail' : 'Working preferences',
  };
  const drafts: ProfileDraft[] = [];
  for (const template of templates) {
    const {file, origin, sha} = template;
    const notes = profileNotes(questions[file], answers);
    if (!notes) continue;
    const frame = await exchange(template, encodeInstructionsGet('default', file), 'instructions.file', signal);
    if (frame.type !== 'instructions.file' || frame.origin !== origin || frame.sha !== sha ||
        frame.editable !== true || typeof frame.content !== 'string') throw new ProfileConflict();
    // Keep the entire server template, including boundaries and workspace guidance.
    const content = `${frame.content.trimEnd()}\n\n## ${headings[file]}\n\n${notes}\n`;
    drafts.push({...template, content, notes});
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
