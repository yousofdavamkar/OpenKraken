import { useSyncExternalStore } from 'react';
import type { UiLanguage } from '@openkraken/ipc-contract';
import { getUserPreferences, subscribeUserPreferences } from './user-preferences.js';

export const supportedLanguages = ['en', 'es'] as const;
export type SupportedLanguage = (typeof supportedLanguages)[number];

// The English catalog defines the keys required in every translation.
// Keep English defaults identical to existing UI labels, aria-labels, and tooltips.
export const en = {
  // Welcome screen
  welcomeTitle: 'A clear view of your history.',
  welcomeDescription:
    'Explore branches, inspect your working tree, and follow the commits that brought you here.',
  startChoice: 'How would you like to start?',
  openChoice: 'Open a folder',
  cloneChoice: 'Clone a remote',
  initChoice: 'Start a new repository',
  openHelp: 'Choose a folder that already contains a Git repository.',
  cloneHelp:
    'Enter a repository URL or browse a connected provider, then choose an empty local folder.',
  initHelp: 'Choose an initial branch name and a local folder for the new repository.',
  cloneRepository: 'Clone a repository',
  initRepository: 'Initialize a repository',
  skipGuide: 'Skip guide',
  replayGuide: 'Getting started',
  openRepository: 'Open a repository',
  scanFolder: 'Scan folder',
  localGit: 'Uses Git installed on your computer · No account required',

  // Landmarks & accessibility navigation
  skipToMainContent: 'Skip to main content',
  titleBarLandmark: 'Application title bar',
  repositoryTabsNav: 'Repository tabs',
  repositoryActionsToolbar: 'Repository actions',
  mainWorkspaceLandmark: 'Repository workspace',
  welcomeLandmark: 'Welcome',
  referencesLandmark: 'References',
  workingTreeAndDetailsLandmark: 'Working tree and commit details',
  statusBarLandmark: 'Repository status bar',

  // Title bar controls
  commandsButton: 'Commands',
  keybindingsButton: 'Keybindings',
  appearanceButton: 'Appearance',
  externalToolsButton: 'External tools',
  preferencesButton: 'Preferences',
  aiAssistantButton: 'AI assistant',
  agentStatusButton: 'Agent status',
  crashReportingButton: 'Crash reporting',
  activityButton: 'Activity',
  diagnosticsButton: 'Diagnostics',
  updatesButton: 'Updates',
  authorPhotosLabel: 'Author photos',
  providerAccountsButton: 'Provider accounts',

  // Main toolbar
  toolbarRepository: 'repository',
  toolbarNoRepository: 'No repository',
  toolbarBranch: 'branch',
  toolbarDetached: 'Detached',
  toolbarUnborn: 'unborn',
  pullButton: 'Pull',
  pushButton: 'Push',
  newBranchButton: 'New branch',
  newTagButton: 'New tag',
  stashesButton: 'Stashes',
  terminalButton: 'Terminal',
  newTerminalButton: 'New terminal',
  integrateCommitsButton: 'Integrate commits',
  interactiveRebaseButton: 'Interactive rebase',
  resetButton: 'Reset',
  pullRequestsButton: 'Pull requests',
  issuesButton: 'Issues',
  jiraButton: 'Jira',
  manageRemotesButton: 'Manage remotes',
  worktreesButton: 'Worktrees',
  submodulesButton: 'Submodules',
  gitLfsButton: 'Git LFS',
  gitFlowButton: 'Git-Flow',
  openInEditorButton: 'Open in editor',
  cloneButton: 'Clone',
  openRepositoryToolbar: 'Open repository',
  scanFolderToolbar: 'Scan folder',
  initializeButton: 'Initialize',
  initialBranchLabel: 'Initial branch',
  chooseFolderAndInitialize: 'Choose folder and initialize',
  cancelInitialization: 'Cancel initialization',
  readingRepository: 'Reading repository…',
  loadingTerminal: 'Loading terminal…',

  // Status bar / footer
  statusReady: 'Ready',
  statusShallowHistory: 'shallow history',
  statusSparseCheckout: 'sparse checkout',
  statusLocalRepository: 'Local repository',

  // Repository panels
  historyHeading: 'History',
  commitsSuffix: 'commits',
  moreAvailable: 'more available',
  commitDetailsRegion: 'Commit details',
  closeDetailsButton: 'Close details',
  referencesHeading: 'References',
  workingTreeHeading: 'Working tree',
  bareRepository: 'Bare repository',
  savedFileDraftsButton: 'Saved file drafts',
  undoButton: 'Undo',
  redoButton: 'Redo',
  changedFilesHeading: 'Changed files',
  searchCommitsLabel: 'Search commits',
  searchAllHistoryButton: 'Search all history',
  cancelSearchButton: 'Cancel search',
  loadMoreCommitsButton: 'Load more commits',

  // Preferences dialog
  preferencesTitle: 'Preferences',
  languageLabel: 'Language',
  languageSystem: 'System',
  languageEnglish: 'English',
  languageSpanish: 'Español',
  reopenLastTabLabel: 'Reopen last active tab on launch',
  reopenLastTabHelp:
    'When off, OpenKraken starts on the Welcome screen while keeping your saved tabs in the tab strip.',
  defaultAutoFetchLabel: 'Default automatic fetch interval',
  autoFetchOff: 'Off',
  autoFetchEveryMinutes: 'Every {minutes} minutes',
  preferencesSaved: 'Preferences saved.',
  settingsCorruptWarning:
    'Saved settings are damaged. Apply will preserve a backup before repairing them.',
  settingsUnreadableWarning:
    'Saved settings cannot be read. Check the settings file and restart before saving.',

  // Appearance dialog
  appearanceTitle: 'Appearance',
  colorThemeLabel: 'Color theme',
  themeDark: 'Dark',
  themeLight: 'Light',
  themeSystem: 'System',
  themeCustom: 'Custom',
  themeSystemHelp: 'Follow your device’s light or dark preference.',
  themeCustomHelp: 'Choose a light or dark base and override named colors with hex values.',
  customThemeJsonLabel: 'Custom theme JSON',
  availableColorTokens: 'Available color tokens',
  appearanceSaved: 'Appearance saved.',

  // Command palette & tracked files
  commandPaletteTitle: 'Command palette',
  searchCommandsLabel: 'Search commands',
  commandCategoryLabel: 'Command category',
  commandsListLabel: 'Commands',
  commandDomainsLabel: 'Command domains',
  categoryAll: 'All',
  categorySettings: 'Settings',
  categoryRepository: 'Repository',
  categoryAi: 'AI',
  categoryTabs: 'Tabs',
  categoryReferences: 'References',
  categoryHistory: 'History',
  categoryWorkingTree: 'Working tree',
  categoryIntegrations: 'Integrations',
  categoryBranches: 'Branches',
  categoryChangedFiles: 'Changed files',
  categoryTrackedFiles: 'Tracked files',
  showOnlyInGraph: 'Show only {name} in graph',
  viewStagedFile: 'View staged {path}',
  viewUnstagedFile: 'View unstaged {path}',
  workingTreeChanges: 'Working tree changes',
  trackedFileDescription: 'Tracked file',
  loadingTrackedFiles: 'Loading tracked files…',
  noTrackedFiles: 'No tracked files in this repository.',
  matchingSubsetStatus: 'Showing {shown} of {total} matches. Type more to narrow the list.',
  matchingSubsetCappedStatus:
    'Showing {shown} of {total} matches (capped at {limit} tracked files). Type more to narrow the list.',
  trackedFileActionsTitle: 'Actions for {path}',
  backToTrackedFiles: 'Back to tracked files',
  trackedFileActionHistory: 'File history',
  trackedFileActionHistoryDesc: 'Inspect commit history for {path}',
  trackedFileActionBlame: 'Blame',
  trackedFileActionBlameDesc: 'Inspect line-by-line attribution for {path}',
  trackedFileActionEdit: 'Edit file',
  trackedFileActionEditDesc: 'Edit working copy in built-in editor',
  trackedFileActionExternalEditor: 'Open in external editor',
  trackedFileActionExternalEditorDesc: 'Open {path} in your configured external editor',
  noCommittedHistoryForFile: 'No committed revisions found for {path}.',
  openingComparison: 'Opening comparison…',
  openingEditor: 'Opening editor…',
  noCommandsMatch: 'No commands match.',
  paletteHelp: 'Use the arrow keys to choose a result and Enter to open it.',
  commandUnavailableNotice: 'This command is unavailable in the current context.',
  commandNoLongerAvailableNotice: 'The command is no longer available.',
  commandUnavailableBadge: 'Unavailable',
  keyboardShortcutsTitle: 'Keyboard shortcuts',
  restoreDefaultsButton: 'Restore defaults',
  keyboardShortcutsSaved: 'Keyboard shortcuts saved.',

  // Common dialog actions
  closeButton: 'Close',
  cancelButton: 'Cancel',
  refreshButton: 'Refresh',
  saveButton: 'Save',
  applyButton: 'Apply',
  backButton: 'Back',
} as const;

