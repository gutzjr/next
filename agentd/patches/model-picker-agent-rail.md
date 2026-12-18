# Model picker: agent rail, clean rows and an effort footer

The web model picker put every agent's models in one list, each row carrying its source, billing
badge, star and shortcut, and the composer showed reasoning effort as a column of radio rows. The
redesign makes the popup read in three parts: a full-width "Search all models and agents..." bar on
top, a rail of agent icons on the left, and the open agent's models as clean rows — the name, a
check on the selected one, and the star and jump key only on hover. Search spans every agent at
once and only then do rows draw their agent's icon. A source label and chooser appear only when the
agent has more than one source (its own sign-in, gateways), and a billing badge only then or when
the route is metered or a gateway key. An agent whose models need a newer CLI heads its list with
"Requires {Codex CLI} {version}+" and an **Update** button (or **Settings** when it cannot update
here), with those models greyed out under it. The composer picker's footer replaces the effort
column: the level's short label ("Med"), a dotted slider over the agent's levels, and outlined
**Ultracode** and **Fast** toggles; other options become compact chips and the permissions menu an
icon. Keyboard paths stay: ArrowLeft from the start of the search enters the rail, ArrowRight
leaves it, and list navigation, Cmd+1..9 jumps and the composer.effort / composer.mode shortcuts
keep working.

Ours: `apps/web/src/components/agentd/ModelPickerAgentRail.tsx`,
`apps/web/src/components/agentd/ModelPickerEffortSlider.tsx`,
`apps/web/src/components/agentd/ModelPickerUpdateNotice.tsx`, and this note.

## Upstream files changed

- `apps/web/src/components/ui/combobox.tsx` — `ComboboxSearchInput` gains a `bar` variant (full-width, taller) and `ComboboxItem` a `flush` variant for the picker's plain rows.
- `apps/web/src/components/chat/ModelPickerContent.tsx` — The rail and per-agent tabs: rows group by agent, search spans all agents, notices scope to the open agent, and the update header leads its list.
- `apps/web/src/components/chat/ModelListRow.tsx` — Rows rest as the name plus a trailing check; the agent icon only while searching; source, chooser, star and jump key on hover or with several sources.
- `apps/web/src/components/chat/ProviderModelPicker.tsx` — Docked means a footer is given; the effort column and `DockedPickerContext` are gone, and `focusEffort` points at the footer's slider.
- `apps/web/src/components/chat/ComposerModelEffort.tsx` — The footer row: short effort label, the dotted slider, outlined Ultracode and Fast toggles, chips for other options, permissions as an icon menu.
- `apps/web/src/components/chat/ComposerControlsBar.tsx` — Drops the effort column prop.
- `apps/web/src/components/chat/ProviderModelPicker.browser.test.tsx` — Rows no longer merge across agents; the rail, per-agent badges and the thinner rows.
- `apps/web/src/components/chat/ProviderModelPicker.composition.browser.test.tsx` — The search bar's new placeholder.
- `apps/web/src/components/chat/ComposerModelEffort.browser.test.tsx` — The footer slider and toggles in place of the column.
- `apps/web/src/components/ChatView.handoffCompaction.browser.test.tsx` — The search bar's new placeholder.
- `apps/web/src/i18n/translations/en.json` — The new picker and footer copy.
- `apps/web/src/i18n/translations/de.json` — The same in German.
- `apps/web/src/i18n/translations/es.json` — The same in Spanish.
- `apps/web/src/i18n/translations/fr.json` — The same in French.
- `apps/web/src/i18n/translations/ja.json` — The same in Japanese.
- `apps/web/src/i18n/translations/ko.json` — The same in Korean.
- `apps/web/src/i18n/translations/pl.json` — The same in Polish.
- `apps/web/src/i18n/translations/pt-BR.json` — The same in Brazilian Portuguese.
- `apps/web/src/i18n/translations/ru.json` — The same in Russian.
- `apps/web/src/i18n/translations/sv.json` — The same in Swedish.
- `apps/web/src/i18n/translations/zh.json` — The same in Chinese.
