import { startOperation } from "@/stores/use-operation-progress";
import { resourceIdFromStorageKey } from "@/services/api/resources";
import { sharedUploadReceipt } from "./shared-workspace";

export function startSharedUploadFeedback(fileName: string) {
    const operation = startOperation(`后端保存 · ${fileName}`, { detail: "等待后端保存" });
    let reported = false;
    return {
        finish(storageKey: string | undefined, confirmed: boolean) {
            const receipt = sharedUploadReceipt(storageKey, confirmed);
            const saved = confirmed && Boolean(resourceIdFromStorageKey(storageKey));
            // Incomplete backend writes stay in the tray until the user dismisses them.
            if (saved) operation.done(receipt);
            else operation.fail(receipt);
            reported = true;
            return { saved, detail: receipt };
        },
        close() {
            if (!reported) operation.dismiss();
        },
    };
}
