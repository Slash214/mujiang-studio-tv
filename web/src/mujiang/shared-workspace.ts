// This fork ships shared persistence. Stock builds opt out at build time.
export function isMujiangSharedWorkspace(override: string | undefined = import.meta.env?.VITE_MUJIANG_SHARED_WORKSPACE) {
    return override !== "false";
}

export function sharedUploadReceipt(storageKey: string | undefined, confirmed: boolean) {
    if (!storageKey?.startsWith("resource:") || storageKey.length === "resource:".length) {
        return storageKey ? "已缓存到本机，等待后端保存" : "等待后端保存";
    }
    return confirmed ? "服务端已保存" : "资源文件已保存到服务端，素材关联待重试";
}
