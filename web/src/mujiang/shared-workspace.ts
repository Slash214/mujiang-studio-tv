import { MUJIANG_SEO_DESCRIPTION } from "./brand";

function hasMujiangDescription(page?: Document) {
    const description = page?.querySelector?.('meta[name="description"]')?.getAttribute("content");
    return description?.trim().replace(/。$/, "") === MUJIANG_SEO_DESCRIPTION.replace(/。$/, "");
}

// Capture the entry page before appearance hydration can apply a custom description.
const brandedEntry = hasMujiangDescription(typeof document === "undefined" ? undefined : document);

export function isMujiangSharedWorkspace(override: string | undefined = import.meta.env?.VITE_MUJIANG_SHARED_WORKSPACE, page?: Document) {
    if (override === "true" || override === "false") return override === "true";
    return page ? hasMujiangDescription(page) : brandedEntry;
}

export function sharedUploadReceipt(storageKey: string | undefined, confirmed: boolean) {
    if (!storageKey?.startsWith("resource:") || storageKey.length === "resource:".length) {
        return storageKey ? "已缓存到本机，等待后端保存" : "等待后端保存";
    }
    return confirmed ? "服务端已保存" : "资源文件已保存到服务端，素材关联待重试";
}
