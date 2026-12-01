import { http } from "@/services/api/request";
import { resetUserPromptCustomization, updateUserPromptCustomization } from "./prompt-preferences";

const operation = "character_four_view_sheet";

export async function getCharacterSheetPreset(): Promise<string> {
    const result = await http.get<{ content: string }>(`/settings/prompt-templates/${operation}`);
    return result.content;
}

export async function saveCharacterSheetPreset(content: string): Promise<string> {
    const result = await updateUserPromptCustomization(operation, { mode: "rewrite", content });
    return result.customization.content;
}

export async function resetCharacterSheetPreset(): Promise<string> {
    await resetUserPromptCustomization(operation);
    return getCharacterSheetPreset();
}
