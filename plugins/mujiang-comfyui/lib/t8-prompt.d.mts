export interface T8PromptRow {
    plotDescription?: string; videoMotionPrompt?: string; motion?: string; timeBeats?: string;
    dialogue?: string; durationSeconds?: number; audioEffects?: string; emotion?: string; camera?: string;
}
export interface T8PromptSubject {
    nodeId: string; name: string; role: string; retention?: string; speakerName?: string;
}
export interface T8PromptInput {
    subShots?: Array<{startSec:number; shotSize:string; camera:string; action:string; angle?:number; refs?:number[]}>;
    continuity?: {start:string;end:string};
    row: T8PromptRow; subjects: T8PromptSubject[]; style?: string; aspectRatio?: string;
    continuing?: boolean; openingFrame?: boolean; override?: string;
}
export type T8PromptResult = {prompt: string; warning: string};
export function t8ActionWarning(row: T8PromptRow): string;
export function compileT8Prompt(input: T8PromptInput): T8PromptResult;
export function compileTranslatedT8Prompt(input: T8PromptInput, translate: (text: string)=>Promise<string>): Promise<T8PromptResult>;

export function parseDirectorReply(raw: string, input: T8PromptInput): {prompt: string; endLedger: string};
