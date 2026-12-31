# Settings

The index is grouped by what a setting is about, one page per subject (owner, 2026-10-04: fourteen
rows in one list, and "General" / "Other" holding a bit of everything, read as chaos).

```
Settings                                   search: "voix", "clé", "thème"...
├─ Get started (banner)                    while a step is left; then under Advanced
├─ THIS APP
│  ├─ Appearance       theme · message size · folding (tools, reasoning)
│  ├─ Notifications    permission (browser) · sounds (phone)
│  └─ Updates          server · app · download on mobile data
├─ THE AGENT
│  ├─ Models           default · fallback · context cap · retry · providers and plans (+) · tags
│  ├─ Agents           the orchestrator and every agent
│  └─ Services         speech-to-text · text-to-speech · location · search · embeddings · browser
├─ WHAT THE AGENT CAN USE
│  ├─ Workspaces       folders and their instructions
│  ├─ Skills
│  └─ Tools            on/off · ask before running · › MCP servers · › approval history
└─ CONNECTION
   ├─ Server(s)        address · connect / disconnect · join with an invitation;
   │                   on Android: this one, the others, switch, add, rename, forget (docs/servers.md)
   ├─ Devices          add a device (invitation) · approve a request · paired devices
   └─ Advanced         connection state · this device (id, token) · diagnostics · raw config · get started
```

## First model

When the server has no provider, **Get started → Pick a model** opens the same
choices as **Models → +**. Choose an available plan to sign in, or choose a
service such as **OpenCode Go** and paste its API key. The preset fills in the
address. **Custom** remains available for another compatible endpoint. Once
a provider exists, **Pick a model** opens the default model picker directly.

## Guided profile

On a new server, **Get started → Personalize MyClaw** follows the model choice. Return
from **Settings → Advanced → Get started**. The guide uses the phone's French or
English locale, with English as the fallback. The questions are optional. Review the
answers, expand each file to see its complete text, then choose **Save my profile**.
No model call is made to generate these files. Avoid entering secrets. The default
workspace's instructions may be inherited by other workspaces and sent to the model.

The guide offers only `USER.md`, `SOUL.md` and `AGENTS.md` entries the server identifies as unchanged
templates in the default workspace. An existing profile, a disabled layer and an
inherited file are left alone. The stock `SOUL.md` stays in place above the new
preferences. These preferences do not change permissions. Configure approvals under
**Settings → Tools**. To revise a personalized file, open **Settings → Workspaces →
default**. The direct editor remains available on older servers.

Preview checks each requested file against the original listing. Saving echoes the
revision of an owned file, or requests creation for a fallback. Only a matching
`instructions.saved` acknowledges a write. Files are saved in order, so a
conflict or disconnect can leave some of them saved. The guide stops there. Return
to setup to refresh the list and check the server before retrying.

## One parent per page

`PARENT` in `src/app/settingsPages.ts` says where Back goes from a page whose parent never
changes; the page's own Back and the back cascade (`backCascade.ts`) both read it, so they cannot
disagree. The pages reached from more than one place keep their own rule in the cascade: the
model picker (`modelPickerFrom`), provider chooser (`providerAddFrom`), a workspace (`workspaceFrom`), an instruction
(`instructionBack`), and the setup (`setupFrom`: the index banner, or Advanced).

## The search

`src/core/settingsSearch.ts`: one entry per setting the owner may look for, with the page that
holds it and words in English and in French. Accents and case are ignored, a typed word matches
the start of a word, and the entries named by what was typed come first. Enter opens the first
result. What only the phone has (the APK update, its download on mobile data) is offered on the
phone only. A test walks every entry up to a row of the index: a setting cannot point at a page
nobody can reach.

## What moved, and what went

- General and Other are gone. Their settings each went to the page of their subject: the device
  credential and the server address to Devices, the connection state and the send queue to
  Advanced, the theme, the text size and the folding to Appearance, both updates to Updates, the
  notification permission to Notifications.
- The voice switch of General (Auto / Cloud / Local) wrote the same `voice.stt.mode` as the
  Speech-to-text card of Services: two controls for one setting. Services keeps it; the app no
  longer asks for `voice.mode`.
- The defaults (default model, fallback, retry) left Agents for Models, and the tags left their
  hidden row among the providers for a section of their own.
- The global context cap (`context.cap`) is a row of the Models defaults: it is the ceiling every
  agent, tag and conversation without its own falls back to, so it sits with the other fallbacks.
  Blank restores the server default (512k), 0 lifts it. The row says an agent or tag cap outranks
  it, because that is what made the value look ignored.
- MCP servers sit under Tools, the raw config under Advanced.
- "Security" became "connection" (owner, 2026-10-13), and Devices was three subjects in one page.
  The server has a page of its own; Devices is about adding and revoking devices, with the two
  ways in (an invitation this device shows, a request it approves; docs/web-pairing.md in the
  server repo); this device's id and token are values for diagnosing, on Advanced. The Pair button beside Connect is gone:
  a device that has no credential joins from the Join screen, which opens on every refusal that
  follows an attempt to connect.
- The drawer's "Agents" (the shared workers) is "Sub-agents": the orchestrator is the conversation
  itself, and the Agents settings page is where every agent, the orchestrator included, is set.

## Second pass (owner, 2026-10-04)

- "AI" became "the agent": the whole app is AI; Models, Agents and Services are what the agent is
  made of.