export type MessageKey = keyof typeof en;
export type Messages = Readonly<Record<MessageKey, string>>;

export const es = {
  // Welcome screen
  welcomeTitle: 'Explora el historial de tu repositorio.',
  welcomeDescription:
    'Explora las ramas, revisa tu árbol de trabajo y sigue el historial de commits.',
  startChoice: '¿Cómo quieres empezar?',
  openChoice: 'Abrir una carpeta',
  cloneChoice: 'Clonar un repositorio remoto',
  initChoice: 'Crear un repositorio',
  openHelp: 'Elige una carpeta que ya contenga un repositorio Git.',
  cloneHelp:
    'Introduce la URL del repositorio o elige uno de un proveedor conectado. Después, selecciona una carpeta local vacía.',
  initHelp: 'Elige el nombre de la rama inicial y una carpeta local para el nuevo repositorio.',
  cloneRepository: 'Clonar un repositorio',
  initRepository: 'Inicializar un repositorio',
  skipGuide: 'Omitir la guía',
  replayGuide: 'Primeros pasos',
  openRepository: 'Abrir un repositorio',
  scanFolder: 'Escanear carpeta',
  localGit: 'Usa el Git instalado en tu equipo · No necesitas una cuenta',

  // Landmarks & accessibility navigation
  skipToMainContent: 'Saltar al contenido principal',
  titleBarLandmark: 'Barra de título de la aplicación',
  repositoryTabsNav: 'Pestañas de repositorios',
  repositoryActionsToolbar: 'Acciones del repositorio',
  mainWorkspaceLandmark: 'Espacio de trabajo del repositorio',
  welcomeLandmark: 'Bienvenida',
  referencesLandmark: 'Referencias',
  workingTreeAndDetailsLandmark: 'Árbol de trabajo y detalles del commit',
  statusBarLandmark: 'Barra de estado del repositorio',

  // Title bar controls
  commandsButton: 'Comandos',
  keybindingsButton: 'Atajos',
  appearanceButton: 'Apariencia',
  externalToolsButton: 'Herramientas externas',
  preferencesButton: 'Preferencias',
  aiAssistantButton: 'Asistente IA',
  agentStatusButton: 'Estado del agente',
  crashReportingButton: 'Informes de fallos',
  activityButton: 'Actividad',
  diagnosticsButton: 'Diagnósticos',
  updatesButton: 'Actualizaciones',
  authorPhotosLabel: 'Fotos de autores',
  providerAccountsButton: 'Cuentas de proveedores',

  // Main toolbar
  toolbarRepository: 'repositorio',
  toolbarNoRepository: 'Sin repositorio',
  toolbarBranch: 'rama',
  toolbarDetached: 'Desacoplada',
  toolbarUnborn: 'sin commits',
  pullButton: 'Pull',
  pushButton: 'Push',
  newBranchButton: 'Nueva rama',
  newTagButton: 'Nueva etiqueta',
  stashesButton: 'Stashes',
  terminalButton: 'Terminal',
  newTerminalButton: 'Nueva terminal',
  integrateCommitsButton: 'Integrar commits',
  interactiveRebaseButton: 'Rebase interactivo',
  resetButton: 'Restablecer',
  pullRequestsButton: 'Pull requests',
  issuesButton: 'Incidencias',
  jiraButton: 'Jira',
  manageRemotesButton: 'Gestionar remotos',
  worktreesButton: 'Worktrees',
  submodulesButton: 'Submódulos',
  gitLfsButton: 'Git LFS',
  gitFlowButton: 'Git-Flow',
  openInEditorButton: 'Abrir en editor',
  cloneButton: 'Clonar',
  openRepositoryToolbar: 'Abrir repositorio',
  scanFolderToolbar: 'Escanear carpeta',
  initializeButton: 'Inicializar',
  initialBranchLabel: 'Rama inicial',
  chooseFolderAndInitialize: 'Elegir carpeta e inicializar',
  cancelInitialization: 'Cancelar inicialización',
  readingRepository: 'Leyendo repositorio…',
  loadingTerminal: 'Cargando terminal…',

  // Status bar / footer
  statusReady: 'Listo',
  statusShallowHistory: 'historial superficial',
  statusSparseCheckout: 'checkout disperso',
  statusLocalRepository: 'Repositorio local',

  // Repository panels
  historyHeading: 'Historial',
  commitsSuffix: 'commits',
  moreAvailable: 'más disponibles',
  commitDetailsRegion: 'Detalles del commit',
  closeDetailsButton: 'Cerrar detalles',
  referencesHeading: 'Referencias',
  workingTreeHeading: 'Árbol de trabajo',
  bareRepository: 'Repositorio bare',
  savedFileDraftsButton: 'Borradores guardados',
  undoButton: 'Deshacer',
  redoButton: 'Rehacer',
  changedFilesHeading: 'Archivos modificados',
  searchCommitsLabel: 'Buscar commits',
  searchAllHistoryButton: 'Buscar en todo el historial',
  cancelSearchButton: 'Cancelar búsqueda',
  loadMoreCommitsButton: 'Cargar más commits',

  // Preferences dialog
  preferencesTitle: 'Preferencias',
  languageLabel: 'Idioma',
  languageSystem: 'Sistema',
  languageEnglish: 'English',
  languageSpanish: 'Español',
  reopenLastTabLabel: 'Reabrir la última pestaña activa al iniciar',
  reopenLastTabHelp:
    'Si está desactivado, OpenKraken inicia en la pantalla de bienvenida manteniendo tus pestañas guardadas en la barra.',
  defaultAutoFetchLabel: 'Intervalo predeterminado de obtención automática',
  autoFetchOff: 'Desactivado',
  autoFetchEveryMinutes: 'Cada {minutes} minutos',
  preferencesSaved: 'Preferencias guardadas.',
  settingsCorruptWarning:
    'La configuración guardada está dañada. Aplicar guardará una copia de seguridad antes de repararla.',
  settingsUnreadableWarning:
    'No se puede leer la configuración guardada. Comprueba el archivo de configuración y reinicia antes de guardar.',

  // Appearance dialog
  appearanceTitle: 'Apariencia',
  colorThemeLabel: 'Tema de color',
  themeDark: 'Oscuro',
  themeLight: 'Claro',
  themeSystem: 'Sistema',
  themeCustom: 'Personalizado',
  themeSystemHelp: 'Sigue la preferencia de modo claro u oscuro de tu dispositivo.',
  themeCustomHelp: 'Elige una base clara u oscura y sobrescribe colores con valores hexadecimales.',
  customThemeJsonLabel: 'JSON del tema personalizado',
  availableColorTokens: 'Tokens de color disponibles',
  appearanceSaved: 'Apariencia guardada.',

  // Command palette & tracked files
  commandPaletteTitle: 'Paleta de comandos',
  searchCommandsLabel: 'Buscar comandos',
  commandCategoryLabel: 'Categoría de comandos',
  commandsListLabel: 'Comandos',
  commandDomainsLabel: 'Dominios de comandos',
  categoryAll: 'Todos',
  categorySettings: 'Configuración',
  categoryRepository: 'Repositorio',
  categoryAi: 'IA',
  categoryTabs: 'Pestañas',
  categoryReferences: 'Referencias',
  categoryHistory: 'Historial',
  categoryWorkingTree: 'Árbol de trabajo',
  categoryIntegrations: 'Integraciones',
  categoryBranches: 'Ramas',
  categoryChangedFiles: 'Archivos modificados',
  categoryTrackedFiles: 'Archivos rastreados',
  showOnlyInGraph: 'Mostrar solo {name} en el gráfico',
  viewStagedFile: 'Ver cambios preparados de {path}',
  viewUnstagedFile: 'Ver cambios sin preparar de {path}',
  workingTreeChanges: 'Cambios del árbol de trabajo',
  trackedFileDescription: 'Archivo rastreado',
  loadingTrackedFiles: 'Cargando archivos rastreados…',
  noTrackedFiles: 'No hay archivos rastreados en este repositorio.',
  matchingSubsetStatus:
    'Mostrando {shown} de {total} coincidencias. Escribe más para acotar la lista.',
  matchingSubsetCappedStatus:
    'Mostrando {shown} de {total} coincidencias (límite de {limit} archivos rastreados). Escribe más para acotar la lista.',
  trackedFileActionsTitle: 'Acciones para {path}',
  backToTrackedFiles: 'Volver a archivos rastreados',
  trackedFileActionHistory: 'Historial del archivo',
  trackedFileActionHistoryDesc: 'Inspeccionar el historial de commits de {path}',
  trackedFileActionBlame: 'Anotación (Blame)',
  trackedFileActionBlameDesc: 'Inspeccionar la atribución línea por línea de {path}',
  trackedFileActionEdit: 'Editar archivo',
  trackedFileActionEditDesc: 'Editar la copia de trabajo en el editor integrado',
  trackedFileActionExternalEditor: 'Abrir en editor externo',
  trackedFileActionExternalEditorDesc: 'Abrir {path} en el editor externo configurado',
  noCommittedHistoryForFile: 'No se encontraron revisiones confirmadas para {path}.',
  openingComparison: 'Abriendo comparación…',
  openingEditor: 'Abriendo editor…',
  noCommandsMatch: 'No hay comandos que coincidan.',
  paletteHelp: 'Usa las teclas de flecha para elegir un resultado y Enter para abrirlo.',
  commandUnavailableNotice: 'Este comando no está disponible en el contexto actual.',
  commandNoLongerAvailableNotice: 'El comando ya no está disponible.',
  commandUnavailableBadge: 'No disponible',
  keyboardShortcutsTitle: 'Atajos de teclado',
  restoreDefaultsButton: 'Restaurar valores predeterminados',
  keyboardShortcutsSaved: 'Atajos de teclado guardados.',

  // Common dialog actions
  closeButton: 'Cerrar',
  cancelButton: 'Cancelar',
  refreshButton: 'Actualizar',
  saveButton: 'Guardar',
  applyButton: 'Aplicar',
  backButton: 'Atrás',
} satisfies Record<MessageKey, string>;

