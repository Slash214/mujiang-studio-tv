import { startOperation } from "@/stores/use-operation-progress";
import { sharedUploadReceipt } from "./shared-workspace";

export function startSharedUploadFeedback(fileName: string) {
    const operation = startOperation(`后端保存 · ${fileName}`, { detail: "等待后端保存" });
    let reported = false;
    return {
        finish(storageKey: string | undefined, confirmed: boolean) {
            const receipt = sharedUploadReceipt(storageKey, confirmed);
            // Incomplete backend writes stay in the tray until the user dismisses them.
            if (storageKey?.startsWith("resource:") && confirmed) operation.done(receipt);
            else operation.fail(receipt);
            reported = true;
            return receipt;
        },
        close() {
            if (!reported) operation.dismiss();
        },
    };
}