- Tool approvals left Security for Tools. The index row was an history for a feature the app could
  not turn on; each tool now has its "ask" switch (`tools.confirm`, server docs/tool-approvals.md),
  and the history is a row of the Tools page.
- The ChatGPT and Claude plans are providers, listed with the keyed ones under Models, not a
  Subscriptions section apart: "subscription or API key, it is a provider". A plan is named on the
  way in, several of a kind can exist, and each opens the same provider page as a keyed one: an
  `Account` row there leads to sign in, sign out and rename, while the model list, the usage and
  the settings live on the page itself (server docs/subscription-accounts.md).

## One provider page, one row (2026-11-28)

Every provider, plan or key, wears the same row in Models: name, engine or plan badge, discovery
and `off` chips, then one second line with the config key, its state and the model counts. A plan
row used to have its own component and wording; it is gone (`src/app/ProviderRow.tsx`).

Every provider also opens the same page (`ProviderScreen`):

- a status card: `Account` for a plan, `API key` for a keyed provider, then the `Active` switch;
- the `Usage` card when the provider publishes limits;
- the model card, with `+ declare a model` and the `not runnable (N)` section.

All card content shares the same inset (the row's own padding, no extra body padding), the cards
share one radius and one width, and the switches share one right edge. The counts read
`N runnable · M not runnable` whenever a provider has unavailable models, so a row and its page can
never disagree. The sign-in page is a sub-page now: `Back to provider`, or `Back to models` for a
plan just added.

## Adding and editing a provider (2026-10-05)

The `+` of the providers is a page (`provider-add`, parent `models`), in three groups:

```
Add a provider
├─ sign in, no key      ChatGPT plan · Claude plan            → named, then its sign-in page
├─ paste an API key     OpenRouter · OpenCode Go · OpenCode Zen · Claude API · OpenAI · Groq
│                       Mistral · DeepSeek · Google Gemini · xAI (Grok)   → the short form
└─ other                Custom                                → name, address, optional key
```

A page, not a sheet: thirteen rows do not fit a phone's sheet. The services are one table,
`src/core/providerServices.ts`: address, engine, the variable of the first account, the key page,
and `pricingProvider`, set because the big vendors publish no API address on models.dev, so a
second account keyed `openai-work` would otherwise go unpriced.

The form (`ProviderEditScreen`), for adding and editing alike:

```
┌ Add OpenRouter ─────────────────────────┐
│ name     [OpenRouter boulot        ]    │  key and variable follow it
│ API key  [••••••••••••             ]    │  Add waits for it (unless the variable holds one)
│          Get a key at openrouter.ai ↗   │
│ models   12 models found                │  editing only
│ ADVANCED ›                              │  folded, every provider, Custom included
│   key · engine · base url · variable    │
│   discover · prompt cache · replay      │
│   pricing / fallback · Claude version   │
│ [Add]                                   │
└─────────────────────────────────────────┘
```

- Adding, the key is the name folded the way the server folds an account's name
  (`OpenRouter boulot` → `openrouter-boulot`, numbered when taken) and the variable is
  `<KEY>_API_KEY`; the first account of a service keeps its usual one (`OPENROUTER_API_KEY`,
  `ANTHROPIC_API_KEY`). A second account is named `OpenRouter 2` until renamed, so two accounts
  never share a name, a key or a variable. Advanced can override both; once edited, they stop
  following the name.
- No check before saving (owner's choice). The key is sent before the declaration, and the provider's
  page opens at once on "asking the provider for its models…", then shows what the server's discovery
  found: the models, or the reason in words ("the key was refused: paste it again (HTTP 401)").
  The server keeps that reason per provider (`ProviderInfo.discovery`) and pushes the snapshot after
  every pass.
- Editing, the key line reads the provider's own `keyPresent`, never the variable list, which may
  not have arrived. A new key pasted there replaces the value of the provider's variable.
- Two providers never read alike: a name already used by another provider (its name, else its key),
  case aside, is refused on the way in and on a rename, for plans and keyed providers alike
  (`nameTaken`, and the plan's name sheet through `PromptSheet.invalid`). The server refuses the
  same in `upsertProvider`, and the names it picks itself (`/claude`, the CLI, a `.env` token) are
  numbered (`Claude 2`).
- Custom asks for an address; a key is optional (a local endpoint needs none), and with none it gets
  no variable at all.


## Switching a provider off, and renaming its key (2026-10-19, server 0.7.118)

The provider page carries an **Active** switch, one tap, no confirmation: off stops discovery,
hides its models from every picker, and makes tags, sessions and jobs route past it. The key and
the sign-in stay -- off is not a delete, and the server refuses to switch off the provider that
carries the global default (the error lands on the providers list).

The key field (Advanced) is an address, not a label: tags, agent pins, cron jobs, conversations
and the sign-in file all carry it. Saving with a changed key therefore does not rename at once:
the app asks `providers.rename.preview` first and opens a sheet naming what follows ("It follows
1 tag, 2 conversations, its sign-in"), and the rename itself -- one write everywhere -- runs only
on the confirm. A server older than 0.7.118 never answers the preview; the save then commits
after a short fallback, exactly like before the sheet existed.

The Claude account page now shows **who** is signed in (the email the server read at sign-in),
because two Claude plans are otherwise the same page: the PKCE flow alone cannot say which
account was approved, and the server refuses connecting one identity on two providers.