export type MessageCatalog = { readonly language: SupportedLanguage; readonly messages: Messages };

export const catalogs: Readonly<Record<SupportedLanguage, MessageCatalog>> = {
  en: { language: 'en', messages: en },
  es: { language: 'es', messages: es },
};

export function messagesFor(languages: readonly string[]): MessageCatalog {
  for (const tag of languages) {
    try {
      const language = new Intl.Locale(tag).language;
      if (language === 'en' || language === 'es') return catalogs[language];
    } catch {
      // Continue with the next preferred language if a tag is malformed.
    }
  }
  return catalogs.en;
}

export function resolveCatalog(
  preference: UiLanguage,
  systemLanguages?: readonly string[],
): MessageCatalog {
  if (preference === 'en' || preference === 'es') return catalogs[preference];
  const languages =
    systemLanguages ?? (typeof navigator !== 'undefined' ? navigator.languages : (['en'] as const));
  return messagesFor(languages);
}

export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? String(values[key]) : match,
  );
}

function subscribeLocale(notify: () => void) {
  const unsubscribePrefs = subscribeUserPreferences(notify);
  if (typeof window === 'undefined') return unsubscribePrefs;
  window.addEventListener('languagechange', notify);
  return () => {
    unsubscribePrefs();
    window.removeEventListener('languagechange', notify);
  };
}

export function getActiveCatalog(): MessageCatalog {
  return resolveCatalog(getUserPreferences().language);
}

export function useMessages(): MessageCatalog {
  return useSyncExternalStore(subscribeLocale, getActiveCatalog, () => catalogs.en);
}
