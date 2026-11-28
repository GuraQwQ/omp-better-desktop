export type Language = 'en' | 'zh';
export type MotionLevel = 'rich' | 'normal' | 'reduced';
export type Json = Record<string, any>;
export type ColorPalette = 'obsidian' | 'classic' | 'claude' | 'omp' | 'custom';
export type CustomAccent = Record<'light' | 'dark', string>;
export type SideQuestionTools = 'none' | 'read' | 'all';
export interface Preferences { language: Language; theme: 'system' | 'light' | 'dark'; palette?: ColorPalette; customAccent?: CustomAccent; motion?: MotionLevel; showTurnNumber?: boolean; notifyOnDone?: boolean; asyncQuestions?: boolean; sideQuestionTools?: SideQuestionTools; features?: Partial<Record<'reviews' | 'browser' | 'cards' | 'externalSessions' | 'swarm' | 'debugMessages', boolean>>; shortcuts?: Record<string, string>; inputMenus?: import('./input-menu').InputMenus; generativeUI?: import('./genui-config').GenUIConfiguration }
export interface Project { path: string; name: string }
export interface RuntimeRecord { path: string; version: string; revision?: string }
export interface Bootstrap { dataRoot: string; runtime: RuntimeRecord | null; preferences: Preferences; projects: Project[] }
export interface SessionSummary { path: string; id: string; title?: string; cwd: string; updatedAt?: string | number; pinned?: boolean; pinOrder?: number | null; archived?: boolean }
export interface ContentBlock { type: string; text?: string; thinking?: string; name?: string; id?: string; arguments?: any; argumentsText?: string; data?: string; mimeType?: string }
export interface Message { id: string; role: string; content: string | ContentBlock[]; toolName?: string; toolCallId?: string; isError?: boolean; usage?: Json; timestamp?: number; [key: string]: any }
export interface QuestionAnswer { selectedOptions: string[]; customInput: string }
export interface QuestionDraft { value: string; answers: Record<string, QuestionAnswer>; submitting?: boolean; error?: string }
export interface SessionView { id: string; cwd: string; path?: string; title: string; messages: Message[]; state: Json; status: string; pending: Json[]; questionDrafts?: Record<string, QuestionDraft>; nextCursor?: string; afterCursor?: string; historyOnly?: boolean; hidden?: boolean; draft?: string; agents?: import('./agents-state').AgentsState; swarm?: import('./agents-state').SwarmSnapshot }
export interface DesktopEvent { sessionId: string; event: Json }
export interface CatalogEntry { name: string; description?: string; kind?: string; source?: string; surface?: string; args?: string[]; [key: string]: any }
